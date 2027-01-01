import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  acquireClaim,
  activeClaims,
  appendEvent,
  artifactsDir,
  effectiveClaimKeys,
  foldRunToIndexes,
  isValidIsoTimestamp,
  type JournalEvent,
  type JournalEventPayload,
  journalPath,
  listRuns,
  MAX_ARTIFACT_BYTES,
  readJournal,
  recordArtifact,
  reduceRun,
  releaseClaim,
  runDir,
  runsRoot,
} from '../src/journal.mts';
import { dismissProposal, foldProposalEvents, fingerprintOf, listProposals, proposalIdOf, readProposalEvents, recordProposals } from '@cedarloom/watcher/proposals';
import { fold as foldTasks, read as readTasks } from '@cedarloom/watcher/tasks';

const JOURNAL_URL = fileURLToPath(new URL('../src/journal.mts', import.meta.url));
const LOCK_URL = fileURLToPath(new URL('../../shared/src/lock.mts', import.meta.url));

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);

function makeEnv(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-journal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  const env = { ...process.env, XDG_STATE_HOME: state };
  return { root, state, env };
}

test('journal: appends schema-checked events with monotonic seq, rejects invalid payloads, traversal, symlinks and post-end appends', (t) => {
  const { root, env } = makeEnv(t);
  const runId = 'run-seq-1';

  // Strict ISO validation rejects calendar rollovers and 24:00:00.
  assert.equal(isValidIsoTimestamp('2026-12-16T12:00:00Z'), true);
  assert.equal(isValidIsoTimestamp('2026-02-15T01:00:00+05:00'), true);
  assert.equal(isValidIsoTimestamp('2026-02-30T00:00:00Z'), false);
  assert.equal(isValidIsoTimestamp('2026-02-15T24:00:00Z'), false);
  assert.equal(isValidIsoTimestamp('not-a-date'), false);

  // Path traversal in runId is refused.
  assert.throws(() => appendEvent('../escape', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium' }, { env }));
  assert.throws(() => appendEvent('a/b', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium' }, { env }));

  // Must start with run.started and a rejected non-start append must not leave an empty run dir behind.
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'build', kind: 'skill' }, { env }));
  assert.throws(() => readdirSync(runsRoot(env)), { code: 'ENOENT' });

  const e1 = appendEvent(runId, {
    event: 'run.started',
    repo: 'acme/app',
    template: 'builtin/implement-review',
    risk: 'medium',
    issue: 42,
    pr: 99,
    branch: 'feat/42',
    taskKeys: ['Acme/App#42', 'acme/app#42', 'acme/app#99', 'PROJ#42'],
    jobId: 'job-42',
  }, { env, at: '2026-12-16T10:00:00.000Z' });
  assert.equal(e1.seq, 1);
  // Persisted taskKeys, an outside tracker key's too, are normalized lowercase and deduplicated on disk.
  const persistedFirst = JSON.parse(readFileSync(journalPath(runId, env), 'utf8').trim().split('\n')[0]!) as { taskKeys: string[] };
  assert.deepEqual(persistedFirst.taskKeys, ['acme/app#42', 'acme/app#99', 'proj#42']);

  // Malformed nested taskEvent (e.g. ci: [null], reviews: [null]) is rejected.
  assert.throws(() => appendEvent(runId, {
    event: 'run.ended',
    outcome: 'merged',
    taskEvent: {
      event: 'closed',
      at: '2026-12-16T10:03:00.000Z',
      repo: 'acme/app',
      issue: 42,
      pr: 99,
      state: 'merged',
      pushed: '2026-12-16T10:01:00.000Z',
      opened: '2026-12-16T10:01:00.000Z',
      ci: [null],
      reviews: [null],
      questions: 0,
      owner: [],
    },
  }, { env }));

  // Duplicate run.started refused.
  assert.throws(() => appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env }));

  // Invalid timestamp or schema rejected.
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'build', kind: 'skill' }, { env, at: '2026-02-30T00:00:00Z' }));
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: '', kind: 'skill' }, { env }));

  const e2 = appendEvent(runId, { event: 'step.started', step: 'build', kind: 'skill' }, { env, at: '2026-12-16T10:01:00.000Z' });
  assert.equal(e2.seq, 2);

  const e3 = appendEvent(runId, { event: 'step.ended', step: 'build', outcome: 'ok', durationMs: 1200 }, { env, at: '2026-12-16T10:02:00.000Z' });
  assert.equal(e3.seq, 3);

  const e4 = appendEvent(runId, { event: 'run.ended', outcome: 'done', reason: 'merged' }, { env, at: '2026-12-16T10:03:00.000Z' });
  assert.equal(e4.seq, 4);

  // Ended run is strictly immutable.
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'extra', kind: 'skill' }, { env }));

  // Symlinked run directory is rejected (containment).
  const outside = join(root, 'outside');
  mkdirSync(outside, { recursive: true });
  symlinkSync(outside, join(runsRoot(env), 'linked-run'));
  assert.throws(() => appendEvent('linked-run', { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env }));
  assert.throws(() => readJournal('linked-run', { env }));

  // Symlinked journal.jsonl inside real run dir is rejected via O_NOFOLLOW.
  const symDir = runDir('sym-journal', env);
  mkdirSync(symDir, { recursive: true });
  const targetFile = join(outside, 'target.jsonl');
  writeFileSync(targetFile, '');
  symlinkSync(targetFile, journalPath('sym-journal', env));
  assert.throws(() => readJournal('sym-journal', { env }));
  assert.throws(() => appendEvent('sym-journal', { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env }));

  // listRuns reports both symlinked run dir and symlinked journal as unreadable.
  const listed = listRuns({ env });
  assert.deepEqual(listed.runs.map((r) => r.runId), [runId]);
  assert.deepEqual(listed.unreadable.map((u) => u.runId).sort(), ['linked-run', 'sym-journal']);
});

