// Folding a run's journal into tasks.jsonl, scores.jsonl and proposals.jsonl: safe to repeat after a crash, each index under its own lock.
import { closeSync, constants, fstatSync, ftruncateSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { withLock } from '@cedarloom/shared/lock';
import { stateFolder } from '@cedarloom/shared/state';
import {
  appendRegularText,
  assertContainedDir,
  DEFAULT_LOCK_WAIT_MS,
  isBlankSlice,
  type JournalOptions,
  NOFOLLOW,
  NONBLOCK,
  readRegularBuffer,
  runsRoot,
} from './journal-files.mts';
import { readJournal } from './journal-read.mts';
import type { ScoreState, TaskIndexEvent } from './journal-records.mts';
import { isNonNegInt, validateRunId } from './journal-schema.mts';
import { reduceRun } from './journal-state.mts';
import { isObject } from '@cedarloom/shared/is-object';

type FoldedMarkers = {
  tasksSeq: number;
  scoresSeq: number;
  proposalsSeq: number;
};

function readFoldedMarkers(file: string): FoldedMarkers {
  const buf = readRegularBuffer(file);
  if (buf === null) return { tasksSeq: 0, scoresSeq: 0, proposalsSeq: 0 };
  const parsed = JSON.parse(buf.toString('utf8')) as unknown;
  if (!isObject(parsed)) throw new Error(`${file}: not a JSON object`);
  const num = (k: keyof FoldedMarkers) => {
    const v = parsed[k];
    return isNonNegInt(v) ? v : 0;
  };
  return { tasksSeq: num('tasksSeq'), scoresSeq: num('scoresSeq'), proposalsSeq: num('proposalsSeq') };
}

function writeFoldedMarkersAtomic(file: string, markers: FoldedMarkers): void {
  writeFileAtomic(file, `${JSON.stringify(markers, null, 2)}\n`);
}

// Scans a JSONL index file byte-accurately under its lock, healing a crash-truncated partial trailing JSON line (SyntaxError
// without newline) via ftruncateSync and returning the set of existing lines plus whether a valid last line lacked a newline.
function recoverJsonlIndex(file: string): { seen: Set<string>; needsNewline: boolean } {
  const buf = readRegularBuffer(file);
  if (buf === null || buf.length === 0) return { seen: new Set(), needsNewline: false };
  const seen = new Set<string>();
  let validBytes = 0;
  let recoveredTail = false;
  let needsNewline = false;
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(0x0a, pos);
    const terminated = nl !== -1;
    const end = terminated ? nl : buf.length;
    if (isBlankSlice(buf, pos, end)) {
      if (terminated) validBytes = end + 1;
      pos = terminated ? end + 1 : buf.length;
      continue;
    }
    const text = buf.subarray(pos, end).toString('utf8').trim();
    try {
      JSON.parse(text);
    } catch (e) {
      if (!terminated && e instanceof SyntaxError) {
        recoveredTail = true;
        break;
      }
      throw new Error(`${file}: invalid JSON line (${(e as Error).message})`);
    }
    seen.add(text);
    if (terminated) {
      validBytes = end + 1;
      pos = end + 1;
    } else {
      validBytes = buf.length;
      needsNewline = true;
      pos = buf.length;
    }
  }
  if (recoveredTail) {
    const fd = openSync(file, constants.O_RDWR | NOFOLLOW | NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  }
  return { seen, needsNewline: !recoveredTail && needsNewline };
}

function existingLinesSet(file: string): Set<string> {
  const buf = readRegularBuffer(file);
  if (buf === null) return new Set();
  return new Set(buf.toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean));
}

function existingScoreKeys(file: string): Set<string> {
  const keys = new Set<string>();
  const buf = readRegularBuffer(file);
  if (buf === null) return keys;
  for (const line of buf.toString('utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const row = JSON.parse(trimmed) as { job?: unknown; sessions?: unknown; scorer?: unknown };
      if (typeof row.scorer !== 'string') continue;
      const runKey = typeof row.job === 'string' ? row.job : Array.isArray(row.sessions) ? row.sessions.join(' ') : '';
      keys.add(`${runKey}\0${row.scorer}`);
    } catch {
      // Ignore a trailing crash-cut line in scores.jsonl, matching packages/monitor/src/score.mts.
    }
  }
  return keys;
}

