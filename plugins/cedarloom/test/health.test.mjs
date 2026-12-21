import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { health } from '../monitor/health.mts';
import { stateFolder } from '../core/state.mts';
import { startTime } from '../core/lock.mts';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const ago = (hours) => new Date(NOW - hours * 3_600_000).toISOString();
const REPO = 'acme/widget';

function state() {
  const root = mkdtempSync(join(tmpdir(), 'health-'));
  const folder = join(root, 'watcher');
  mkdirSync(folder);
  const write = (name, doc) => writeFileSync(join(folder, name), typeof doc === 'string' ? doc : JSON.stringify(doc));
  write('watcher.json', { pid: process.pid, started: startTime(process.pid), polled: ago(0.5 / 60 * 60 / 30) });
  write('poll.json', { at: ago(0), ms: 700_000, red: { [REPO]: { oid: 'a'.repeat(40), since: ago(5) } } });
  write('pulls.json', { repos: { [REPO]: { polled: ago(0) } }, pulls: { [`${REPO}#7`]: { headRefName: 'release-please--branches--main', checks: [{ conclusion: 'FAILURE' }], mergeStateStatus: 'CLEAN', createdAt: ago(60) } } });
  const ended = (issue, job, outcome, reason) => ({ event: 'ended', at: ago(30), repo: REPO, issue, pr: null, job, kind: 'build', start: ago(31), exitAt: ago(30), active: 30, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: 'high', tokens: [{ agent: 'claude', model: 'm', account: null, subagent: false, reviewer: false, input_tokens: issue === 3 ? 90_000 : 1000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }], sessions: [], calls: { failed: 0, repeated: 0 }, version: '0.0.0', ...(reason ? { reason } : {}) });
  const merged = (issue, pr) => ({ event: 'closed', at: ago(24), repo: REPO, issue, pr, state: 'merged', pushed: ago(26), opened: ago(26), ci: [], reviews: [], questions: 0, owner: [], mergeCommit: 'b'.repeat(40) });
  const lines = [
    { event: 'claimed', at: ago(31), repo: REPO, issue: 1, pr: null }, ended(1, 'j1', null), merged(1, 11),
    { event: 'claimed', at: ago(31), repo: REPO, issue: 2, pr: null }, ended(2, 'j2', null), merged(2, 12),
    { event: 'claimed', at: ago(31), repo: REPO, issue: 3, pr: null }, ended(3, 'j3', null), merged(3, 13),
    { event: 'queued', at: ago(30), repo: REPO, issue: 4, pr: null },
    { event: 'queued', at: ago(8), repo: REPO, issue: 5, pr: null }, { event: 'claimed', at: ago(7), repo: REPO, issue: 5, pr: null }, ended(5, 'j5', 'failed', { class: 'no result', text: 'x' }),
  ];
  write('tasks.jsonl', lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  write('watcher.log', Array.from({ length: 6 }, (_, i) => `${ago(2)} error poll failed: boom ${i}`).join('\n') + '\n');
  return folder;
}

test('health checks: each area reads fixture state', () => {
  const folder = state();
  const out = health({ folder, now: NOW, machine: () => ({ available: 100 * 2 ** 20, free: 0, compressor: null, total: 2 ** 34, pressure: null, swapped: 0, cpu: 0.9, load: 1, cores: 4, diskFree: 2 ** 40 }), containers: () => ['a', 'b'], orphans: () => 0 });
  const by = Object.fromEntries(out.checks.map((c) => [c.id, c]));
  assert.equal(out.at, new Date(NOW).toISOString());
  assert.deepEqual([by['watcher-alive'].status, by['watcher-poll-duration'].status, by['watcher-poll-duration'].value], ['ok', 'fail', 700]);
  assert.deepEqual([by['merges-per-day'].value, by['failed-runs'].value, by['failed-runs'].status], [0.43, 1, 'ok']);
  assert.equal(by['ready-to-merge-hours'].value, 7);
  assert.deepEqual([by['oldest-ready-wait'].value, by['oldest-ready-wait'].status], [30, 'fail']);
  assert.deepEqual([by[`branch-red:${REPO}`].status, by[`branch-red:${REPO}`].value], ['fail', 5]);
  assert.deepEqual([by[`release-pr:${REPO}`].status, by[`release-pr:${REPO}`].value], ['fail', 60]);
  assert.deepEqual([by['cpu-busy'].value, by['cpu-busy'].status], [90, 'warn']);
  assert.deepEqual([by['free-memory'].status, by['leftover-containers'].value, by['orphan-processes'].status], ['warn', 2, 'ok']);
  assert.deepEqual([by['log-errors'].value, by['log-errors'].status], [6, 'warn']);
  assert.deepEqual([by['repeated-job-failures'].value, by['tokens-per-task'].status], ['no result: 1', 'fail']);
  for (const c of out.checks) assert.ok(['ok', 'warn', 'fail', 'unknown'].includes(c.status) && c.command.startsWith('cedarloom '), c.id);
});

test('health checks: an empty state reads unknown, never an error', () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'health-')), 'watcher');
  const out = health({ folder, now: NOW, machine: () => null, containers: () => null, orphans: () => null });
  const by = Object.fromEntries(out.checks.map((c) => [c.id, c.status]));
  assert.deepEqual([by['watcher-alive'], by['watcher-poll-age'], by['cpu-busy'], by['leftover-containers']], ['fail', 'unknown', 'unknown', 'unknown']);
});

