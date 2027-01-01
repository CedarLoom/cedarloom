// Writing the journal under journal.jsonl.lock: an event with the next seq, an artifact copied as 0400, and a claim taken or released.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, ftruncateSync, linkSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { withLock } from '@cedarloom/shared/lock';
import type { Risk } from '@cedarloom/shared/ranks';
import { JOB_TEMPLATE } from '@cedarloom/shared/run-files';
import {
  appendRegularText,
  assertContainedDir,
  DEFAULT_LOCK_WAIT_MS,
  type JournalOptions,
  NOFOLLOW,
  NONBLOCK,
  readBoundedRegularFile,
  runsRoot,
} from './journal-files.mts';
import { readJournal, readTaskGeneration } from './journal-read.mts';
import type { Byline, JournalEvent, JournalEventPayload, RunState, Stage } from './journal-records.mts';
import {
  isArtifactId,
  isNonEmptyString,
  isSafeBasename,
  isValidIsoTimestamp,
  MAX_ARTIFACT_BYTES,
  normalizeTaskKeys,
  validateJournalEvent,
  validateRunId,
} from './journal-schema.mts';
import { applyEvent, reduceRun } from './journal-state.mts';

// Internal unlocked append: caller MUST hold journal.jsonl.lock and have verified assertContainedDir(root, [runId], ...).
function appendEventLocked(runId: string, payload: JournalEventPayload, opts: JournalOptions = {}): { event: JournalEvent; state: RunState } {
  const dir = join(runsRoot(opts.env), runId);
  const file = join(dir, 'journal.jsonl');
  const { events, recoveredTail, validBytes, needsNewline } = readJournal(runId, opts);

  const current = reduceRun(runId, events);
  const at = opts.at ?? new Date().toISOString();
  const candidate = validateJournalEvent({ ...payload, seq: current.lastSeq + 1, at });
  const nextState = applyEvent(current, candidate);

  if (recoveredTail) {
    const fd = openSync(file, constants.O_RDWR | NOFOLLOW | NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  }

  const prefix = !recoveredTail && needsNewline ? '\n' : '';
  appendRegularText(file, `${prefix}${JSON.stringify(candidate)}\n`);
  return { event: candidate, state: nextState };
}

export function appendEvent(runId: string, payload: JournalEventPayload, opts: JournalOptions = {}): JournalEvent {
  validateRunId(runId);
  const at = opts.at ?? new Date().toISOString();
  validateJournalEvent({ ...payload, seq: 1, at });
  if (payload.event === 'run.started' && payload.parentRunId === runId) throw new Error(`run ${runId}: run.started.parentRunId names the run itself`);
  const create = payload.event === 'run.started';
  const dir = assertContainedDir(runsRoot(opts.env), [runId], create);
  if (dir === null) throw new Error(`run ${runId}: ${payload.event} requires run.started first`);
  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { fence } = opts;
    if (fence) {
      const now = readTaskGeneration(fence.keys, opts, fence.only);
      const lost = now.unreadable.filter((r) => !fence.unreadable.includes(r));
      if (lost.length) throw new Error(`run ${runId}: ${payload.event} refused: run journal(s) ${lost.join(', ')} unreadable`);
      if (now.generation !== fence.generation) throw new Error(`run ${runId}: ${payload.event} refused: stale claim generation ${fence.generation} of ${fence.keys.join(', ')}, now ${now.generation}`);
    }
    return appendEventLocked(runId, payload, { ...opts, at }).event;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

// Copies a regular file (O_NOFOLLOW | O_NONBLOCK, <= 5 MiB) into runs/<runId>/artifacts/<sha256>-<name> atomically as 0o400
// and appends artifact.recorded under one journal.jsonl.lock acquisition.
export function recordArtifact(
  runId: string,
  input: { sourcePath: string; name: string; kind: string; step?: string | undefined; id?: string | undefined },
  opts: JournalOptions = {},
): { event: Extract<JournalEvent, { event: 'artifact.recorded' }>; artifactPath: string } {
  validateRunId(runId);
  if (!isSafeBasename(input.name)) throw new Error(`invalid artifact name: ${String(input.name)}`);
  if (!isNonEmptyString(input.kind)) throw new Error('artifact kind must be non-empty');
  const id = input.id ?? `art-${randomUUID().slice(0, 12)}`;
  if (!isArtifactId(id)) throw new Error(`invalid artifact id: ${String(id)}`);
  if (input.step !== undefined && !isNonEmptyString(input.step)) throw new Error('artifact step must be non-empty');
  const at = opts.at ?? new Date().toISOString();
  if (!isValidIsoTimestamp(at)) throw new Error('at must be a valid ISO-8601 timestamp');

  const root = runsRoot(opts.env);
  const dir = assertContainedDir(root, [runId], false);
  if (dir === null) throw new Error(`run ${runId}: does not exist`);

  const { buf } = readBoundedRegularFile(input.sourcePath, MAX_ARTIFACT_BYTES);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const destName = `${sha256}-${input.name}`;
  const relPath = `artifacts/${destName}`;

  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { events } = readJournal(runId, opts);
    const state = reduceRun(runId, events);
    if (state.startedAt === null) throw new Error(`run ${runId}: run has not started`);
    if (state.status !== 'open') throw new Error(`run ${runId}: run is already ended`);

    const artDir = assertContainedDir(root, [runId, 'artifacts'], true)!;
    const dest = join(artDir, destName);
    const tmp = join(artDir, `.tmp-${process.pid}-${randomUUID()}`);
    let tmpCreated = false;
    try {
      const tmpFd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 0o600);
      tmpCreated = true;
      try {
        if (!fstatSync(tmpFd).isFile()) throw new Error(`${tmp}: not a regular file`);
        writeFileSync(tmpFd, buf);
        fchmodSync(tmpFd, 0o400);
      } finally {
        closeSync(tmpFd);
      }
      try {
        linkSync(tmp, dest);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const { buf: existing, stat: existingStat } = readBoundedRegularFile(dest, MAX_ARTIFACT_BYTES);
        if ((existingStat.mode & 0o777) !== 0o400) {
          throw new Error(`${dest}: existing artifact permissions are not immutable 0400`);
        }
        if (existingStat.nlink !== 1) {
          throw new Error(`${dest}: existing artifact has unexpected hard link count ${existingStat.nlink}`);
        }
        if (typeof process.getuid === 'function' && existingStat.uid !== process.getuid()) {
          throw new Error(`${dest}: existing artifact is not owned by the current user`);
        }
        const existingSha = createHash('sha256').update(existing).digest('hex');
        if (existingSha !== sha256) {
          throw new Error(`${dest}: existing artifact digest mismatch`);
        }
      }
    } finally {
      if (tmpCreated) rmSync(tmp, { force: true });
    }

    const { event } = appendEventLocked(
      runId,
      {
        event: 'artifact.recorded',
        id,
        name: input.name,
        kind: input.kind,
        sha256,
        bytes: buf.length,
        path: relPath,
        ...(input.step !== undefined ? { step: input.step } : {}),
      },
      { ...opts, at },
    );
    return { event: event as Extract<JournalEvent, { event: 'artifact.recorded' }>, artifactPath: dest };
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

export function acquireClaim(
  runId: string,
  input: {
    holder: string;
    taskKeys?: string[] | undefined;
    repo?: string | undefined;
    template?: string | undefined;
    risk?: Risk | undefined;
    issue?: number | null | undefined;
    pr?: number | null | undefined;
    branch?: string | undefined;
    jobId?: string | undefined;
    reason?: string | undefined;
    by?: Byline | undefined;
  },
  opts: JournalOptions = {},
): Extract<JournalEvent, { event: 'claim.acquired' }> {
  validateRunId(runId);
  if (!isNonEmptyString(input.holder)) throw new Error('claim holder must be non-empty');
  const taskKeys = input.taskKeys !== undefined ? normalizeTaskKeys(input.taskKeys, 'taskKeys') : [];
  const root = runsRoot(opts.env);
  const existingDir = assertContainedDir(root, [runId], false);
  const derivedRepo = input.repo ?? taskKeys[0]?.split('#')[0];
  if (existingDir === null && (!derivedRepo || !REPO_NAME.test(derivedRepo))) {
    throw new Error('acquireClaim on a new run requires repo or a valid owner/repo#n taskKey');
  }
  const dir = existingDir ?? assertContainedDir(root, [runId], true)!;

  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { events } = readJournal(runId, opts);
    let state = reduceRun(runId, events);
    if (events.length === 0) {
      if (!derivedRepo || !REPO_NAME.test(derivedRepo)) {
        throw new Error('acquireClaim on a new run requires repo or a valid owner/repo#n taskKey');
      }
      state = appendEventLocked(
        runId,
        {
          event: 'run.started',
          repo: derivedRepo,
          template: input.template ?? JOB_TEMPLATE,
          risk: input.risk ?? 'medium',
          ...(input.issue !== undefined ? { issue: input.issue } : {}),
          ...(input.pr !== undefined ? { pr: input.pr } : {}),
          ...(input.branch !== undefined ? { branch: input.branch } : {}),
          ...(taskKeys.length > 0 ? { taskKeys } : {}),
          ...(input.jobId !== undefined ? { jobId: input.jobId } : {}),
        },
        opts,
      ).state;
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: 'claim.acquired',
        holder: input.holder,
        generation: state.claim.generation + 1,
        ...(taskKeys.length > 0 ? { taskKeys } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...input.by,
      },
      opts,
    );
    return event as Extract<JournalEvent, { event: 'claim.acquired' }>;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}

export function releaseClaim(
  runId: string,
  input: {
    holder?: string | undefined;
    generation?: number | undefined;
    reason?: string | undefined;
    summary?: string | undefined;
    stage?: Stage | undefined;
    endRun?: boolean | undefined;
    outcome?: string | undefined;
    by?: Byline | undefined;
  } = {},
  opts: JournalOptions = {},
): Extract<JournalEvent, { event: 'claim.released' }> {
  validateRunId(runId);
  const dir = assertContainedDir(runsRoot(opts.env), [runId], false);
  if (dir === null) throw new Error(`run ${runId}: does not exist`);

  return withLock(join(dir, 'journal.jsonl.lock'), () => {
    const { events } = readJournal(runId, opts);
    const state = reduceRun(runId, events);
    if (!state.claim.active) throw new Error(`run ${runId}: no active claim`);
    if (input.generation !== undefined && input.generation !== state.claim.generation) {
      throw new Error(`run ${runId}: stale claim release generation ${input.generation}, current is ${state.claim.generation}`);
    }
    const { event } = appendEventLocked(
      runId,
      {
        event: 'claim.released',
        generation: state.claim.generation,
        ...(input.holder !== undefined ? { holder: input.holder } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.stage !== undefined ? { stage: input.stage } : {}),
        ...input.by,
      },
      opts,
    );
    if (input.endRun === true) {
      appendEventLocked(
        runId,
        {
          event: 'run.ended',
          outcome: input.outcome ?? 'released',
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
        },
        opts,
      );
    }
    return event as Extract<JournalEvent, { event: 'claim.released' }>;
  }, opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS);
}
