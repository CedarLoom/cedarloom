// Reading the journal: one run's events with a crash-cut last line left out, its artifacts, and the claims of every run.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { withLock } from '@cedarloom/shared/lock';
import {
  assertContainedDir,
  assertTrustedDirStat,
  DEFAULT_LOCK_WAIT_MS,
  isBlankSlice,
  type JournalOptions,
  readBoundedRegularFile,
  readRegularBuffer,
  runsRoot,
} from './journal-files.mts';
import type { JournalEvent, RunState } from './journal-records.mts';
import { MAX_ARTIFACT_BYTES, validateJournalEvent, validateRunId } from './journal-schema.mts';
import { applyEvent, effectiveClaimKeys, initialRunState, reduceRun, taskGeneration } from './journal-state.mts';

export type ReadJournalResult = {
  events: JournalEvent[];
  recoveredTail: boolean;
  validBytes: number;
  needsNewline: boolean;
  state: RunState; // frozen
};

export type ActiveClaim = {
  at: string;
  runId: string;
  generation: number;
  holder: string;
};

export type UnreadableRun = {
  runId: string;
  error: string;
};

// listRuns shares a kept state between its callers, so no caller may write to one.
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// Byte-accurate reader with crash-truncated tail recovery (SyntaxError on non-newline-terminated trailing line only).
export function readJournal(runId: string, opts: Pick<JournalOptions, 'env'> = {}): ReadJournalResult {
  validateRunId(runId);
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) return { events: [], recoveredTail: false, validBytes: 0, needsNewline: false, state: deepFreeze(initialRunState(runId)) };
  const file = join(dir, 'journal.jsonl');
  const buf = readRegularBuffer(file);
  if (buf === null || buf.length === 0) return { events: [], recoveredTail: false, validBytes: 0, needsNewline: false, state: deepFreeze(initialRunState(runId)) };

  const events: JournalEvent[] = [];
  let state = initialRunState(runId);
  let validBytes = 0;
  let recoveredTail = false;
  let needsNewline = false;
  let pos = 0;
  let lineNum = 0;

  while (pos < buf.length) {
    lineNum++;
    const nl = buf.indexOf(0x0a, pos);
    const terminated = nl !== -1;
    const end = terminated ? nl : buf.length;
    if (isBlankSlice(buf, pos, end)) {
      if (terminated) validBytes = end + 1;
      pos = terminated ? end + 1 : buf.length;
      continue;
    }
    const text = buf.subarray(pos, end).toString('utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      if (!terminated && e instanceof SyntaxError) {
        recoveredTail = true;
        break;
      }
      throw new Error(`${file}:${lineNum}: invalid JSON (${(e as Error).message})`);
    }
    const ev = validateJournalEvent(parsed);
    state = applyEvent(state, ev);
    events.push(ev);
    if (terminated) {
      validBytes = end + 1;
      pos = end + 1;
    } else {
      validBytes = buf.length;
      needsNewline = true;
      pos = buf.length;
    }
  }

  return { events, recoveredTail, validBytes, needsNewline, state: deepFreeze(state) };
}

