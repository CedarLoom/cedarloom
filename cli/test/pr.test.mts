import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeHost, hostAnswer, parses, setup } from './fixtures.mts';
import { taskState } from './task-fixtures.mts';

test('pr: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['pr'], { name: 'pr', ref: null, local: false, json: false }],
    [['pr', '--json', '--local'], { name: 'pr', ref: null, local: true, json: true }],
    [['pr', 'o/r#9', '--json'], { name: 'pr', ref: { repo: 'o/r', n: 9 }, local: false, json: true }],
  ], [['pr', 'o/r'], ['pr', ''], ['pr', '--yaml'], ['pr', 'o/r#9', 'o/r#4'], ['pr', 'o/r#9', '--local']]);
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
    head: 'abc9', checks: 'success',
    runs: [{ name: 'ci', workflow: 'w', state: 'completed', conclusion: 'SUCCESS', url: 'https://github.com/o/r/actions/runs/9/job/1', startedAt: '2026-01-01T00:00:00Z', completedAt: '' }],
    botRuns: [], review: null, watcher: null, followUps: 2, changedPaths: 1,
    task: { issue: 5, tracker: null, title: null, outcome: null, risk: null, score: null, cost_usd: 4 },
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

test('cli: pr, overview and todo --local print the rows of a poll 20 minutes ago, say where it read only the newest, and ask the host for nothing', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const list = { sensitivePaths: [], ownerPaths: {}, reviewBots: [] };
  const pull = (number: number, mergeStateStatus: string, login: string, labels: string[]) => ({
    number, url: `https://github.com/o/r/pull/${number}`, title: `p${number}`, author: { login }, headRefName: `b${number}`, headRefOid: 'abc', baseRefName: 'main',
    isDraft: false, isCrossRepository: false, labels: labels.map((name) => ({ name })), mergeStateStatus, reviewDecision: '', createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:05:00Z',
    checks: [{ name: 'ci', workflow: 'w', state: 'completed', conclusion: 'SUCCESS', runId: number, startedAt: '2026-12-14T00:00:00Z', completedAt: '', url: '' }],
  });
  const polled = new Date(Date.now() - 20 * 60_000).toISOString();
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    own: { 'repository login []': { at: polled, value: 'me' } },
    repos: { 'o/r': { polled, merge: false, cut: true, ...list } },
    pulls: { 'o/r#1': pull(1, 'BLOCKED', 'me', ['cl:needs-human']), 'o/r#2': pull(2, 'CLEAN', 'me', []), 'o/r#3': pull(3, 'DIRTY', 'someone', ['cl:needs-human']) },
  }));
  // The head repository of #1's run is not known here, which todo asks the host for.
  writeFileSync(join(state, 'run-heads.json'), JSON.stringify({ 2: { repo: 'o/r', at: new Date().toISOString() } }));
  const host = fakeHost(home, hostAnswer, {});
  const local = (command: string) => JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })(command, '--json', '--local').stdout);
  const rows = ({ pullRequests }: { pullRequests: { number: number; title: string; needsOwner: string | null; followUps: number | null }[] }) => pullRequests.map((p) => [p.number, p.title, p.needsOwner, p.followUps]);
  const mine = [[1, 'p1', 'needs-human, reason not logged', null], [2, 'p2', null, null]];
  assert.deepEqual(rows(local('pr')), mine);
  assert.deepEqual(rows(local('overview')), mine);
  // The labelled ones, whoever opened them.
  assert.deepEqual(local('pr').needsHuman, [
    { repo: 'o/r', number: 1, title: 'p1', url: 'https://github.com/o/r/pull/1' },
    { repo: 'o/r', number: 3, title: 'p3', url: 'https://github.com/o/r/pull/3' },
  ]);
  assert.deepEqual(local('todo').steps.filter((s: { target: string }) => s.target).map((s: { kind: string; target: string; reason: string }) => [s.kind, s.target, s.reason]), [
    ['merge', 'o/r#2', 'green and clean, merge is off: https://github.com/o/r/pull/2'],
    ['needs-human', 'o/r#3', 'labelled cl:needs-human: a merge conflict'],
    ['needs-human', 'o/r#1', 'labelled cl:needs-human: blocked'],
  ]);
  for (const command of ['pr', 'overview', 'todo']) assert.match(cli.env({ PATH: '/usr/bin:/bin' })(command, '--local').stderr, /^warning: o\/r: only the newest 3 open pull requests are read$/m);
  assert.deepEqual(host.calls(), []);
});
