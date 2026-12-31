import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { health, type Health } from '../src/health.mts';
import { stateFolder } from '@cedarloom/shared/state';
import { healthIssues } from '@cedarloom/watcher/health-issues';
import { startTime } from '@cedarloom/shared/lock';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const REPO = 'acme/widget';
type Check = Health['checks'][number];

function state() {
  const root = mkdtempSync(join(tmpdir(), 'health-'));
  const folder = join(root, 'watcher');
  mkdirSync(folder);
  const write = (name: string, doc: unknown) => writeFileSync(join(folder, name), typeof doc === 'string' ? doc : JSON.stringify(doc));
  write('watcher.json', { pid: process.pid, started: startTime(process.pid), polled: ago(0.5 / 60 * 60 / 30) });
  write('poll.json', { at: ago(0), ms: 700_000, red: { [REPO]: { oid: 'a'.repeat(40), since: ago(5) } } });
  // acme/gone is no longer watched; its issue 7 of the watched repository is closed.
  write('ready.json', { [REPO]: { read: ago(0), issues: [{ number: 4 }] }, 'acme/gone': { read: ago(0), issues: [{ number: 1 }] } });
  write('pulls.json', { repos: { [REPO]: { polled: ago(0) } }, pulls: { [`${REPO}#7`]: { headRefName: 'release-please--branches--main', checks: [{ conclusion: 'FAILURE' }], mergeStateStatus: 'CLEAN', createdAt: ago(60) } } });
  const ended = (issue: number, job: string, outcome: string | null, reason?: { class: string; text: string }) => ({ event: 'ended', at: ago(30), repo: REPO, issue, pr: null, job, kind: 'build', start: ago(31), exitAt: ago(30), active: 30, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: 'high', tokens: [{ agent: 'claude', model: 'm', account: null, subagent: false, reviewer: false, input_tokens: issue === 3 ? 90_000 : 1000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }], sessions: [], calls: { failed: 0, repeated: 0 }, version: '0.0.0', ...(reason ? { reason } : {}) });
  const merged = (issue: number, pr: number) => ({ event: 'closed', at: ago(24), repo: REPO, issue, pr, state: 'merged', pushed: ago(26), opened: ago(26), ci: [], reviews: [], questions: 0, owner: [], mergeCommit: 'b'.repeat(40) });
  const lines = [
    { event: 'claimed', at: ago(31), repo: REPO, issue: 1, pr: null }, ended(1, 'j1', null), merged(1, 11),
    { event: 'claimed', at: ago(31), repo: REPO, issue: 2, pr: null }, ended(2, 'j2', null), merged(2, 12),
    { event: 'claimed', at: ago(31), repo: REPO, issue: 3, pr: null }, ended(3, 'j3', null), merged(3, 13),
    { event: 'queued', at: ago(30), repo: REPO, issue: 4, pr: null },
    { event: 'queued', at: ago(8), repo: REPO, issue: 5, pr: null }, { event: 'claimed', at: ago(7), repo: REPO, issue: 5, pr: null }, ended(5, 'j5', 'failed', { class: 'no result', text: 'x' }),
    { event: 'queued', at: ago(300), repo: 'acme/gone', issue: 1, pr: null },
    { event: 'queued', at: ago(200), repo: REPO, issue: 7, pr: null },
    { event: 'claimed', at: ago(31), repo: REPO, issue: 6, pr: null }, ...['a', 'b', 'c'].map((n) => ended(6, `j6${n}`, 'stopped', { class: 'stopped', text: 'its pull request merged while it ran' })),
  ];
  write('queue-faults.json', JSON.stringify({ [REPO.toLowerCase()]: [{ since: ago(3), pulls: { 4: {} } }, { since: ago(9), pulls: { 5: {} }, settled: ago(1) }] }));
  write('tasks.jsonl', lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  write('watcher.log', Array.from({ length: 6 }, (_, i) => `${ago(2)} error poll failed: boom ${i}`).join('\n') + '\n');
  return folder;
}

test('health checks: each area reads fixture state', () => {
  const folder = state();
  const out = health({ folder, now: NOW, machine: () => ({ available: 100 * 2 ** 20, free: 0, compressor: null, total: 2 ** 34, pressure: null, swapped: 0, cpu: 0.9, load: 1, cores: 4, diskFree: 2 ** 40 }), containers: () => ['a', 'b'], orphans: () => 0, goneStyles: () => [] });
  const by = Object.fromEntries(out.checks.map((c) => [c.id, c]));
  assert.equal(out.at, new Date(NOW).toISOString());
  assert.deepEqual([by['watcher-alive']!.status, by['watcher-poll-duration']!.status, by['watcher-poll-duration']!.value], ['ok', 'fail', 700]);
  assert.deepEqual([by['merges-per-day']!.value, by['failed-runs']!.value, by['failed-runs']!.status], [0.43, 1, 'ok']);
  assert.equal(by['ready-to-merge-hours']!.value, 7);
  assert.deepEqual([by['oldest-ready-wait']!.value, by['oldest-ready-wait']!.status], [`${REPO}#4: 30`, 'fail']);
  assert.deepEqual([by[`branch-red:${REPO}`]!.status, by[`branch-red:${REPO}`]!.value], ['fail', 5]);
  assert.deepEqual([by[`queue-broken:${REPO}`]!.status, by[`queue-broken:${REPO}`]!.value], ['fail', 3]);
  assert.deepEqual([by[`release-pr:${REPO}`]!.status, by[`release-pr:${REPO}`]!.value], ['fail', 60]);
  // Between the hold and hard lines the processor is in use, no finding; above the hard one it takes a lasting reading.
  assert.deepEqual([by['cpu-busy']!.value, by['cpu-busy']!.status], [90, 'ok']);
  const busy = (cpu: number) => ({ available: 2 ** 33, free: 2 ** 33, compressor: null, total: 2 ** 34, pressure: null, swapped: 0, cpu, load: 1, cores: 4, diskFree: 2 ** 40 });
  const status = (before: number) => {
    writeFileSync(join(folder, 'watcher.json'), JSON.stringify({ polled: ago(0.1), machine: busy(before) }));
    return health({ folder, now: NOW, machine: () => busy(0.99), containers: () => [], orphans: () => 0, goneStyles: () => [] }).checks.find((c) => c.id === 'cpu-busy')!.status;
  };
  assert.deepEqual([status(0.5), status(0.99)], ['ok', 'fail']);
  assert.deepEqual([by['free-memory']!.status, by['leftover-containers']!.value, by['orphan-processes']!.status], ['warn', 2, 'ok']);
  assert.deepEqual([by['log-errors']!.value, by['log-errors']!.status], ['poll failed: boom N: 6', 'warn']);
  assert.deepEqual([by['repeated-job-failures']!.value, by['tokens-per-task']!.value, by['tokens-per-task']!.status], ['no result: 1', `${REPO}#3: 90`, 'warn']);
});

test('health jobs: a run that a merge, a close, a new head or a person ended did not fail; one without a result, at a cap or stalled did', () => {
  const texts = ['its pull request merged while it ran', 'its pull request closed while it ran', 'its head moved to 8b6ced8b1bd6bf48da1c5321a9b5c6f2b9389a77', 'a session works on its branch', 'cancelled by cedarloom cancel', 'stopped by cedarloom stop'];
  const folder = state();
  const ended = (job: string, outcome: string, reason: { class: string; text: string }) => ({ event: 'ended', at: ago(1), repo: REPO, issue: 9, pr: null, job, kind: 'build', start: ago(2), end: ago(1), outcome, reason });
  const jobs = [...texts.map((text, i) => ended(`s${i}`, 'stopped', { class: 'stopped', text })), ended('n', 'failed', { class: 'no result', text: 'x' }), ended('c', 'capped', { class: 'cap', text: 'x' }), ended('t', 'stalled', { class: 'stalled', text: 'x' })];
  writeFileSync(join(folder, 'tasks.jsonl'), [{ event: 'claimed', at: ago(3), repo: REPO, issue: 9, pr: null }, ...jobs].map((l) => JSON.stringify(l)).join('\n') + '\n');
  const by = Object.fromEntries(health({ folder, now: NOW, machine: () => null, containers: () => null, orphans: () => null, goneStyles: () => [] }).checks.map((c) => [c.id, c.value]));
  assert.match(String(by['failed-runs']), /: 3$/);
  assert.match(String(by['repeated-job-failures']), /: 1$/);
});

test('health repeated failures: ends of class other add up only where their raw reason is the same', () => {
  const folder = state();
  const ended = (job: string, text: string) => ({ event: 'ended', at: ago(1), repo: REPO, issue: 9, pr: 19, job, kind: 'build', start: ago(2), end: ago(1), outcome: 'failed', reason: { class: 'other', text } });
  const check = (texts: string[]) => {
    writeFileSync(join(folder, 'tasks.jsonl'), [{ event: 'claimed', at: ago(3), repo: REPO, issue: 9, pr: null }, ...texts.map((text, i) => ended(`o${i}`, text))].map((l) => JSON.stringify(l)).join('\n') + '\n');
    const c = health({ folder, now: NOW, machine: () => null, containers: () => null, orphans: () => null, goneStyles: () => [] }).checks.find((x) => x.id === 'repeated-job-failures')!;
    return [c.status, c.value];
  };
  assert.deepEqual(check(['a', 'b', 'c', 'd', 'e', 'f', 'g']), ['ok', 'other: a: 1']);
  assert.deepEqual(check(['a', 'b', 'b', 'b', 'b']), ['warn', 'other: b: 4']);
});

test('state folder: an absolute CEDARLOOM_STATE_DIR first, else XDG_STATE_HOME, else ~/.local/state; a relative one is ignored', () => {
  assert.equal(stateFolder({ CEDARLOOM_STATE_DIR: '/state', XDG_STATE_HOME: '/xdg', HOME: '/home/u' }), '/state');
  assert.equal(stateFolder({ CEDARLOOM_STATE_DIR: 'state', HOME: '/home/u' }), '/home/u/.local/state/cedarloom');
  assert.equal(stateFolder({ CEDARLOOM_STATE_DIR: '', XDG_STATE_HOME: '/xdg', HOME: '/home/u' }), '/xdg/cedarloom');
  assert.equal(stateFolder({ XDG_STATE_HOME: 'relative', HOME: '/home/u' }), '/home/u/.local/state/cedarloom');
});

const check = (id: string, status: Check['status'], fix: string | null, value = 2): Check => ({ id, area: 'resources', status, value, threshold: '0', command: 'cedarloom resources', since: '2026-12-20T10:00:00.000Z', fix });
const opened = (number: number, filed: { title: string; body: string }, closedAt: string | null = null) => ({ number, title: filed.title, body: filed.body, closedAt });

test('health issue once: a fixable check files one issue and a second detection files none, a changed status edits it', () => {
  const checks = [check('leftover-containers', 'warn', 'Stop the containers.'), check('cpu-busy', 'warn', null), check('free-memory', 'ok', 'Free some.')];
  const first = healthIssues({ checks, issues: [], hidden: [] });
  assert.deepEqual(first.create.map((c) => c.title), ['health: leftover-containers']);
  assert.match(first.create[0]!.body, /Mishap cause: health-leftover-containers/);
  assert.deepEqual([first.edit, first.skipped], [[], []]);
  const issues = [opened(7, first.create[0]!)];
  assert.deepEqual(healthIssues({ checks: [check('leftover-containers', 'warn', 'Stop the containers.', 9)], issues, hidden: [] }), { create: [], edit: [], skipped: [] });
  const worse = healthIssues({ checks: [check('leftover-containers', 'fail', 'Stop the containers.', 5)], issues, hidden: [] });
  assert.deepEqual([worse.create, worse.edit.map((e) => e.number)], [[], [7]]);
});

test('health issue once: an issue the owner closed after the check changed files none, one that went wrong again since files anew', () => {
  const checks = [check('leftover-containers', 'warn', 'Stop the containers.')];
  const filed = healthIssues({ checks, issues: [], hidden: [] }).create[0]!;
  assert.equal(healthIssues({ checks, issues: [opened(7, filed, '2026-12-21T00:00:00.000Z')], hidden: [] }).create.length, 0);
  assert.equal(healthIssues({ checks, issues: [opened(7, filed, '2026-12-19T00:00:00.000Z')], hidden: [] }).create.length, 1);
});

test('health issue once: an issue without the agent line is not the check\'s, and a private name stays out', () => {
  const checks = [check('leftover-containers', 'fail', 'Stop the containers.')];
  assert.equal(healthIssues({ checks, issues: [{ number: 1, title: 'health: leftover-containers', body: 'my own note', closedAt: null }], hidden: [] }).create.length, 1);
  const hidden = healthIssues({ checks, issues: [], hidden: ['containers'] });
  assert.deepEqual([hidden.create, hidden.skipped.map((s) => [s.id, s.why])], [[], [['leftover-containers', 'names containers']]]);
});

test('health repositories: one not read for 15 minutes warns with its last error, and where whole polls fail with theirs', () => {
  const folder = state();
  writeFileSync(join(folder, 'watcher.json'), JSON.stringify({ polled: ago(0), failed: 'no network' }));
  // Its last good poll was half an hour ago; the failed ones since left the file as it was.
  writeFileSync(join(folder, 'poll.json'), JSON.stringify({ at: ago(0.5), repos: { [REPO]: { since: ago(0.2) }, 'acme/bare': { since: ago(1), error: 'no labels' }, 'acme/quiet': { since: ago(0.5) } } }));
  const out = health({ folder, now: NOW, machine: () => null, containers: () => null, orphans: () => null, goneStyles: () => [] });
  assert.deepEqual(out.checks.filter((c) => c.id.startsWith('repo-read:')).map((c) => [c.id, c.status, c.value]), [[`repo-read:${REPO}`, 'ok', 12], ['repo-read:acme/bare', 'warn', 'no labels: 60'], ['repo-read:acme/quiet', 'warn', 'no network: 30']]);
});
