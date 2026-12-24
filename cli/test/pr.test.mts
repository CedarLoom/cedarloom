import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parses } from './fixtures.mts';
import { taskState } from './task-fixtures.mts';

test('pr: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['pr'], { name: 'pr', ref: null, json: false }],
    [['pr', '--json'], { name: 'pr', ref: null, json: true }],
    [['pr', 'o/r#9', '--json'], { name: 'pr', ref: { repo: 'o/r', n: 9 }, json: true }],
  ], [['pr', 'o/r'], ['pr', ''], ['pr', '--yaml'], ['pr', 'o/r#9', 'o/r#4']]);
});

test('cli: pr lists the open pull requests with those that need the owner first, each with its workers', () => {
  const { cli } = taskState();
  const out = cli('pr', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).pullRequests.map((p: { number: number; checks: string; needsOwner: string | null; followUps: number; workers: { job: string }[] }) => [p.number, p.checks, p.needsOwner, p.followUps, p.workers.map((w) => w.job)]), [
    [9, 'success', 'cl:needs-human: a conflict', 2, ['f3']],
    [4, 'success', null, 0, []],
  ]);
});

test('cli: pr <ref> --json joins the pull request with its task, the running worker and the timeline', () => {
  const { cli } = taskState();
  const out = cli('pr', 'o/r#9', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { jobs, workers, ...doc } = JSON.parse(out.stdout);
  const at = (time: string) => `2026-12-01T${time}:00.000Z`;
  assert.deepEqual(doc, {
    repo: 'o/r', number: 9, title: 'Nine', url: 'https://github.com/o/r/pull/9', author: 'me', createdAt: '2026-01-01T00:00:00Z',
    status: 'open', needsOwner: 'cl:needs-human: a conflict', capped: false, cap: null, mergeState: 'dirty', unmet: 'a merge conflict',
    head: 'abc', checks: 'success',
    runs: [{ name: 'ci', workflow: 'w', state: 'completed', conclusion: 'SUCCESS', url: 'https://github.com/o/r/actions/runs/9/job/1', startedAt: '2026-01-01T00:00:00Z', completedAt: '' }],
    botRuns: [], review: null, watcher: null, followUps: 2,
    task: { issue: 5, tracker: null, title: null, outcome: null, score: null, cost_usd: 4 },
    ci: [], reviews: [], botThreads: [],
    timeline: [
      { at: '2026-01-01T00:00:00Z', end: null, event: 'opened', detail: null },
      { at: at('10:00'), end: at('10:30'), event: 'follow-up', detail: 'done' },
      { at: at('11:00'), end: at('11:30'), event: 'follow-up', detail: 'done' },
      { at: at('12:00'), end: null, event: 'follow-up', detail: 'running' },
    ],
  });
  assert.deepEqual([jobs.map((j: { job: string }) => j.job), workers.map((w: { job: string }) => w.job)], [['b1', 'f1', 'f2'], ['f3']]);
});
