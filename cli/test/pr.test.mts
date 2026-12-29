import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeApp, fakeHost, hostAnswer, openPr, setup, teamConfig } from './fixtures.mts';
import { taskState } from './task-fixtures.mts';

test('cli: pr lists the open pull requests with those that need the owner first, each with its workers', () => {
  const { cli } = taskState();
  const out = cli('pr', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).pullRequests.map((p: { number: number; checks: string; needsOwner: string | null; followUps: number; workers: { job: string }[] }) => [p.number, p.checks, p.needsOwner, p.followUps, p.workers.map((w) => w.job)]), [
    [9, 'success', 'cl:needs-human: a conflict', 2, ['f3']],
    [4, 'success', null, 0, []],
  ]);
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
    ['merge', 'o/r#2', 'green and clean, nothing merges by itself there: https://github.com/o/r/pull/2'],
    ['needs-human', 'o/r#3', 'labelled cl:needs-human: a merge conflict'],
    ['needs-human', 'o/r#1', 'labelled cl:needs-human: blocked'],
  ]);
  for (const command of ['pr', 'overview', 'todo']) assert.match(cli.env({ PATH: '/usr/bin:/bin' })(command, '--local').stderr, /^warning: o\/r: only the newest 3 open pull requests are read$/m);
  assert.deepEqual(host.calls(), []);
});

test('cli: pr and overview list the pull requests of the login and its GitHub App, and those of a teammate that need a person only with whoseWork all', () => {
  const by = (n: number, login: string) => openPr('o/r', n, 'BLOCKED', { author: { login } });
  for (const [whoseWork, needsHuman] of [['all', [1, 2, 3]], ['mine', [1, 3]], ['mine-and-shared', [1, 3]]] as const) {
    const { home, cli } = setup(teamConfig(whoseWork));
    fakeHost(home, hostAnswer, { open: { 'o/r': [by(1, 'me'), by(2, 'kim'), by(3, 'app/loom')] }, heads: { 1: 'o/r', 2: 'o/r', 3: 'o/r' } });
    fakeApp(home, 'loom[bot]');
    const read = (command: string) => JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })(command, '--json').stdout);
    const numbers = (list: { number: number }[]) => list.map((p) => p.number).sort((a, b) => a - b);
    const pr = read('pr');
    assert.deepEqual([numbers(pr.pullRequests), numbers(pr.needsHuman)], [[1, 3], needsHuman], whoseWork);
    assert.deepEqual(numbers(read('overview').pullRequests), [1, 3], whoseWork);
  }
});
