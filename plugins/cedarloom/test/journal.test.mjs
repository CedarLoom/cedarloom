import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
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
import test from 'node:test';
import {
  acquireClaim,
  activeClaims,
  appendEvent,
  artifactsDir,
  effectiveClaimKeys,
  foldRunToIndexes,
  isValidIsoTimestamp,
  journalPath,
  listRuns,
  MAX_ARTIFACT_BYTES,
  readJournal,
  recordArtifact,
  reduceRun,
  releaseClaim,
  runDir,
  runsRoot,
} from '../core/journal.mts';
import { fingerprintOf, listProposals, proposalIdOf, readProposalEvents, recordProposals } from '../watcher/proposals.mts';
import { fold as foldTasks, read as readTasks } from '../watcher/tasks.mts';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);

function makeEnv(t) {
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
  assert.throws(() => appendEvent('../escape', { event: 'run.started', repo: 'o/r', template: 'builtin/default', risk: 'routine' }, { env }));
  assert.throws(() => appendEvent('a/b', { event: 'run.started', repo: 'o/r', template: 'builtin/default', risk: 'routine' }, { env }));

  // Must start with run.started.
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'build', kind: 'agent' }, { env }));

  const e1 = appendEvent(runId, {
    event: 'run.started',
    repo: 'acme/app',
    template: 'builtin/default',
    risk: 'routine',
    issue: 42,
    pr: 99,
    branch: 'feat/42',
    taskKeys: ['Acme/App#42', 'acme/app#99'],
    jobId: 'job-42',
  }, { env, at: '2026-12-16T10:00:00.000Z' });
  assert.equal(e1.seq, 1);

  // Duplicate run.started refused.
  assert.throws(() => appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine' }, { env }));

  // Invalid timestamp or schema rejected.
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'build', kind: 'agent' }, { env, at: '2026-02-30T00:00:00Z' }));
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: '', kind: 'agent' }, { env }));

  const e2 = appendEvent(runId, { event: 'step.started', step: 'build', kind: 'agent', skill: 'workflow' }, { env, at: '2026-12-16T10:01:00.000Z' });
  assert.equal(e2.seq, 2);

  const e3 = appendEvent(runId, { event: 'step.ended', step: 'build', outcome: 'ok', durationMs: 1200 }, { env, at: '2026-12-16T10:02:00.000Z' });
  assert.equal(e3.seq, 3);

  const e4 = appendEvent(runId, { event: 'run.ended', outcome: 'done', reason: 'merged' }, { env, at: '2026-12-16T10:03:00.000Z' });
  assert.equal(e4.seq, 4);

  // Ended run is strictly immutable.
  assert.throws(() => appendEvent(runId, { event: 'step.started', step: 'extra', kind: 'agent' }, { env }));

  // Symlinked run directory is rejected (containment).
  const outside = join(root, 'outside');
  mkdirSync(outside, { recursive: true });
  symlinkSync(outside, join(runsRoot(env), 'linked-run'));
  assert.throws(() => appendEvent('linked-run', { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine' }, { env }));
  assert.throws(() => readJournal('linked-run', { env }));

  // Symlinked journal.jsonl inside real run dir is rejected via O_NOFOLLOW.
  const symDir = runDir('sym-journal', env);
  mkdirSync(symDir, { recursive: true });
  const targetFile = join(outside, 'target.jsonl');
  writeFileSync(targetFile, '');
  symlinkSync(targetFile, journalPath('sym-journal', env));
  assert.throws(() => readJournal('sym-journal', { env }));
  assert.throws(() => appendEvent('sym-journal', { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine' }, { env }));

  // listRuns reports both symlinked run dir and symlinked journal as unreadable.
  const listed = listRuns({ env });
  assert.deepEqual(listed.runs.map((r) => r.runId), [runId]);
  assert.deepEqual(listed.unreadable.map((u) => u.runId).sort(), ['linked-run', 'sym-journal']);
});

test('journal: recovers UTF-8 truncated tails, heals missing newline on valid tail, and fails closed on corrupt interior or tampered tails', (t) => {
  const { env } = makeEnv(t);
  const runId = 'run-tail-1';

  appendEvent(runId, {
    event: 'run.started',
    repo: 'acme/app',
    template: 'builtin/default',
    risk: 'routine',
    branch: 'feat/utf8-日本語-é',
  }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(runId, {
    event: 'step.started',
    step: 'build',
    kind: 'agent',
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

  // Tampered non-newline-terminated trailing line (valid JSON, invalid schema or seq/invariant) MUST fail closed.
  const tamperedRun = 'run-tampered-tail';
  appendEvent(tamperedRun, { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'critical' }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(tamperedRun, { event: 'gate.opened', gateId: 'g1', kind: 'owner', headSha: SHA_A }, { env, at: '2026-12-16T10:01:00.000Z' });
  appendFileSync(
    journalPath(tamperedRun, env),
    JSON.stringify({ seq: 3, at: '2026-12-16T10:02:00.000Z', event: 'gate.resolved', gateId: 'g1', decision: 'approved', actor: 'bob', authenticated: false, headSha: SHA_A }),
  );
  assert.throws(() => readJournal(tamperedRun, { env }));

  // Corrupt newline-terminated line (interior or final) MUST fail closed.
  const corruptRun = 'run-corrupt-interior';
  appendEvent(corruptRun, { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine' }, { env, at: '2026-12-16T10:00:00.000Z' });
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

  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine', issue: 7, pr: 11, branch: 'feat/7', taskKeys: ['acme/app#7'] }, { env, at: '2026-12-16T10:00:00.000Z' });
  appendEvent(runId, { event: 'step.started', step: 'review', kind: 'agent', agent: 'claude', model: 'opus', effort: 'high' }, { env, at: '2026-12-16T10:01:00.000Z' });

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

  // Escalation routine -> critical works; downgrade critical -> elevated is refused.
  appendEvent(runId, { event: 'run.escalated', fromRisk: 'routine', toRisk: 'critical', reason: 'touched sensitive path', changedPaths: ['auth.mts'] }, { env, at: '2026-12-16T10:02:30.000Z' });
  assert.throws(() => appendEvent(runId, { event: 'run.escalated', fromRisk: 'critical', toRisk: 'elevated', reason: 'downgrade' }, { env }));

  // Gate opened bound to SHA_A: wrong headSha or authenticated !== true is refused.
  appendEvent(runId, { event: 'gate.opened', gateId: 'merge-gate', kind: 'owner-merge', headSha: SHA_A, summary: 'Ready for merge' }, { env, at: '2026-12-16T10:03:00.000Z' });
  assert.throws(() => appendEvent(runId, { event: 'gate.resolved', gateId: 'merge-gate', decision: 'approved', actor: 'owner', authenticated: true, headSha: SHA_C }, { env }));
  assert.throws(() => appendEvent(runId, { event: 'gate.resolved', gateId: 'merge-gate', decision: 'approved', actor: 'owner', authenticated: false, headSha: SHA_A }, { env }));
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
  const frozen = events.map((e) => Object.freeze({ ...e }));
  const s1 = reduceRun(runId, frozen);
  const s2 = reduceRun(runId, frozen);
  assert.deepEqual(s1, s2);
  assert.equal(s1.status, 'ended');
  assert.equal(s1.risk, 'critical');
  assert.equal(s1.escalations.length, 1);
  assert.equal(s1.steps.length, 1);
  assert.equal(s1.steps[0].status, 'ok');
  assert.equal(s1.artifacts.length, 1);
  assert.equal(s1.verdicts.length, 1);
  assert.equal(s1.verdicts[0].treeSha, SHA_A);
  assert.equal(s1.gates['merge-gate'].status, 'resolved');
  assert.equal(s1.gates['merge-gate'].authenticated, true);
  assert.equal(s1.questions['q-1'].status, 'answered');
  assert.equal(s1.claim.active, false);
  assert.equal(s1.claim.generation, 2);
  assert.equal(s1.proposals[fp].status, 'filed');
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

  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine' }, { env });

  // Symlink source rejected via O_NOFOLLOW.
  const symSrc = join(root, 'link.txt');
  symlinkSync(regular, symSrc);
  assert.throws(() => recordArtifact(runId, { sourcePath: symSrc, name: 'link.txt', kind: 'log' }, { env }));

  // Directory source rejected (not a regular file).
  const dirSrc = join(root, 'a-dir');
  mkdirSync(dirSrc);
  assert.throws(() => recordArtifact(runId, { sourcePath: dirSrc, name: 'dir.txt', kind: 'log' }, { env }));

  // File over 5 MiB rejected.
  const bigSrc = join(root, 'big.bin');
  writeFileSync(bigSrc, Buffer.alloc(MAX_ARTIFACT_BYTES + 1, 0x41));
  assert.throws(() => recordArtifact(runId, { sourcePath: bigSrc, name: 'big.bin', kind: 'blob' }, { env }));

  // Valid regular file copied atomically as 0o400.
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

  // Tampered existing artifact at destination fails closed on EEXIST digest check.
  chmodSync(res1.artifactPath, 0o600);
  writeFileSync(res1.artifactPath, 'tampered!\n');
  assert.throws(() => recordArtifact(runId, { sourcePath: regular, name: 'note.txt', kind: 'log', id: 'a3' }, { env }));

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

  appendEvent(runId, { event: 'run.started', repo: 'acme/app', template: 'builtin/default', risk: 'routine', issue: 5, pr: 8 }, { env, at: '2026-12-16T10:00:00.000Z' });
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

  // Proposals: one stays open, one is dismissed.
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

  const first = foldRunToIndexes(runId, { env });
  assert.deepEqual(first, { tasks: 1, scores: 2, proposals: 3 });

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
  assert.equal(foldedTasks[0].repo, 'acme/app');
  assert.equal(foldedTasks[0].jobs[0].job, 'job-5');

  const scoresFile = join(state, 'cedarloom', 'scores.jsonl');
  const scoreRows = readFileSync(scoresFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(scoreRows.length, 2);
  assert.equal('seq' in scoreRows[0], false);
  assert.equal('event' in scoreRows[0], false);
  assert.deepEqual(scoreRows.map((r) => r.sessions), [['sess-1'], ['sess-2']]);

  const proposalsFile = join(state, 'cedarloom', 'watcher', 'proposals.jsonl');
  assert.equal(readProposalEvents(proposalsFile).length, 3);
  assert.deepEqual(listProposals({ status: 'open', file: proposalsFile }).map((p) => p.id), [idKeep]);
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
  assert.equal(retry.skipped[0].fingerprint, fpDismiss);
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

  // Corrupt another run directory -> unreadable is non-empty so callers fail closed.
  const badDir = runDir('corrupt-run', env);
  mkdirSync(badDir, { recursive: true });
  writeFileSync(journalPath('corrupt-run', env), '{"seq":1,"event":"bad"}\n');
  const failed = activeClaims({ env });
  assert.equal(failed.unreadable.length, 1);
  assert.equal(failed.unreadable[0].runId, 'corrupt-run');
});
