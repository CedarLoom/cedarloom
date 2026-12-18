import { readlinkSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Finding, Refusal, Change } from '@cedarloom/core';
import { asidePath, dropAside, entryAt, errorCode, hashAt, putBack, tempPath } from './project-files.ts';
import type { ChangeStore } from './store.ts';
import { linkOnWay } from './write-roots.ts';

export type Operation = Change['operations'][number];

// Back when the path is empty; gone when the path is the aside itself or the aside is the old file, which the step
// backed up first; else both stay, as the aside is another process's file. True when the old file went.
const settleAside = (path: string, aside: string, op: Operation): boolean => {
  const moved = entryAt(aside);
  if (moved === undefined) return false;
  const target = entryAt(path);
  if (target === undefined) {
    putBack(aside, path);
    return false;
  }
  const same = target.dev === moved.dev && target.ino === moved.ino;
  const old = !same && hashAt(aside) === op.beforeHash;
  if (same || old) unlinkSync(aside);
  return old;
};

type Ended = 'settled' | 'untouched';

// The hash of the file at a path, null for nothing; a path too long to exist holds nothing.
const resultAt = (path: string): string | null => (entryAt(path) === undefined ? null : hashAt(path));

interface Unsettled {
  store: ChangeStore;
  root: string;
  change: string;
}

// Removes the step's temporary files and settles its aside; how a started step ended, undefined for one never started.
const settleStep = ({ store, root, change }: Unsettled, position: number, op: Operation): Ended | undefined => {
  const path = join(root, op.path);
  const temp = tempPath(path, change, position);
  const aside = asidePath(path, change, position);
  const tempLeft = entryAt(temp) !== undefined;
  // A finished step killed before its journal entry reads as never started only once another file took its path.
  const started = tempLeft || entryAt(aside) !== undefined || resultAt(path) === op.afterHash;
  // rmSync throws for a name that cannot exist, also with force.
  if (tempLeft) rmSync(temp, { force: true });
  rmSync(`${store.backupPath(change, position)}.tmp`, { force: true });
  const dropped = settleAside(path, aside, op);
  if (!started) return undefined;
  // The old file goes after the temporary file; a create may have linked its file before an edit, so anything counts.
  const now = resultAt(path);
  return dropped || now === op.afterHash || (op.beforeHash === null && entryAt(path) !== undefined)
    ? 'settled'
    : 'untouched';
};

// A put-back of a link killed between the new link and the removal of the aside leaves the link twice; the aside goes.
// True when it went; false when the aside is another file, or the path or the aside changed while they were read.
const droppedTwinLink = (path: string, aside: string): boolean => {
  if (entryAt(aside)?.isSymbolicLink() !== true) return false;
  try {
    if (!readlinkSync(aside, 'buffer').equals(readlinkSync(path, 'buffer'))) return false;
  } catch (error) {
    // A name swapped for a file that is not a link, or removed, since the checks.
    if (errorCode(error) === 'EINVAL' || errorCode(error) === 'ENOENT') return false;
    throw error;
  }
  dropAside(aside);
  return true;
};

// A link at the step's own path is settled when the aside is its twin, the step's put-back of a link it never changed,
// or gone, so nothing was moved; nothing settling the step follows it. Any other aside keeps the step unsettled.
// Known limit: a delete step with a link at its path and no aside settles as settled.
const settledAtLink = (unsettled: Unsettled, position: number, op: Operation): Ended | null | undefined => {
  const path = join(unsettled.root, op.path);
  const aside = asidePath(path, unsettled.change, position);
  if (entryAt(aside) === undefined) return settleStep(unsettled, position, op) ?? null;
  if (!droppedTwinLink(path, aside)) return undefined;
  settleStep(unsettled, position, op);
  return 'untouched';
};

// The codes of a filesystem that refuses a change for now: no permission, a read-only volume, a file another process holds.
const REFUSED = new Set(['EACCES', 'EPERM', 'EROFS', 'EBUSY']);

// How the step ended once its files were put in order, null when it never started: undefined when a link is on the way
// since the change, so nothing is moved through it, or when the filesystem refused, as in a folder this user may not enter
// or write.
const settled = (unsettled: Unsettled, position: number, op: Operation): Ended | null | undefined => {
  try {
    const link = linkOnWay(unsettled.root, op.path);
    if (link === undefined) return settleStep(unsettled, position, op) ?? null;
    return link === op.path ? settledAtLink(unsettled, position, op) : undefined;
  } catch (error) {
    if (REFUSED.has(String(errorCode(error)))) return undefined;
    throw error;
  }
};

/** The refusal of any new change while a change the recovery skipped is unsettled, as its files may lie on the new change's paths. */
export const unsettledBy = (findings: Finding[]): Refusal | undefined => {
  const skipped = findings.find((finding) => finding.code === 'recovery.skipped');
  return skipped && { code: 'apply.unsettled', params: skipped.params };
};

/**
 * Settles the steps of changes whose process stopped without an end, on the held store: a started step's files are put
 * in order, it is journaled as settled or as untouched when it never changed its path, its path is reported as
 * apply.recovered, and the change stays listed as interrupted. A step a link or a
 * refusing filesystem keeps from being settled is reported as recovery.skipped, and its change stays running for a later
 * recovery; any other error propagates. Idempotent.
 */
export const recover = (store: ChangeStore, root: string): Finding[] => {
  const findings: Finding[] = [];
  for (const { change, operations } of store.unfinished()) {
    // Steps run in order and each is journaled as it ends, so only the first pending one can have started.
    const position = operations.findIndex((op) => op.status === 'pending');
    const op = operations[position];
    // Nothing to settle: a change without operations, such as an undo that restores nothing, or with every step journaled.
    if (op === undefined) {
      store.finish(change, 'interrupted');
      continue;
    }
    const ended = settled({ store, root, change }, position, op);
    const params = { change, path: op.path };
    if (ended === undefined) {
      findings.push({ code: 'recovery.skipped', severity: 'warning', params });
      continue;
    }
    if (ended !== null) findings.push({ code: 'apply.recovered', severity: 'info', params });
    store.finish(change, 'interrupted', ended === null ? undefined : [position, ended]);
  }
  return findings;
};
