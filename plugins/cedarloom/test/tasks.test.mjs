import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { closing, fold } from '../watcher/tasks.mts';

const SCRIPT = fileURLToPath(new URL('../watcher/tasks.mts', import.meta.url));
const t = (hhmm) => `2026-12-01T${hhmm}:00.000Z`;

test('tasks: one record per task from its queue to its merge, a pull request\'s events joined to its issue\'s, --since leaving out older ends', () => {
  const tokens = [{ host: 'claude', model: 'claude-opus-5-5', account: 'ba36a4edd92d', input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 }];
  const run = (sha, created, updated, conclusion, status = 'completed') => ({ head_sha: sha, created_at: `2026-12-01T${created}:00Z`, updated_at: `2026-12-01T${updated}:00Z`, status, conclusion });
  const text = (kind, at, body, state) => ({ kind, author: 'someone', association: 'OWNER', body, at: `2026-12-01T${at}:00Z`, ...(state ? { state } : {}) });
  const label = (event, name, at) => ({ event, label: name, at: `2026-12-01T${at}:00Z` });
  const closed = closing({
    repo: 'o/r', issue: null, pr: 9, state: 'merged', opened: '2026-12-01T10:50:00Z', at: '2026-12-01T14:00:00Z',
    // Head a: one run red, so its round is red; head b green; head c still runs, so it is no round.
    runs: [run('a', '10:45', '10:55', 'success'), run('a', '10:50', '11:05', 'failure'), run('b', '13:00', '13:10', 'success'), run('c', '13:30', '13:40', null, 'in_progress')],
    texts: [
      text('comment', '12:00', 'Review at a.\n\n1. **Blocking: x** y\n2. **Important: z** w\n3. **Minor: m** n'),
      text('review', '13:20', '', 'APPROVED'),
      text('review', '13:21', '', 'COMMENTED'),
      text('comment', '11:30', 'CedarLoom follow-up question:\n\n> why?'),
      // A pending review, which has no submit time, is no round.
      { kind: 'review', author: 'me', association: 'OWNER', body: '1. **Blocking: q** r', at: null, state: 'PENDING' },
    ],
    labels: [label('labeled', 'cl:session', '10:00'), label('labeled', 'needs-owner', '11:30'), label('unlabeled', 'needs-owner', '12:20'), label('labeled', 'needs-owner', '13:50')],
  });
  const events = [
    { event: 'queued', at: t('09:00'), repo: 'o/r', issue: 5, pr: null },
    { event: 'claimed', at: t('10:00'), repo: 'o/r', issue: 5, pr: null },
    { event: 'ended', at: t('11:00'), repo: 'o/r', issue: 5, pr: 9, job: 'b1', kind: 'build', start: t('10:00'), outcome: null, runtime: 'plain', host: null, tokens },
    { event: 'ended', at: t('13:00'), repo: 'o/r', issue: null, pr: 9, job: 'f1', kind: 'follow-up', start: t('12:30'), outcome: null, runtime: 'plain', host: 'codex', tokens: null },
    closed,
    // Issue 6's pull request closed unmerged, then a new claim's worker failed: that attempt decides.
    { ...closing({ repo: 'o/r', issue: 6, pr: 12, state: 'closed', opened: '2026-12-01T08:00:00Z', at: '2026-12-01T09:00:00Z', runs: [], texts: [], labels: [] }) },
    { event: 'claimed', at: t('10:00'), repo: 'o/r', issue: 6, pr: null },
    { event: 'ended', at: t('12:00'), repo: 'o/r', issue: 6, pr: null, job: 'b2', kind: 'build', start: t('10:00'), outcome: 'failed', runtime: 'plain', host: 'claude', tokens: null },
    // Issue 7's worker failed, then the owner's retry claimed it again: the task is open again.
    { event: 'ended', at: t('11:00'), repo: 'o/r', issue: 7, pr: null, job: 'b3', kind: 'build', start: t('09:30'), outcome: 'failed', runtime: 'plain', host: 'claude', tokens: null },
    { event: 'claimed', at: t('13:00'), repo: 'o/r', issue: 7, pr: null },
    // A fix worker without an issue or pull request is a task of its own, which ended before --since.
    { event: 'ended', at: '2026-11-01T10:00:00.000Z', repo: 'o/r', issue: null, pr: null, job: 'x1', kind: 'fix', start: '2026-11-01T09:00:00.000Z', outcome: 'failed', runtime: 'plain', host: 'claude', tokens: null },
  ];
  const state = mkdtempSync(join(tmpdir(), 'tasks-'));
  mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(state, 'cedarloom', 'watcher', 'tasks.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n{"cut off`);
  const r = spawnSync(process.execPath, [SCRIPT, '--json', '--since', '2026-11-15'], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [six, five, seven, ...rest] = JSON.parse(r.stdout);
  assert.deepEqual([six.issue, six.pr, six.outcome, six.end], [6, 12, 'failed', t('12:00')]);
  assert.deepEqual([seven.issue, seven.outcome, seven.end, seven.score], [7, null, null, null]);
  assert.deepEqual(rest, []);
  assert.deepEqual(five, {
    repo: 'o/r', issue: 5, pr: 9, outcome: 'merged', start: t('09:00'), end: t('14:00'),
    phases: {
      queued: { start: t('09:00'), end: t('10:00') },
      claimed: { start: t('10:00'), end: t('10:45') },
      build: { start: t('10:00'), end: t('11:00') },
      push: { start: t('10:45'), end: t('10:50') },
      ci: [{ start: t('10:45'), end: t('11:05'), result: 'red' }, { start: t('13:00'), end: t('13:10'), result: 'green' }],
      review: [{ start: t('10:45'), end: t('12:00'), findings: { blocking: 1, important: 1, minor: 1 } }, { start: t('13:00'), end: t('13:20'), findings: { blocking: 0, important: 0, minor: 0 } }],
      fix: [{ start: t('12:30'), end: t('13:00'), kind: 'follow-up' }],
      owner: [{ start: t('11:30'), end: t('12:20') }, { start: t('13:50'), end: t('14:00') }],
      merge: { start: t('13:10'), end: t('14:00') },
    },
    counts: { ciRed: 1, ciGreen: 1, findings: { blocking: 1, important: 1, minor: 1 }, followUps: 1, conflicts: 0, questions: 1 },
    jobs: [
      { kind: 'build', start: t('10:00'), end: t('11:00'), outcome: null, runtime: 'plain', host: null, tokens },
      { kind: 'follow-up', start: t('12:30'), end: t('13:00'), outcome: null, runtime: 'plain', host: 'codex', tokens: null },
    ],
    // Merged 40, first CI red 0 of 15, one round 10 of 15, three owner touches 0 of 10, 5 hours to merge 8.33 of 10; the follow-up's
    // tokens unknown, so tokens are left out: 58.33 of 90.
    score: 65,
    // Of 300 minutes: queued 60, build 45 (beside the claim), CI 30, review 35, owner 60, fix 30, merge 30, and 10 in no phase.
    shares: { time: { queued: 0.2, build: 0.15, ci: 0.1, review: 0.117, owner: 0.2, wait: 0.033, fix: 0.1, merge: 0.1 }, tokens: null },
  });
});

test('tasks: a fix job that stopped at its usage limit before its pull request and the run that continued it are one task', () => {
  const end = (job, at, pr, outcome, first) => ({ event: 'ended', at: t(at), repo: 'o/r', issue: null, pr, job, kind: 'fix', start: t('09:00'), outcome, runtime: 'plain', host: 'claude', tokens: null, ...(first ? { first } : {}) });
  const closed = closing({ repo: 'o/r', issue: null, pr: 15, state: 'merged', opened: '2026-12-01T11:00:00Z', at: '2026-12-01T12:00:00Z', runs: [], texts: [], labels: [] });
  const tasks = fold([end('a', '10:00', null, 'limit'), end('b', '11:30', 15, null, 'a'), closed]);
  assert.deepEqual(tasks.map((k) => [k.pr, k.outcome, k.jobs.map((j) => j.outcome)]), [[15, 'merged', ['limit', null]]]);
});

test('tasks: the ended event of a coordinator or scheduled run joins no task', () => {
  const end = (job, kind, issue) => ({ event: 'ended', at: t('10:00'), repo: 'o/r', issue, pr: null, job, kind, start: t('09:00'), outcome: null, runtime: 'plain', host: 'claude', model: 'opus', effort: 'high', tokens: null, sessions: null });
  const tasks = fold([{ event: 'claimed', at: t('09:00'), repo: 'o/r', issue: 3, pr: null }, end('c1', 'coordinator', 3), end('r1', 'schedule', null)]);
  assert.deepEqual(tasks.map((k) => [k.issue, k.jobs.length]), [[3, 0]]);
});
