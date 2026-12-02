import { isUtf8 } from 'node:buffer';
import { join, resolve } from 'node:path';
import {
  type Finding,
  type PlanOperation,
  type PlanPreview,
  planHash,
  type Refusal,
  SnapshotId,
} from '@cedarloom/core';
import { isCredentials } from './agent-home.ts';
import { apply, fileKey, wayRefusal } from './apply.ts';
import { confirmed, type HomeOutcome, type HomeRequest, inHome, type Place, stopped } from './bot-home-run.ts';
import { DONE, SNAPSHOTS } from './bot-snapshot.ts';
import { listing } from './home-listing.ts';
import { entryAt, errorCode, fileAt, sha256 } from './project-files.ts';
import { operation } from './undo.ts';
import { blockOnWay, inWriteRoots } from './write-roots.ts';

// Files Claude Code rewrites in a home while it runs; a run never writes over one that exists.
const LIVE =
  /^(?:\.claude\.json(?:\.backup.*)?|history\.jsonl|(?:backups|projects|sessions|session-env|shell-snapshots|todos|file-history|statsig)\/.+)$/;

const refusal = (code: Refusal['code'], path: string): Refusal => ({ code, params: { path } });

/** A source file's text and permission bits. */
interface Text {
  text: string;
  mode: number;
}

/** The text files below a source folder by their relative paths, and its login files, which are never read. */
interface Read {
  texts: Map<string, Text>;
  logins: string[];
}

// The files below a source folder; a link or a file that is not UTF-8 text refuses.
const sourceTexts = (folder: string, shownAs: string): Read | Refusal => {
  let found: { files: string[]; links: string[] };
  try {
    found = listing(folder);
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return refusal('bots.source-missing', shownAs);
    throw error;
  }
  const [link] = found.links;
  if (link !== undefined) return refusal('plan.symlink', `${shownAs}/${link}`);
  const texts = new Map<string, Text>();
  for (const path of found.files.filter((each) => !isCredentials(each)).toSorted()) {
    const file = fileAt(join(folder, path));
    if (typeof file !== 'object' || !isUtf8(file.bytes)) return refusal('plan.not-text', `${shownAs}/${path}`);
    texts.set(path, { text: file.bytes.toString('utf8'), mode: file.mode });
  }
  return { texts, logins: found.files.filter(isCredentials) };
};

// Whether install and restore may write a home-relative path: in the home's root, and outside its snapshots, which only
// a snapshot run writes, so no install can plant a snapshot's files or its marker.
const writable = (name: string, path: string, relative: string): boolean =>
  inWriteRoots(path, { agentHome: name }) && !fileKey(relative).startsWith(`${SNAPSHOTS}/`);

// The plan that writes each text into the home: a create or a replace where it differs, none for a live file that
// exists; a create keeps the source file's permission bits.
const writePlan = (
  { account, name }: HomeRequest,
  home: string,
  { texts, logins }: Read,
): { plan: PlanPreview; modes: Map<number, number> } | Refusal => {
  const operations: PlanOperation[] = [];
  const modes = new Map<number, number>();
  const skipped: Finding[] = logins.map((login) => ({
    code: 'bots.credentials-skipped',
    severity: 'info',
    params: { path: `${home}/${login}` },
  }));
  for (const [relative, { text, mode }] of texts) {
    const path = `${home}/${relative}`;
    if (!writable(name, path, relative)) return refusal('plan.path-outside-roots', path);
    // Before the read, so a linked folder in the home never shows text from outside it.
    const way = wayRefusal(account, path);
    if (way !== undefined) return way;
    const found = fileAt(join(account, path));
    if (found === 'absent') {
      modes.set(operations.length, mode);
      operations.push(operation(path, null, text));
      continue;
    }
    if (LIVE.test(fileKey(relative))) {
      skipped.push({ code: 'bots.live-file-kept', severity: 'info', params: { path } });
      continue;
    }
    if (found === 'link') return refusal('plan.symlink', path);
    if (typeof found !== 'object' || !isUtf8(found.bytes)) return refusal('plan.not-text', path);
    const current = found.bytes.toString('utf8');
    if (current !== text) operations.push(operation(path, current, text));
  }
  return { plan: { planHash: planHash(operations, sha256), operations, skipped }, modes };
};

/** What a write run writes into the home: the files of a folder, or what stopped reading them. */
interface Source {
  action: 'install' | 'restore';
  snapshot: string | null;
  read: Read | Refusal;
}

const written = (request: HomeRequest, { home, store }: Place, { action, snapshot, read }: Source): HomeOutcome => {
  if ('code' in read) return stopped(read);
  const planned = writePlan(request, home, read);
  if ('code' in planned) return stopped(planned);
  const { plan, modes } = planned;
  return confirmed(request, home, { action, snapshot, plan, findings: [], modes }, () =>
    apply(
      store,
      {
        root: request.account,
        kind: { agentHome: request.name },
        plan,
        modes,
        run: { kind: 'apply', action: `bot.${action}`, subject: request.name, undoes: null, generatedFrom: [] },
      },
      request.at,
    ),
  );
};

/**
 * bots install: writes the text files below `from` (relative to `cwd`) into the agent home at the same relative paths,
 * as one run; a live file Claude Code rewrites is written only where the home has none.
 */
export const installBot = (request: HomeRequest & { from: string; cwd: string }): HomeOutcome =>
  inHome(request, (place) =>
    written(request, place, {
      action: 'install',
      snapshot: null,
      read: sourceTexts(resolve(request.cwd, request.from), request.from),
    }),
  );

/** bots restore: writes a snapshot's files back into the agent home as one run, as install writes a folder's. */
export const restoreBot = (request: HomeRequest & { snapshot: string }): HomeOutcome =>
  inHome(request, (place) => {
    const { snapshot } = request;
    const missing = refusal('bots.snapshot-missing', snapshot);
    if (!SnapshotId.safeParse(snapshot).success) return stopped(missing);
    const folder = `${place.home}/${SNAPSHOTS}/${snapshot}`;
    const block = blockOnWay(request.account, folder);
    if (block?.found === 'link') return stopped(refusal('plan.symlink', block.at));
    if (block !== undefined || entryAt(join(request.account, folder)) === undefined) return stopped(missing);
    if (entryAt(join(request.account, `${folder}${DONE}`))?.isFile() !== true) {
      return stopped(refusal('bots.snapshot-incomplete', snapshot));
    }
    return written(request, place, {
      action: 'restore',
      snapshot,
      read: sourceTexts(join(request.account, folder), folder),
    });
  });