test('journal trigger fields: run.started records and reduces trigger, dedupKey, parentRunId and chainDepth, refusing a chainDepth above 3', (t) => {
  const { env } = makeEnv(t);
  const start = { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' } as const;
  appendEvent('plain', start, { env });
  const plain = reduceRun('plain', readJournal('plain', { env }).events);
  assert.deepEqual([plain.trigger, plain.dedupKey, plain.parentRunId, plain.chainDepth], [null, null, null, 0]);
  appendEvent('chained', { ...start, trigger: 'after-merge', dedupKey: 'run.ended:plain', parentRunId: 'plain', chainDepth: 3 }, { env });
  const chained = reduceRun('chained', readJournal('chained', { env }).events);
  assert.deepEqual([chained.trigger, chained.dedupKey, chained.parentRunId, chained.chainDepth], ['after-merge', 'run.ended:plain', 'plain', 3]);
  appendEvent('first', { ...start, trigger: 'implement', dedupKey: 'acme/app#7@2026-12-18T00:00:00Z', chainDepth: 0 }, { env });
  assert.equal(reduceRun('first', readJournal('first', { env }).events).chainDepth, 0);
  for (const [extra, why] of [
    // Each breaks a rule, so none has the event's type.
    [{ parentRunId: 'plain', chainDepth: 4 }, /chainDepth must be an integer from 0 to 3/],
    [{ chainDepth: -1 }, /chainDepth/],
    [{ parentRunId: 'plain', chainDepth: 1.5 }, /chainDepth/],
    [{ parentRunId: 'plain', chainDepth: '1' }, /chainDepth/],
    [{ chainDepth: 1 }, /parentRunId goes with a chainDepth/],
    [{ parentRunId: 'plain' }, /parentRunId goes with a chainDepth/],
    [{ parentRunId: 'plain', chainDepth: 0 }, /parentRunId goes with a chainDepth/],
    [{ parentRunId: '../x', chainDepth: 1 }, /parentRunId must be a run id/],
    [{ trigger: 'implement' }, /trigger and run.started.dedupKey go together/],
    [{ dedupKey: 'k' }, /trigger and run.started.dedupKey go together/],
    [{ trigger: 'Ready', dedupKey: 'k' }, /trigger must be a trigger name/],
    [{ trigger: 'implement', dedupKey: 'a key' }, /dedupKey must be/],
    [{ trigger: 'implement', dedupKey: 'k'.repeat(257) }, /dedupKey must be/],
    [{ parentRunId: 'refused', chainDepth: 1 }, /names the run itself/],
  ] as [object, RegExp][]) {
    assert.throws(() => appendEvent('refused', { ...start, ...extra }, { env }), why, JSON.stringify(extra));
  }
  assert.equal(readJournal('refused', { env }).events.length, 0);
});

test('journal flow resume fields: step.ended records its transition, run.started its planHash, and run.escalated the template and planHash it goes on with', (t) => {
  const { env } = makeEnv(t);
  const hash = 'a'.repeat(64), next = 'b'.repeat(64);
  const start = { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' } as const;
  appendEvent('resumed', { ...start, planHash: hash }, { env });
  appendEvent('resumed', { event: 'step.started', step: 'review', kind: 'skill' }, { env });
  appendEvent('resumed', { event: 'step.ended', step: 'review', outcome: 'ok', transition: 'findings' }, { env });
  appendEvent('resumed', { event: 'step.started', step: 'fix', kind: 'skill' }, { env });
  appendEvent('resumed', { event: 'step.ended', step: 'fix', outcome: 'stopped' }, { env });
  let run = reduceRun('resumed', readJournal('resumed', { env }).events);
  assert.deepEqual([run.planHash, run.steps.map((s) => s.transition)], [hash, ['findings', undefined]]);
  // An escalation that keeps the template keeps its hash; one that plans anew names both.
  appendEvent('resumed', { event: 'run.escalated', fromRisk: 'medium', toRisk: 'high', reason: 'paths' }, { env });
  appendEvent('resumed', { event: 'run.escalated', fromRisk: 'high', toRisk: 'critical', reason: 'auth', template: 'builtin/implement-review', planHash: next }, { env });
  run = reduceRun('resumed', readJournal('resumed', { env }).events);
  assert.deepEqual([run.template, run.planHash, run.risk, run.escalations.map((e) => e.template ?? null)], ['builtin/implement-review', next, 'critical', [null, 'builtin/implement-review']]);
  appendEvent('plain', start, { env });
  assert.equal(reduceRun('plain', readJournal('plain', { env }).events).planHash, null);

  for (const [extra, why] of [[{ planHash: 'A'.repeat(64) }, /planHash must be 64/], [{ planHash: 'a'.repeat(63) }, /planHash must be 64/], [{ planHash: 7 }, /planHash must be 64/]] as [object, RegExp][]) {
    assert.throws(() => appendEvent('refused', { ...start, ...extra }, { env }), why, JSON.stringify(extra));
  }
  appendEvent('steps', start, { env });
  for (const [ended, why] of [
    [{ outcome: 'ok', transition: 'done' }, /transition is invalid/],
    [{ outcome: 'ok', transition: 1 }, /transition is invalid/],
    [{ outcome: 'stopped', transition: 'ok' }, /goes only with the outcome ok or failed/],
    [{ outcome: 'skipped', transition: 'fail' }, /goes only with the outcome ok or failed, or ok with skipped/],
  ] as [object, RegExp][]) {
    appendEvent('steps', { event: 'step.started', step: 'build', kind: 'skill' }, { env });
    assert.throws(() => appendEvent('steps', { event: 'step.ended', step: 'build', ...ended } as JournalEventPayload, { env }), why, JSON.stringify(ended));
    appendEvent('steps', { event: 'step.ended', step: 'build', outcome: 'stopped' }, { env });
  }
  const escalated = { event: 'run.escalated', fromRisk: 'medium', toRisk: 'critical', reason: 'auth' } as const;
  for (const [extra, why] of [[{ template: 'builtin/implement-review' }, /template goes with its planHash/], [{ template: '', planHash: next }, /template must be non-empty/], [{ planHash: 'x' }, /planHash must be 64/]] as [object, RegExp][]) {
    assert.throws(() => appendEvent('plain', { ...escalated, ...extra }, { env }), why, JSON.stringify(extra));
  }
  assert.equal(readJournal('refused', { env }).events.length, 0);
});

test('journal: a run that starts without a class gets one once, and only an escalation changes it after', (t) => {
  const { env } = makeEnv(t);
  appendEvent('unclassed', { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: null }, { env });
  const run = () => reduceRun('unclassed', readJournal('unclassed', { env }).events);
  assert.equal(run().risk, null);
  assert.throws(() => appendEvent('unclassed', { event: 'run.escalated', fromRisk: 'medium', toRisk: 'critical', reason: 'auth' }, { env }));
  appendEvent('unclassed', { event: 'run.classified', risk: 'high' }, { env });
  assert.throws(() => appendEvent('unclassed', { event: 'run.classified', risk: 'medium' }, { env }), /its class is high already/);
  appendEvent('unclassed', { event: 'run.returned', reason: 'another flow builds it' }, { env });
  assert.deepEqual([run().risk, run().returned], ['high', 'another flow builds it']);
});

test('journal: recovers UTF-8 truncated tails, heals missing newline on valid tail, and fails closed on corrupt interior or tampered tails', (t) => {
  const { env } = makeEnv(t);
  const runId = 'run-tail-1';

  appendEvent(runId, {
    event: 'run.started',
    repo: 'acme/app',
    template: 'builtin/implement-review',
    risk: 'medium',
    branch: 'feat/utf8-日本語-é',
  }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(runId, {
    event: 'step.started',
    step: 'build',
    kind: 'skill',
    skill: 'workflow-αβγ',
  }, { env, at: '2026-12-16T10:01:00.000Z' });

  const file = journalPath(runId, env);
  // Simulate crash mid-write leaving partial JSON without trailing newline after multi-byte UTF-8 lines.
  appendFileSync(file, '{"seq":3,"at":"2026-12-16T10:02:00.000Z","event":"step.en');

  const recovered = readJournal(runId, { env });
  assert.equal(recovered.recoveredTail, true);
  assert.equal(recovered.events.length, 2);

  // Next locked append truncates corrupt partial line at exact UTF-8 byte offset and continues seq cleanly at 3.
  const e3 = appendEvent(runId, { event: 'step.ended', step: 'build', outcome: 'ok' }, { env, at: '2026-12-16T10:02:00.000Z' });
  assert.equal(e3.seq, 3);
  const clean = readJournal(runId, { env });
  assert.equal(clean.recoveredTail, false);
  assert.equal(clean.events.length, 3);

  // Valid final line lacking trailing newline is preserved and next append prepends newline cleanly.
  const raw = readFileSync(file, 'utf8');
  writeFileSync(file, raw.slice(0, -1));
  const noNl = readJournal(runId, { env });
  assert.equal(noNl.needsNewline, true);
  assert.equal(noNl.events.length, 3);
  const e4 = appendEvent(runId, { event: 'question.asked', questionId: 'q1', prompt: 'Pick one?' }, { env, at: '2026-12-16T10:03:00.000Z' });
  assert.equal(e4.seq, 4);
  assert.equal(readJournal(runId, { env }).events.length, 4);

  // Tampered non-newline-terminated trailing line (schema invalid OR invariant/seq invalid) MUST fail closed.
  const tamperedRun = 'run-tampered-tail';
  appendEvent(tamperedRun, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'critical' }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(tamperedRun, { event: 'gate.opened', gateId: 'g1', kind: 'owner', headSha: SHA_A }, { env, at: '2026-12-16T10:01:00.000Z' });
  appendFileSync(
    journalPath(tamperedRun, env),
    JSON.stringify({ seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'gate.resolved', gateId: 'g1', decision: 'approved', actor: 'bob', authenticated: false, headSha: SHA_A }),
  );
  assert.throws(() => readJournal(tamperedRun, { env }));

  // Non-newline-terminated trailing line with valid schema but non-monotonic seq MUST fail closed (not be truncated).
  const badSeqTail = 'run-bad-seq-tail';
  appendEvent(badSeqTail, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendFileSync(
    journalPath(badSeqTail, env),
    JSON.stringify({ seq: 9, at: '2026-12-16T10:01:00.000Z', event: 'step.started', step: 'build', kind: 'skill' }),
  );
  assert.throws(() => readJournal(badSeqTail, { env }));

  // Direct replay-tampering checks via reduceRun() and readJournal() (wrong seq, headSha mismatch, stale claim generation, downgrade, post-end).
  const baseStart: JournalEvent = { seq: 1, at: '2026-12-16T10:00:00.000Z', event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'high' };
  assert.throws(() => reduceRun('r', [baseStart, { seq: 3, at: '2026-12-16T10:01:00.000Z', event: 'step.started', step: 's', kind: 'skill' }]));
  assert.throws(() => reduceRun('r', [
    baseStart,
    { seq: 2, at: '2026-12-16T10:01:00.000Z', event: 'gate.opened', gateId: 'g', kind: 'owner', headSha: SHA_A },
    { seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'gate.resolved', gateId: 'g', decision: 'approved', actor: 'me', authenticated: true, headSha: SHA_B },
  ]));
  assert.throws(() => reduceRun('r', [
    baseStart,
    { seq: 2, at: '2026-12-16T10:01:00.000Z', event: 'claim.acquired', holder: 'owner', generation: 1 },
    { seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'claim.released', generation: 2 },
  ]));
  assert.throws(() => reduceRun('r', [
    baseStart,
    { seq: 2, at: '2026-12-16T10:01:00.000Z', event: 'run.escalated', fromRisk: 'high', toRisk: 'medium', reason: 'down' },
  ]));
  assert.throws(() => reduceRun('r', [
    baseStart,
    { seq: 2, at: '2026-12-16T10:01:00.000Z', event: 'run.ended', outcome: 'done' },
    { seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'step.started', step: 'after', kind: 'skill' },
  ]));
  const replayPostEnd = 'run-replay-post-end';
  appendEvent(replayPostEnd, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(replayPostEnd, { event: 'run.ended', outcome: 'done' }, { env, at: '2026-12-16T10:01:00.000Z' });
  appendFileSync(journalPath(replayPostEnd, env), `${JSON.stringify({ seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'step.started', step: 'after', kind: 'skill' })}\n`);
  assert.throws(() => readJournal(replayPostEnd, { env }));

  // Corrupt newline-terminated line (interior or final) MUST fail closed.
  const corruptRun = 'run-corrupt-interior';
  appendEvent(corruptRun, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendFileSync(journalPath(corruptRun, env), '{"seq":2,"broken\n');
  appendFileSync(journalPath(corruptRun, env), `${JSON.stringify({ seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'run.ended', outcome: 'done' })}\n`);
  assert.throws(() => readJournal(corruptRun, { env }));
});

test('journal: pure reduceRun enforces all 19 ADR 0013 event types, generation fences, head-bound authenticated gates and no-downgrade escalations', (t) => {
  const { root, env } = makeEnv(t);
  const runId = 'run-all-events';

  const artifactSrc = join(root, 'review.txt');
  writeFileSync(artifactSrc, 'review findings\n');

  const fp = fingerprintOf('backlog', 'acme/app', 'cleanup-dead-flag');
  const pid = proposalIdOf(fp);

  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium', issue: 7, pr: 11, branch: 'feat/7', taskKeys: ['acme/app#7'] }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(runId, { event: 'step.started', step: 'review', kind: 'skill', agent: 'claude', model: 'opus', effort: 'high' }, { env, at: '2026-12-16T10:01:00.000Z' });

  const art = recordArtifact(runId, { sourcePath: artifactSrc, name: 'review.txt', kind: 'review-report', step: 'review', id: 'art-rev-1' }, { env, at: '2026-12-16T10:01:30.000Z' });
  assert.equal(art.event.seq, 3);

  appendEvent(runId, {
    event: 'verdict.recorded',
    step: 'review',
    reviewer: 'claude-reviewer',
    vendor: 'claude',
    verdict: 'pass',
    treeSha: SHA_A,
    baseSha: SHA_B,
    ruleHash: 'rule-v1',
    findings: { blocking: 0, important: 0, minor: 1 },
    artifactId: 'art-rev-1',
  }, { env, at: '2026-12-16T10:02:00.000Z' });
  appendEvent(runId, { event: 'step.ended', step: 'review', outcome: 'ok', durationMs: 60_000 }, { env, at: '2026-12-16T10:02:01.000Z' });

  // Escalation medium -> critical works; downgrade critical -> high is refused.
  appendEvent(runId, { event: 'run.escalated', fromRisk: 'medium', toRisk: 'critical', reason: 'touched sensitive path', changedPaths: ['auth.mts'] }, { env, at: '2026-12-16T10:02:30.000Z' });
  assert.throws(() => appendEvent(runId, { event: 'run.escalated', fromRisk: 'critical', toRisk: 'high', reason: 'downgrade' }, { env }));

  // Gate opened bound to SHA_A: wrong headSha or authenticated !== true is refused.
  appendEvent(runId, { event: 'gate.opened', gateId: 'merge-gate', kind: 'owner-merge', headSha: SHA_A, summary: 'Ready for merge' }, { env, at: '2026-12-16T10:03:00.000Z' });
  assert.throws(() => appendEvent(runId, { event: 'gate.resolved', gateId: 'merge-gate', decision: 'approved', actor: 'owner', authenticated: true, headSha: SHA_C }, { env }));
  assert.throws(() => appendEvent(runId, { event: 'gate.resolved', gateId: 'merge-gate', decision: 'approved', actor: 'owner', authenticated: false as never, headSha: SHA_A }, { env }));
  appendEvent(runId, { event: 'gate.resolved', gateId: 'merge-gate', decision: 'approved', actor: 'owner', authenticated: true, headSha: SHA_A, reason: 'lgtm' }, { env, at: '2026-12-16T10:04:00.000Z' });

  // Questions.
  appendEvent(runId, { event: 'question.asked', questionId: 'q-1', prompt: 'Ship?', options: ['A', 'B'] }, { env, at: '2026-12-16T10:05:00.000Z' });
  appendEvent(runId, { event: 'question.answered', questionId: 'q-1', answer: 'A', actor: 'owner' }, { env, at: '2026-12-16T10:05:30.000Z' });

  // Generation-fenced claims.
  const c1 = acquireClaim(runId, { holder: 'owner', taskKeys: ['acme/app#7', 'acme/app#11'] }, { env, at: '2026-12-16T10:06:00.000Z' });
  assert.equal(c1.generation, 1);
  assert.throws(() => acquireClaim(runId, { holder: 'other', taskKeys: ['acme/app#7'] }, { env }));
  assert.throws(() => releaseClaim(runId, { generation: 99 }, { env }));
  const r1 = releaseClaim(runId, { holder: 'owner', generation: 1, reason: 'handback' }, { env, at: '2026-12-16T10:06:30.000Z' });
  assert.equal(r1.generation, 1);
  const c2 = acquireClaim(runId, { holder: 'owner', taskKeys: ['acme/app#7'] }, { env, at: '2026-12-16T10:07:00.000Z' });
  assert.equal(c2.generation, 2);
  releaseClaim(runId, { holder: 'owner', generation: 2 }, { env, at: '2026-12-16T10:07:30.000Z' });

  // Proposals (created -> dismissed -> undismissed -> linked -> filed).
  appendEvent(runId, {
    event: 'proposal.created',
    id: pid,
    fingerprint: fp,
    origin: 'backlog',
    repo: 'acme/app',
    key: 'cleanup-dead-flag',
    title: 'Remove unused flag',
    why: 'Dead code',
    impact: 'Cleaner config',
    evidence: 'grep shows 0 callers',
    removal: true,
    body: 'Body text',
  }, { env, at: '2026-12-16T10:08:00.000Z' });
  appendEvent(runId, { event: 'proposal.dismissed', id: pid, fingerprint: fp, reason: 'later' }, { env, at: '2026-12-16T10:08:10.000Z' });
  appendEvent(runId, { event: 'proposal.undismissed', id: pid, fingerprint: fp, reason: 'reconsidered' }, { env, at: '2026-12-16T10:08:20.000Z' });
  appendEvent(runId, { event: 'proposal.linked', id: pid, fingerprint: fp, repo: 'acme/app', issue: 120, url: 'https://github.com/acme/app/issues/120' }, { env, at: '2026-12-16T10:08:30.000Z' });
  appendEvent(runId, { event: 'proposal.filed', id: pid, fingerprint: fp, repo: 'acme/app', issue: 120, url: 'https://github.com/acme/app/issues/120' }, { env, at: '2026-12-16T10:08:40.000Z' });
  // Undismiss after filed must NOT downgrade status from filed to open.
  appendEvent(runId, { event: 'proposal.undismissed', id: pid, fingerprint: fp }, { env, at: '2026-12-16T10:08:50.000Z' });

  // Score + run.ended.
  appendEvent(runId, {
    event: 'score.recorded',
    scorer: 'clarity',
    label: 'Clarity',
    score: 5,
    passed: true,
    reason: 'Clear diff',
    repo: 'acme/app',
    issue: 7,
    pr: 11,
    job: 'job-7',
    sessions: ['s-1'],
    judge: { agent: 'claude', model: 'sonnet' },
    tokens: { input: 100, output: 20, cacheWrite: 0 },
  }, { env, at: '2026-12-16T10:09:00.000Z' });
  appendEvent(runId, { event: 'run.ended', outcome: 'merged' }, { env, at: '2026-12-16T10:10:00.000Z' });

  const { events } = readJournal(runId, { env });
  const deepFreeze = <T,>(obj: T): T => {
    if (obj && typeof obj === 'object') {
      Object.freeze(obj);
      for (const v of Object.values(obj)) deepFreeze(v);
    }
    return obj;
  };
  const frozen = deepFreeze(events.map((e) => structuredClone(e)));
  const s1 = reduceRun(runId, frozen);
  const s2 = reduceRun(runId, frozen);
  assert.deepEqual(s1, s2);
  assert.equal(s1.status, 'ended');
  assert.equal(s1.risk, 'critical');
  assert.equal(s1.escalations.length, 1);
  assert.equal(s1.steps.length, 1);
  assert.equal(s1.steps[0]?.status, 'ok');
  assert.equal(s1.artifacts.length, 1);
  assert.equal(s1.verdicts.length, 1);
  assert.equal(s1.verdicts[0]?.treeSha, SHA_A);
  assert.equal(s1.gates['merge-gate']?.status, 'resolved');
  assert.equal(s1.gates['merge-gate']?.authenticated, true);
  assert.equal(s1.questions['q-1']?.status, 'answered');
  assert.equal(s1.claim.active, false);
  assert.equal(s1.claim.generation, 2);
  assert.equal(s1.proposals[fp]?.status, 'filed');
  assert.equal(s1.scores.length, 1);
});

test('journal: recordArtifact enforces O_NOFOLLOW, regular-file check, 5 MiB cap, 0o400 immutability, open-run check and content-addressed EEXIST', (t) => {
  const { root, env } = makeEnv(t);
  const runId = 'run-art-1';

  // Nonexistent run does not create directory.
  const regular = join(root, 'note.txt');
  writeFileSync(regular, 'immutable payload\n');
  assert.throws(() => recordArtifact('missing-run', { sourcePath: regular, name: 'note.txt', kind: 'log' }, { env }));
  assert.throws(() => readdirSync(runsRoot(env)), { code: 'ENOENT' });

  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env });

  // Symlink source rejected via O_NOFOLLOW.
  const symSrc = join(root, 'link.txt');
  symlinkSync(regular, symSrc);
  assert.throws(() => recordArtifact(runId, { sourcePath: symSrc, name: 'link.txt', kind: 'log' }, { env }));

  // Directory source rejected (not a regular file).
  const dirSrc = join(root, 'a-dir');
  mkdirSync(dirSrc);
  assert.throws(() => recordArtifact(runId, { sourcePath: dirSrc, name: 'dir.txt', kind: 'log' }, { env }));

  // POSIX FIFO rejected immediately via O_NONBLOCK + fstatSync(fd).isFile() without hanging.
  if (process.platform !== 'win32') {
    const fifoSrc = join(root, 'pipe.fifo');
    execFileSync('mkfifo', [fifoSrc]);
    assert.throws(() => recordArtifact(runId, { sourcePath: fifoSrc, name: 'pipe.txt', kind: 'log' }, { env }));
  }

  // File over 5 MiB rejected.
  const bigSrc = join(root, 'big.bin');
  writeFileSync(bigSrc, Buffer.alloc(MAX_ARTIFACT_BYTES + 1, 0x41));
  assert.throws(() => recordArtifact(runId, { sourcePath: bigSrc, name: 'big.bin', kind: 'blob' }, { env }));

  // Valid regular file copied atomically as 0o400.
  // An id follows a run id's pattern, as the app's artifact query does: none starts with '.', '_' or '-'.
  for (const id of ['.a', '_a', '-a']) assert.throws(() => recordArtifact(runId, { sourcePath: regular, name: 'note.txt', kind: 'log', id }, { env }), Error, id);
  const res1 = recordArtifact(runId, { sourcePath: regular, name: 'note.txt', kind: 'log', id: 'a1' }, { env });
  const expectedSha = createHash('sha256').update('immutable payload\n').digest('hex');
  assert.equal(res1.event.sha256, expectedSha);
  assert.equal(res1.event.path, `artifacts/${expectedSha}-note.txt`);
  const fd = openSync(res1.artifactPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const st = fstatSync(fd);
    assert.equal(st.isFile(), true);
    assert.equal(st.mode & 0o777, 0o400);
    assert.equal(readFileSync(fd, 'utf8'), 'immutable payload\n');
  } finally {
    closeSync(fd);
  }

  // Re-recording identical content hits EEXIST and succeeds without overwriting.
  const res2 = recordArtifact(runId, { sourcePath: regular, name: 'note.txt', kind: 'log', id: 'a2' }, { env });
  assert.equal(res2.artifactPath, res1.artifactPath);

  // Existing destination with non-0400 permissions fails closed on EEXIST even with identical content.
  const modeSrc = join(root, 'mode.txt');
  writeFileSync(modeSrc, 'mode check payload\n');
  const modeSha = createHash('sha256').update('mode check payload\n').digest('hex');
  writeFileSync(join(artifactsDir(runId, env), `${modeSha}-mode.txt`), 'mode check payload\n', { flag: 'wx', mode: 0o600 });
  assert.throws(() => recordArtifact(runId, { sourcePath: modeSrc, name: 'mode.txt', kind: 'log', id: 'a-mode' }, { env }));

  // Tampered existing artifact at destination fails closed on EEXIST digest check even when 0o400.
  const tamperSrc = join(root, 'tamper.txt');
  writeFileSync(tamperSrc, 'expected payload\n');
  const tamperSha = createHash('sha256').update('expected payload\n').digest('hex');
  writeFileSync(join(artifactsDir(runId, env), `${tamperSha}-tamper.txt`), 'tampered!\n', { flag: 'wx', mode: 0o400 });
  assert.throws(() => recordArtifact(runId, { sourcePath: tamperSrc, name: 'tamper.txt', kind: 'log', id: 'a3' }, { env }));

  // Ended run refuses recordArtifact without creating new artifact files.
  appendEvent(runId, { event: 'run.ended', outcome: 'done' }, { env });
  const another = join(root, 'after.txt');
  writeFileSync(another, 'too late\n');
  const beforeFiles = readdirSync(artifactsDir(runId, env)).sort();
  assert.throws(() => recordArtifact(runId, { sourcePath: another, name: 'after.txt', kind: 'log' }, { env }));
  assert.deepEqual(readdirSync(artifactsDir(runId, env)).sort(), beforeFiles);
});

test('journal: foldRunToIndexes idempotently folds tasks.jsonl, scores.jsonl (including job: null) and proposals.jsonl surviving run cleanup', (t) => {
  const { state, env } = makeEnv(t);
  const runId = 'run-fold-1';
  const fpKeep = fingerprintOf('backlog', 'acme/app', 'keep-me');
  const fpDismiss = fingerprintOf('backlog', 'acme/app', 'suppress-me');
  const idKeep = proposalIdOf(fpKeep);
  const idDismiss = proposalIdOf(fpDismiss);

  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium', issue: 5, pr: 8 }, { env, at: '2026-12-16T10:00:00.000Z' });
  // Two local-session scores (job: null) with distinct session lists must NOT collide.
  appendEvent(runId, {
    event: 'score.recorded',
    scorer: 'hygiene',
    label: 'Hygiene',
    score: 4,
    passed: true,
    reason: 'Good session 1',
    repo: 'acme/app',
    issue: 5,
    pr: 8,
    job: null,
    sessions: ['sess-1'],
    judge: { agent: 'claude', model: 'sonnet' },
    tokens: { input: 50, output: 10, cacheWrite: 0 },
  }, { env, at: '2026-12-16T10:01:00.000Z' });
  appendEvent(runId, {
    event: 'score.recorded',
    scorer: 'hygiene',
    label: 'Hygiene',
    score: 3,
    passed: false,
    reason: 'Local session 2 issue',
    repo: 'acme/app',
    issue: 5,
    pr: 8,
    job: null,
    sessions: ['sess-2'],
    judge: { agent: 'claude', model: 'sonnet' },
    tokens: null,
  }, { env, at: '2026-12-16T10:02:00.000Z' });

  // Proposals: exercise created, dismissed, undismissed (reopened), linked (issue+url), filed+undismissed (stays filed), and dismissed suppression.
  const fpReopen = fingerprintOf('backlog', 'acme/app', 'reopen-me');
  const fpLink = fingerprintOf('backlog', 'acme/app', 'link-me');
  const fpFiled = fingerprintOf('backlog', 'acme/app', 'file-me');
  const idReopen = proposalIdOf(fpReopen);
  const idLink = proposalIdOf(fpLink);
  const idFiled = proposalIdOf(fpFiled);

  appendEvent(runId, {
    event: 'proposal.created',
    id: idKeep,
    fingerprint: fpKeep,
    origin: 'backlog',
    repo: 'acme/app',
    key: 'keep-me',
    title: 'Keep proposal',
    why: 'Useful',
    impact: 'High',
    evidence: 'Verified',
    removal: false,
    body: 'Details',
  }, { env, at: '2026-12-16T10:03:00.000Z' });
  appendEvent(runId, {
    event: 'proposal.created',
    id: idDismiss,
    fingerprint: fpDismiss,
    origin: 'backlog',
    repo: 'acme/app',
    key: 'suppress-me',
    title: 'Dismiss proposal',
    why: 'Noisy',
    impact: 'Low',
    evidence: 'Observed',
    removal: false,
    body: 'Details',
  }, { env, at: '2026-12-16T10:03:05.000Z' });
  appendEvent(runId, {
    event: 'proposal.dismissed',
    id: idDismiss,
    fingerprint: fpDismiss,
    reason: 'not needed',
  }, { env, at: '2026-12-16T10:03:10.000Z' });
  appendEvent(runId, {
    event: 'proposal.created',
    id: idReopen,
    fingerprint: fpReopen,
    origin: 'backlog',
    repo: 'acme/app',
    key: 'reopen-me',
    title: 'Reopen proposal',
    why: 'Useful again',
    impact: 'Medium',
    evidence: 'Observed',
    removal: false,
    body: 'Details',
  }, { env, at: '2026-12-16T10:03:15.000Z' });
  appendEvent(runId, { event: 'proposal.dismissed', id: idReopen, fingerprint: fpReopen, reason: 'defer' }, { env, at: '2026-12-16T10:03:16.000Z' });
  appendEvent(runId, { event: 'proposal.undismissed', id: idReopen, fingerprint: fpReopen, reason: 'bring back' }, { env, at: '2026-12-16T10:03:17.000Z' });
  appendEvent(runId, {
    event: 'proposal.created',
    id: idLink,
    fingerprint: fpLink,
    origin: 'backlog',
    repo: 'acme/app',
    key: 'link-me',
    title: 'Link proposal',
    why: 'Track link',
    impact: 'Medium',
    evidence: 'Observed',
    removal: false,
    body: 'Details',
  }, { env, at: '2026-12-16T10:03:20.000Z' });
  appendEvent(runId, {
    event: 'proposal.linked',
    id: idLink,
    fingerprint: fpLink,
    repo: 'acme/app',
    issue: 120,
    url: 'https://github.com/acme/app/issues/120',
  }, { env, at: '2026-12-16T10:03:21.000Z' });
  appendEvent(runId, {
    event: 'proposal.created',
    id: idFiled,
    fingerprint: fpFiled,
    origin: 'backlog',
    repo: 'acme/app',
    key: 'file-me',
    title: 'Filed proposal',
    why: 'Already filed',
    impact: 'High',
    evidence: 'Observed',
    removal: false,
    body: 'Details',
  }, { env, at: '2026-12-16T10:03:25.000Z' });
  appendEvent(runId, {
    event: 'proposal.filed',
    id: idFiled,
    fingerprint: fpFiled,
    repo: 'acme/app',
    issue: 121,
    url: 'https://github.com/acme/app/issues/121',
  }, { env, at: '2026-12-16T10:03:26.000Z' });
  appendEvent(runId, { event: 'proposal.undismissed', id: idFiled, fingerprint: fpFiled }, { env, at: '2026-12-16T10:03:27.000Z' });

  appendEvent(runId, {
    event: 'run.ended',
    outcome: 'merged',
    taskEvent: {
      event: 'ended',
      at: '2026-12-16T10:05:00.000Z',
      repo: 'acme/app',
      issue: 5,
      pr: 8,
      job: 'job-5',
      kind: 'build',
      start: '2026-12-16T10:00:00.000Z',
      exitAt: '2026-12-16T10:05:00.000Z',
      active: 5,
      waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 },
      ownerWaits: [],
      outcome: null,
      sessionProvider: 'plain',
      agent: 'claude',
      model: 'opus',
      effort: 'high',
      tokens: [],
      sessions: ['sess-1'],
      calls: null,
    },
  }, { env, at: '2026-12-16T10:05:00.000Z' });

  // Pre-seed a crash-truncated partial line in proposals.jsonl before folding: foldRunToIndexes must recover it cleanly.
  const proposalsFile = join(state, 'cedarloom', 'watcher', 'proposals.jsonl');
  mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(proposalsFile, '{"event":"proposal.created","id":"deadbeef');

  const first = foldRunToIndexes(runId, { env });
  assert.deepEqual(first, { tasks: 1, scores: 2, proposals: 11 });

  // Second fold is strictly idempotent.
  assert.deepEqual(foldRunToIndexes(runId, { env }), { tasks: 0, scores: 0, proposals: 0 });

  // Simulate crash before folded.json write by removing folded.json: index-level dedup still prevents duplicates.
  rmSync(join(runDir(runId, env), 'folded.json'));
  assert.deepEqual(foldRunToIndexes(runId, { env }), { tasks: 0, scores: 0, proposals: 0 });

  // Delete the run directory completely: folded history and dismissed proposal suppression survive!
  rmSync(runDir(runId, env), { recursive: true, force: true });

  const tasksFile = join(state, 'cedarloom', 'watcher', 'tasks.jsonl');
  const foldedTasks = foldTasks(readTasks(tasksFile));
  assert.equal(foldedTasks.length, 1);
  assert.equal(foldedTasks[0]?.repo, 'acme/app');
  assert.equal(foldedTasks[0]?.jobs[0]?.job, 'job-5');

  const scoresFile = join(state, 'cedarloom', 'scores.jsonl');
  const scoreRows = readFileSync(scoresFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(scoreRows.length, 2);
  assert.equal('seq' in scoreRows[0], false);
  assert.equal('event' in scoreRows[0], false);
  assert.deepEqual(scoreRows.map((r) => r.sessions), [['sess-1'], ['sess-2']]);

  const proposalEvents = readProposalEvents(proposalsFile);
  assert.equal(proposalEvents.length, 11);
  const foldedAll = foldProposalEvents(proposalEvents).proposals;
  const byId = Object.fromEntries(foldedAll.map((p) => [p.id, p]));
  assert.equal(byId[idKeep]?.status, 'open');
  assert.equal(byId[idReopen]?.status, 'open');
  assert.equal(byId[idReopen]?.dismissedAt, undefined);
  assert.equal(byId[idLink]?.status, 'open');
  assert.equal(byId[idLink]?.issue, 120);
  assert.equal(byId[idLink]?.url, 'https://github.com/acme/app/issues/120');
  assert.equal(byId[idFiled]?.status, 'filed');
  assert.equal(byId[idFiled]?.issue, 121);
  assert.equal(byId[idDismiss]?.status, 'dismissed');
  assert.deepEqual(listProposals({ status: 'open', file: proposalsFile }).map((p) => p.id).sort(), [idKeep, idLink, idReopen].sort());
  assert.deepEqual(listProposals({ status: 'filed', file: proposalsFile }).map((p) => p.id), [idFiled]);
  assert.deepEqual(listProposals({ status: 'dismissed', file: proposalsFile }).map((p) => p.id), [idDismiss]);

  // Dismissed fingerprint remains suppressed when new proposals arrive after run cleanup.
  const retry = recordProposals({
    origin: 'backlog',
    repo: 'acme/app',
    file: proposalsFile,
    items: [{
      key: 'suppress-me',
      title: 'Retry dismissed',
      why: 'Test',
      impact: 'Low',
      evidence: 'Test',
      removal: false,
      body: 'Body',
    }],
  });
  assert.equal(retry.added.length, 0);
  assert.equal(retry.skipped.length, 1);
  assert.equal(retry.skipped[0]?.fingerprint, fpDismiss);
});

test('journal: activeClaims and effectiveClaimKeys handle non-task claims and unreadable journals fail closed', (t) => {
  const { env } = makeEnv(t);
  acquireClaim('task-run', { holder: 'owner', taskKeys: ['Acme/App#10'] }, { env, at: '2026-12-16T10:00:00.000Z' });
  acquireClaim('non-task-run', { holder: 'owner', repo: 'acme/app' }, { env, at: '2026-12-16T10:01:00.000Z' });

  const snap = activeClaims({ env });
  assert.equal(snap.unreadable.length, 0);
  assert.deepEqual(Object.keys(snap.claims), ['acme/app#10']);
  const nonTask = snap.runs.find((r) => r.runId === 'non-task-run');
  assert.ok(nonTask);
  assert.deepEqual(effectiveClaimKeys(nonTask), []);

  // Chronological timezone comparison: 10:00Z (10:00 UTC) must beat 11:00+02:00 (09:00 UTC) despite lexicographical order.
  acquireClaim('tz-older', { holder: 'owner', taskKeys: ['acme/app#20'] }, { env, at: '2026-12-16T11:00:00+02:00' });
  acquireClaim('tz-newer', { holder: 'owner', taskKeys: ['acme/app#20'] }, { env, at: '2026-12-16T10:00:00Z' });
  const tzSnap = activeClaims({ env });
  assert.equal(tzSnap.claims['acme/app#20']?.runId, 'tz-newer');

  // Corrupt another run directory -> unreadable is non-empty so callers fail closed while preserving readable claims.
  const badDir = runDir('corrupt-run', env);
  mkdirSync(badDir, { recursive: true });
  writeFileSync(journalPath('corrupt-run', env), '{"seq":1,"event":"bad"}\n');
  const failed = activeClaims({ env });
  assert.equal(failed.unreadable.length, 1);
  assert.equal(failed.unreadable[0]?.runId, 'corrupt-run');
  assert.equal(failed.claims['acme/app#10']?.runId, 'task-run');
});

test('journal: withLock enforces mutual exclusion under cross-process lock contention', async (t) => {
  const { env } = makeEnv(t);
  const runId = 'run-lock-1';
  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env, at: '2026-12-16T10:00:00.000Z' });
  const lockFile = join(runDir(runId, env), 'journal.jsonl.lock');

  // 1. Live child process holds journal.jsonl.lock -> appendEvent with short lockWaitMs must refuse while locked.
  const holder = spawn(process.execPath, [
    '-e',
    `import { withLock } from ${JSON.stringify(LOCK_URL)};
     withLock(${JSON.stringify(lockFile)}, () => {
       process.stdout.write('LOCKED\\n');
       Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800);
     }, 5000);`,
  ], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { try { holder.kill('SIGKILL'); } catch { /* exited */ } });

  const holderDone = new Promise<void>((resolve, reject) => {
    holder.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`holder exit ${code}`))));
  });
  await new Promise<void>((resolve, reject) => {
    let out = '';
    holder.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (out.includes('LOCKED')) resolve();
    });
    holder.on('exit', (code) => reject(new Error(`holder exited early: ${code}`)));
  });

  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'blocked', kind: 'skill' }, { env, lockWaitMs: 50 }));

  await holderDone;

  // 2. Concurrent child processes appending to the same journal produce strictly monotonic 1..N seq with zero lost events.
  const workers = 4;
  const perWorker = 3;
  const procs = Array.from({ length: workers }, (_, w) => new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [
      '-e',
      `import { appendEvent } from ${JSON.stringify(JOURNAL_URL)};
       for (let i = 0; i < ${perWorker}; i++) {
         appendEvent(${JSON.stringify(runId)}, { event: 'step.started', step: 'w${w}-' + i, kind: 'skill' });
       }`,
    ], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (c) => { err += c.toString('utf8'); });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker ${w} failed (${code}): ${err}`))));
  }));
  await Promise.all(procs);

  const final = readJournal(runId, { env });
  assert.equal(final.events.length, 1 + workers * perWorker);
  assert.deepEqual(final.events.map((e) => e.seq), Array.from({ length: 1 + workers * perWorker }, (_, i) => i + 1));

  // Symlinked lock pointing to a valid dead-PID lock record must be refused via O_NOFOLLOW (not followed and reaped).
  const deadTarget = join(runDir(runId, env), 'dead-lock-target');
  writeFileSync(deadTarget, '9999999\n2000-01-01T00:00:00Z\ntoken\n', { mode: 0o600 });
  const symLock = join(runDir(runId, env), 'sym.lock');
  symlinkSync(deadTarget, symLock);
  const symRes = spawnSync(process.execPath, [
    '-e',
    `import { withLock } from ${JSON.stringify(LOCK_URL)}; withLock(${JSON.stringify(symLock)}, () => {}, 50);`,
  ], { env, encoding: 'utf8' });
  assert.notEqual(symRes.status, 0);
});

test('journal: stale generation step: a step.started fenced on the claim generation a poll read is refused once a take moved it', (t) => {
  const { env } = makeEnv(t);
  const fence = (generation: number) => ({ keys: ['o/r#7'], generation, only: (id: string) => id.endsWith('.take'), unreadable: [] });
  const step = (name: string, generation: number) => appendEvent('job', { event: 'step.started', step: name, kind: 'skill' }, { env, fence: fence(generation) });
  appendEvent('job', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium', pr: 7, taskKeys: ['o/r#7'] }, { env });
  // The poll read no take of o/r#7 (generation 0); a take lands before the step starts.
  acquireClaim('other.take', { holder: 'owner', taskKeys: ['o/r#7'], repo: 'o/r' }, { env });
  assert.throws(() => step('follow-up', 0), /stale claim generation 0 of o\/r#7, now 1/);
  assert.deepEqual(reduceRun('job', readJournal('job', { env }).events).steps, []);
  step('follow-up', 1);
  // A release keeps the generation, and a take of another task moves none of this one.
  releaseClaim('other.take', {}, { env });
  acquireClaim('eight.take', { holder: 'owner', taskKeys: ['o/r#8'], repo: 'o/r' }, { env });
  step('review', 1);
  // A take run that turned unreadable since the poll's read refuses the step: it may be this task's.
  mkdirSync(join(runsRoot(env), 'broken.take'));
  writeFileSync(join(runsRoot(env), 'broken.take', 'journal.jsonl'), '{"seq":1,"event":"bad"}\n');
  assert.throws(() => step('fix', 1), /broken\.take/);
});

test('journal: proposal recurrence: a fingerprint dismissed as fixed or wrong opens again with recurrenceOf, one dismissed as wontfix or with no type stays dismissed', (t) => {
  const { root, env } = makeEnv(t);
  const file = join(root, 'proposals.jsonl');
  const item = (key: string) => ({ key, title: `Fix ${key}`, why: 'w', impact: 'i', evidence: 'e', removal: false, body: 'b' });
  const record = (keys: string[], at: string) => recordProposals({ origin: 'kaizen', repo: 'acme/app', items: keys.map(item), now: new Date(at), file });
  const first = record(['fixed', 'wrong', 'wontfix', 'untyped'], '2026-12-16T09:00:00Z').added;
  const idOf = (key: string) => first.find((a) => a.title === `Fix ${key}`)!.id;
  const ids = { fixed: idOf('fixed'), wrong: idOf('wrong'), wontfix: idOf('wontfix'), untyped: idOf('untyped') };
  dismissProposal({ id: ids.fixed, type: 'fixed', file });
  dismissProposal({ id: ids.wrong, type: 'wrong', file });
  dismissProposal({ id: ids.wontfix, type: 'wontfix', file });
  // A dismissal written before the type existed reads as wontfix.
  appendFileSync(file, `${JSON.stringify({ event: 'proposal.dismissed', id: ids.untyped, fingerprint: fingerprintOf('kaizen', 'acme/app', 'untyped'), at: '2026-12-16T09:01:00Z' })}\n`);

  const again = record(['fixed', 'wrong', 'wontfix', 'untyped'], '2026-12-17T09:00:00Z');
  assert.deepEqual(again.added.map((a) => [a.title, a.recurrenceOf]), [['Fix fixed', ids.fixed], ['Fix wrong', ids.wrong]]);
  assert.deepEqual(again.skipped.map((s) => [s.title, s.why]), [['Fix wontfix', 'suppressed (dismissed)'], ['Fix untyped', 'suppressed (dismissed)']]);
  const open = listProposals({ file });
  assert.deepEqual(open.map((p) => [p.title, p.recurrenceOf]), [['Fix fixed', ids.fixed], ['Fix wrong', ids.wrong]]);
  assert.ok(open.every((p) => !Object.values(ids).includes(p.id)), 'a recurrence takes an id of its own');
  // The dismissed proposals stay listed beside their recurrences.
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
  assert.deepEqual(listProposals({ status: 'dismissed', file }).map((p) => ({ id: p.id, type: p.dismissType })).sort(byId), [{ id: ids.fixed, type: 'fixed' }, { id: ids.untyped, type: 'wontfix' }, { id: ids.wontfix, type: 'wontfix' }, { id: ids.wrong, type: 'wrong' }].sort(byId));
  // Proposed a third time while the recurrence is open: no second proposal.
  assert.deepEqual(record(['fixed'], '2026-12-18T09:00:00Z').added, []);

  // The run journal folds the same way.
  const fp = fingerprintOf('kaizen', 'acme/app', 'journal');
  const id = proposalIdOf(fp);
  const created: JournalEventPayload = { event: 'proposal.created', id, fingerprint: fp, origin: 'kaizen', repo: 'acme/app', key: 'journal', title: 't', why: 'w', impact: 'i', evidence: 'e', removal: false, body: 'b' };
  appendEvent('run-recur', { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent('run-recur', created, { env, at: '2026-12-16T10:01:00.000Z' });
  appendEvent('run-recur', { event: 'proposal.dismissed', id, fingerprint: fp }, { env, at: '2026-12-16T10:02:00.000Z' });
  appendEvent('run-recur', { ...created, id: 'aaaaaaaaaaaa', recurrenceOf: id }, { env, at: '2026-12-16T10:03:00.000Z' });
  assert.equal(reduceRun('run-recur', readJournal('run-recur', { env }).events).proposals[fp]?.status, 'dismissed');
  appendEvent('run-recur', { event: 'proposal.undismissed', id, fingerprint: fp }, { env, at: '2026-12-16T10:04:00.000Z' });
  appendEvent('run-recur', { event: 'proposal.dismissed', id, fingerprint: fp, type: 'wrong' }, { env, at: '2026-12-16T10:05:00.000Z' });
  appendEvent('run-recur', { ...created, id: 'bbbbbbbbbbbb', recurrenceOf: id }, { env, at: '2026-12-16T10:06:00.000Z' });
  const recurred = reduceRun('run-recur', readJournal('run-recur', { env }).events).proposals[fp];
  assert.deepEqual([recurred?.id, recurred?.status, recurred?.recurrenceOf], ['bbbbbbbbbbbb', 'open', id]);
});

test('journal: an approval, an answer, a take and a hand back keep the account and computer, an event without them still reads, and a malformed one is refused', (t) => {
  const { env } = makeEnv(t);
  const by = { account: { host: 'github.com', id: '583231', login: 'octocat' }, computer: '3f2a9c1e-0000-4000-8000-000000000001' };
  const start = (runId: string) => {
    appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'high' }, { env });
    appendEvent(runId, { event: 'gate.opened', gateId: 'g', kind: 'owner', headSha: SHA_A }, { env });
    appendEvent(runId, { event: 'question.asked', questionId: 'q', prompt: 'Ship?' }, { env });
  };
  const decide = (runId: string, who: object) => {
    appendEvent(runId, { event: 'gate.resolved', gateId: 'g', decision: 'approved', actor: 'owner', authenticated: true, headSha: SHA_A, ...who }, { env });
    appendEvent(runId, { event: 'question.answered', questionId: 'q', answer: 'A', ...who }, { env });
    acquireClaim(runId, { holder: 'owner', by: who }, { env });
    releaseClaim(runId, { holder: 'owner', reason: 'handback', by: who }, { env });
  };
  const kept = (runId: string) => readJournal(runId, { env }).events.slice(3).map((e) => ['account' in e ? e.account : null, 'computer' in e ? e.computer : null]);
  start('named');
  decide('named', by);
  assert.deepEqual(kept('named'), Array.from({ length: 4 }, () => [by.account, by.computer]));
  start('old');
  decide('old', {});
  assert.deepEqual(kept('old'), Array.from({ length: 4 }, () => [null, null]));
  start('bad');
  assert.throws(() => decide('bad', { account: { host: 'github.com', id: 583231, login: 'octocat' } }), /account must hold/);
  assert.throws(() => decide('bad', { account: { ...by.account, login: 'octo\ncat' } }), /account must hold/);
  assert.throws(() => decide('bad', { computer: 'my-laptop' }), /computer must be/);
});

test('journal: listRuns keeps an ended run until its journal changes, and hands out states no caller can change', (t) => {
  const { env } = makeEnv(t);
  appendEvent('done', { event: 'run.started', repo: 'acme/app', template: 'builtin/implement-review', risk: 'medium' }, { env });
  appendEvent('done', { event: 'run.ended', outcome: 'succeeded' }, { env });
  const [first] = listRuns({ env }).runs;
  assert.equal(first!.status, 'ended');
  assert.equal(listRuns({ env }).runs[0], first);
  assert.throws(() => first!.steps.push(first!.steps[0]!), TypeError);
  assert.throws(() => { first!.claim.active = true; }, TypeError);
  appendFileSync(journalPath('done', env), '{"seq":9}\n');
  const after = listRuns({ env });
  assert.deepEqual([after.runs, after.unreadable.map((u) => u.runId)], [[], ['done']]);
});