// readArtifact's refusal of an artifact: an unknown run or id, a file that is gone, a link or not a regular file, or one whose size or
// digest is not the recorded one.
export class ArtifactRefused extends Error {}
// The bytes of the artifact the run's journal records under id, read from the run's artifacts folder without following a link; throws
// ArtifactRefused, or another error where the journal or folder cannot be read.
export function readArtifact(runId: string, id: string, opts: Pick<JournalOptions, 'env'> = {}): Buffer {
  const { events } = readJournal(runId, opts);
  if (!events.length) throw new ArtifactRefused(`run ${runId}: not found`);
  const artifact = reduceRun(runId, events).artifacts.find((a) => a.id === id);
  if (!artifact) throw new ArtifactRefused(`run ${runId}: no artifact ${id}`);
  const dir = assertContainedDir(runsRoot(opts.env), [runId, 'artifacts'], false);
  const file = dir === null ? null : join(dir, basename(artifact.path));
  if (file === null || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new ArtifactRefused(`run ${runId}: artifact ${id} is gone, a link or not a regular file`);
  const { buf } = readBoundedRegularFile(file, MAX_ARTIFACT_BYTES);
  if (buf.length !== artifact.bytes || createHash('sha256').update(buf).digest('hex') !== artifact.sha256) throw new ArtifactRefused(`run ${runId}: artifact ${id} changed since it was recorded`);
  return buf;
}

// taskGeneration over the runs only names, and the runs that could not be read. Each is read without its journal.jsonl.lock, which a
// fence on every action of a poll would otherwise take on every take run: an append is one line, so a read that meets a line still
// being written (a torn tail) reads again under the lock.
export function readTaskGeneration(keys: readonly string[], opts: Pick<JournalOptions, 'env' | 'lockWaitMs'>, only: (runId: string) => boolean): { generation: number; unreadable: string[] } {
  const root = runsRoot(opts.env);
  const checked = assertContainedDir(root, [], false);
  if (checked === null) return { generation: 0, unreadable: [] };
  const runs: RunState[] = [];
  const unreadable: string[] = [];
  for (const entry of readdirSync(checked, { withFileTypes: true })) {
    // As listRuns: a link in a run's place is unreadable, any other entry no run.
    if (!only(entry.name) || (!entry.isSymbolicLink() && !entry.isDirectory())) continue;
    try {
      if (entry.isSymbolicLink()) throw new Error('run directory is a symbolic link');
      const dir = assertContainedDir(root, [validateRunId(entry.name)], false);
      if (dir === null) continue;
      const read = () => readJournal(entry.name, opts);
      let journal = read();
      if (journal.recoveredTail) journal = withLock(join(dir, 'journal.jsonl.lock'), read, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
      runs.push(reduceRun(entry.name, journal.events));
    } catch {
      unreadable.push(entry.name);
    }
  }
  return { generation: taskGeneration(runs, keys), unreadable };
}

// The state of each ended run by its journal's path, for as long as the file's size and change time stay.
// shortcut: a removed run's entry stays until the process ends, drop such entries when memory shows it.
const endedRuns = new Map<string, { size: bigint; ctimeNs: bigint; state: RunState }>();

function listedState(root: string, runId: string, opts: Pick<JournalOptions, 'env'>): RunState {
  const dir = join(root, validateRunId(runId));
  const file = join(dir, 'journal.jsonl');
  // Taken before the read, so a line written during it is read on the next call.
  const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  const kept = endedRuns.get(file);
  if (kept && stat?.isFile() && stat.size === kept.size && stat.ctimeNs === kept.ctimeNs) {
    // The folder can turn into one that must not be read while the journal stays. No realpath: a real folder in the checked root is inside it.
    assertTrustedDirStat(dir, lstatSync(dir));
    return kept.state;
  }
  const { state } = readJournal(runId, opts);
  if (state.status === 'ended' && stat) endedRuns.set(file, { size: stat.size, ctimeNs: stat.ctimeNs, state });
  return state;
}

// only: the run ids to read, by name, so a caller that needs a few runs does not read every journal.
export function listRuns(opts: Pick<JournalOptions, 'env'> & { only?: ((runId: string) => boolean) | undefined } = {}): { runs: RunState[]; unreadable: UnreadableRun[] } {
  const root = runsRoot(opts.env);
  const checked = assertContainedDir(root, [], false);
  if (checked === null) return { runs: [], unreadable: [] };
  const entries = readdirSync(checked, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const runs: RunState[] = [];
  const unreadable: UnreadableRun[] = [];
  for (const entry of entries) {
    if (opts.only && !opts.only(entry.name)) continue;
    if (entry.isSymbolicLink()) {
      unreadable.push({ runId: entry.name, error: 'run directory is a symbolic link' });
      continue;
    }
    if (!entry.isDirectory()) continue;
    try {
      runs.push(listedState(root, entry.name, opts));
    } catch (e) {
      unreadable.push({ runId: entry.name, error: (e as Error).message });
    }
  }
  return { runs, unreadable };
}

export function activeClaims(opts: Parameters<typeof listRuns>[0] = {}): {
  claims: Record<string, ActiveClaim>;
  runs: RunState[];
  all: RunState[];
  unreadable: UnreadableRun[];
} {
  const { runs, unreadable } = listRuns(opts);
  const claimedRuns = runs.filter((r) => r.status === 'open' && r.claim.active && r.claim.acquiredAt !== null && r.claim.holder !== null);
  const claims: Record<string, ActiveClaim> = {};
  for (const run of claimedRuns) {
    const candidate: ActiveClaim = {
      at: run.claim.acquiredAt!,
      runId: run.runId,
      generation: run.claim.generation,
      holder: run.claim.holder!,
    };
    for (const k of effectiveClaimKeys(run)) {
      const prev = Object.hasOwn(claims, k) ? claims[k] : undefined;
      if (!prev) {
        claims[k] = candidate;
      } else {
        const candMs = Date.parse(candidate.at);
        const prevMs = Date.parse(prev.at);
        if (candMs > prevMs || (candMs === prevMs && candidate.runId > prev.runId)) {
          claims[k] = candidate;
        }
      }
    }
  }
  return { claims, runs: claimedRuns, all: runs, unreadable };
}