// Crash-safe, lock-hierarchy-free idempotent folding of one run's summaries into tasks.jsonl, scores.jsonl and proposals.jsonl.
export function foldRunToIndexes(runId: string, opts: Pick<JournalOptions, 'env' | 'lockWaitMs'> = {}): {
  tasks: number;
  scores: number;
  proposals: number;
} {
  validateRunId(runId);
  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) return { tasks: 0, scores: 0, proposals: 0 };

  const waitMs = opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS;
  const { events } = readJournal(runId, opts);
  reduceRun(runId, events);
  const markersFile = join(dir, 'folded.json');
  const prev = readFoldedMarkers(markersFile);

  const taskItems: { seq: number; row: TaskIndexEvent }[] = [];
  const scoreItems: { seq: number; row: ScoreState }[] = [];
  const proposalItems: { seq: number; row: Record<string, unknown> }[] = [];

  for (const ev of events) {
    if (ev.event === 'run.ended' && ev.taskEvent !== undefined && ev.seq > prev.tasksSeq) {
      taskItems.push({ seq: ev.seq, row: ev.taskEvent });
    } else if (ev.event === 'score.recorded' && ev.seq > prev.scoresSeq) {
      const row: ScoreState = {
        at: ev.at,
        scorer: ev.scorer,
        label: ev.label,
        score: ev.score,
        passed: ev.passed,
        reason: ev.reason,
        repo: ev.repo,
        issue: ev.issue,
        pr: ev.pr,
        job: ev.job,
        sessions: [...ev.sessions],
        judge: { ...ev.judge },
        tokens: ev.tokens ? { ...ev.tokens } : null,
      };
      scoreItems.push({ seq: ev.seq, row });
    } else if (
      (ev.event === 'proposal.created' ||
        ev.event === 'proposal.dismissed' ||
        ev.event === 'proposal.undismissed' ||
        ev.event === 'proposal.filed' ||
        ev.event === 'proposal.linked') &&
      ev.seq > prev.proposalsSeq
    ) {
      const { seq: _seq, ...rest } = ev;
      proposalItems.push({ seq: ev.seq, row: rest });
    }
  }

  const baseState = stateFolder(opts.env);
  let tasksAdded = 0;
  let scoresAdded = 0;
  let proposalsAdded = 0;

  let nextTasksSeq = prev.tasksSeq;
  if (taskItems.length > 0) {
    const tasksFile = join(baseState, 'watcher', 'tasks.jsonl');
    mkdirSync(dirname(tasksFile), { recursive: true, mode: 0o700 });
    withLock(`${tasksFile}.lock`, () => {
      const seen = existingLinesSet(tasksFile);
      for (const item of taskItems) {
        const serialized = JSON.stringify(item.row);
        if (!seen.has(serialized)) {
          appendRegularText(tasksFile, `\n${serialized}`);
          seen.add(serialized);
          tasksAdded++;
        }
        nextTasksSeq = Math.max(nextTasksSeq, item.seq);
      }
    }, waitMs);
  }

  let nextScoresSeq = prev.scoresSeq;
  if (scoreItems.length > 0) {
    const scoresFile = join(baseState, 'scores.jsonl');
    mkdirSync(dirname(scoresFile), { recursive: true, mode: 0o700 });
    withLock(`${scoresFile}.lock`, () => {
      const seen = existingScoreKeys(scoresFile);
      for (const item of scoreItems) {
        const key = `${item.row.job ?? item.row.sessions.join(' ')}\0${item.row.scorer}`;
        if (!seen.has(key)) {
          appendRegularText(scoresFile, `\n${JSON.stringify(item.row)}`);
          seen.add(key);
          scoresAdded++;
        }
        nextScoresSeq = Math.max(nextScoresSeq, item.seq);
      }
    }, waitMs);
  }

  let nextProposalsSeq = prev.proposalsSeq;
  if (proposalItems.length > 0) {
    const proposalsFile = join(baseState, 'watcher', 'proposals.jsonl');
    mkdirSync(dirname(proposalsFile), { recursive: true, mode: 0o700 });
    withLock(`${proposalsFile}.lock`, () => {
      const { seen, needsNewline } = recoverJsonlIndex(proposalsFile);
      const batch: string[] = [];
      for (const item of proposalItems) {
        const serialized = JSON.stringify(item.row);
        if (!seen.has(serialized)) {
          batch.push(serialized);
          seen.add(serialized);
          proposalsAdded++;
        }
        nextProposalsSeq = Math.max(nextProposalsSeq, item.seq);
      }
      if (batch.length > 0) {
        const prefix = needsNewline ? '\n' : '';
        appendRegularText(proposalsFile, `${prefix}${batch.join('\n')}\n`);
      }
    }, waitMs);
  }

  if (nextTasksSeq > prev.tasksSeq || nextScoresSeq > prev.scoresSeq || nextProposalsSeq > prev.proposalsSeq) {
    withLock(join(dir, 'journal.jsonl.lock'), () => {
      const latest = readFoldedMarkers(markersFile);
      writeFoldedMarkersAtomic(markersFile, {
        tasksSeq: Math.max(latest.tasksSeq, nextTasksSeq),
        scoresSeq: Math.max(latest.scoresSeq, nextScoresSeq),
        proposalsSeq: Math.max(latest.proposalsSeq, nextProposalsSeq),
      });
    }, waitMs);
  }

  return { tasks: tasksAdded, scores: scoresAdded, proposals: proposalsAdded };
}