test('health app: the app area reports its startup, p95 render and route latency and client errors of the last 24 hours', () => {
  const folder = state();
  const line = (hours, doc) => JSON.stringify({ at: ago(hours), ...doc });
  const routes = Array.from({ length: 20 }, (_, i) => line(1, { kind: 'route', route: '/api/doctor', status: 200, ms: (i + 1) * 100 }));
  writeFileSync(join(folder, '..', 'app-metrics.jsonl'), [
    line(30, { kind: 'error', message: 'old' }), line(30, { kind: 'route', route: '/api/doctor', status: 200, ms: 99_999 }),
    line(2, { kind: 'startup', ms: 6000 }), line(2, { kind: 'render', view: '/changes', ms: 300 }), line(1, { kind: 'error', message: 'boom' }),
    ...routes, 'not json',
  ].join('\n') + '\n');
  // The folder health is given holds the app's file, whatever CEDARLOOM_STATE_DIR names in this process.
  const before = process.env.CEDARLOOM_STATE_DIR;
  process.env.CEDARLOOM_STATE_DIR = mkdtempSync(join(tmpdir(), 'health-other-'));
  let by;
  try { by = Object.fromEntries(health({ folder, now: NOW, machine: () => null, containers: () => null, orphans: () => null }).checks.map((c) => [c.id, c])); } finally { if (before === undefined) delete process.env.CEDARLOOM_STATE_DIR; else process.env.CEDARLOOM_STATE_DIR = before; }
  assert.deepEqual([by['app-startup'].value, by['app-startup'].status], [6000, 'warn']);
  assert.deepEqual([by['app-render-p95'].value, by['app-render-p95'].status], [300, 'ok']);
  assert.deepEqual([by['app-route-p95'].value, by['app-route-p95'].status], [1900, 'warn']);
  assert.deepEqual([by['app-client-errors'].value, by['app-client-errors'].status], [1, 'warn']);
});

test('health app: an app that never ran reads unknown', () => {
  const folder = state();
  const by = Object.fromEntries(health({ folder, now: NOW, machine: () => null, containers: () => null, orphans: () => null }).checks.map((c) => [c.id, c.status]));
  assert.deepEqual([by['app-startup'], by['app-route-p95'], by['app-client-errors']], ['unknown', 'unknown', 'unknown']);
});

test('state folder: an absolute CEDARLOOM_STATE_DIR first, else XDG_STATE_HOME, else ~/.local/state; a relative one is ignored', () => {
  assert.equal(stateFolder({ CEDARLOOM_STATE_DIR: '/state', XDG_STATE_HOME: '/xdg', HOME: '/home/u' }), '/state');
  assert.equal(stateFolder({ CEDARLOOM_STATE_DIR: 'state', HOME: '/home/u' }), '/home/u/.local/state/cedarloom');
  assert.equal(stateFolder({ CEDARLOOM_STATE_DIR: '', XDG_STATE_HOME: '/xdg', HOME: '/home/u' }), '/xdg/cedarloom');
  assert.equal(stateFolder({ XDG_STATE_HOME: 'relative', HOME: '/home/u' }), '/home/u/.local/state/cedarloom');
});
