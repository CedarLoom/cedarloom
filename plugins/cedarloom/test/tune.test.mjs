import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/tune/tune.mts', import.meta.url));
const WINDOW = ['--since', '2026-11-01', '--until', '2026-11-03'];

// tune.mts over a watcher state folder holding these events and log lines, for the two days of WINDOW.
function tune(events, log = []) {
  const state = mkdtempSync(join(tmpdir(), 'tune-'));
  const watcher = join(state, 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  if (events.length) writeFileSync(join(watcher, 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  if (log.length) writeFileSync(join(watcher, 'watcher.log'), log.join('\n') + '\n');
  const r = spawnSync(process.execPath, [SCRIPT, ...WINDOW], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// Input, output and cache writes count, cache reads do not: each row counts n tokens.
const tokens = (host, n) => [{ host, model: 'm', account: null, subagent: false, reviewer: false, input_tokens: n - 300, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 }];
const claimed = (issue, at) => ({ event: 'claimed', at, repo: 'acme/widget', issue, pr: null });
const ended = (issue, job, kind, start, exitAt, outcome, t) => ({ event: 'ended', at: exitAt, repo: 'acme/widget', issue, pr: null, job, kind, start, exitAt, outcome, runtime: 'plain', host: 'claude', model: 'm', effort: null, tokens: t, sessions: [], calls: null });
const merged = (issue, pr, opened, at, owner, questions) => ({ event: 'closed', at, repo: 'acme/widget', issue, pr, state: 'merged', pushed: opened, opened, ci: [], reviews: [], questions, owner });

test('tune: the measures of a window with merged, failed and stopped tasks and held starts', () => {
  const out = tune([
    // Issue 1 merges on its first try, its build paused at a usage limit: claim to pull request 1 hour, to merge 4 hours.
    claimed(1, '2026-11-01T09:00:00.000Z'),
    ended(1, 'b0', 'build', '2026-11-01T09:00:00.000Z', '2026-11-01T09:10:00.000Z', 'limit', []),
    { ...ended(1, 'b1', 'build', '2026-11-01T09:20:00.000Z', '2026-11-01T10:00:00.000Z', null, tokens('claude', 1000)), first: 'b0' },
    merged(1, 10, '2026-11-01T10:00:00.000Z', '2026-11-01T13:00:00.000Z', [], 0),
    // Issue 2 takes a conflict round, a question and an owner phase: claim to pull request 2 hours, pull request to owner 4, owner to
    // merge 18, claim to merge 24.
    claimed(2, '2026-11-01T12:00:00.000Z'),
    ended(2, 'b2', 'build', '2026-11-01T12:00:00.000Z', '2026-11-01T13:00:00.000Z', null, tokens('codex', 2000)),
    ended(2, 'c1', 'conflict', '2026-11-01T15:00:00.000Z', '2026-11-01T16:00:00.000Z', null, tokens('claude', 500)),
    merged(2, 11, '2026-11-01T14:00:00.000Z', '2026-11-02T12:00:00.000Z', [{ start: '2026-11-01T18:00:00.000Z', end: '2026-11-02T10:00:00.000Z' }], 1),
    // Issue 3 fails; issue 4 is stopped, its tokens unread.
    claimed(3, '2026-11-02T08:00:00.000Z'),
    ended(3, 'b3', 'build', '2026-11-02T08:00:00.000Z', '2026-11-02T09:00:00.000Z', 'failed', tokens('claude', 3000)),
    claimed(4, '2026-11-02T10:00:00.000Z'),
    ended(4, 'b4', 'build', '2026-11-02T10:00:00.000Z', '2026-11-02T11:00:00.000Z', 'stopped', 'unreadable'),
    // Issue 5 merged before the window.
    claimed(5, '2026-10-30T09:00:00.000Z'),
    ended(5, 'b5', 'build', '2026-10-30T09:00:00.000Z', '2026-10-30T10:00:00.000Z', null, tokens('claude', 9999)),
    merged(5, 12, '2026-10-30T10:00:00.000Z', '2026-10-30T11:00:00.000Z', [], 0),
  ], [
    '2026-10-31T09:00:00.000Z acme/widget#8: held: blocked by #3',
    '2026-11-02T09:05:00.000Z acme/widget#7: held: blocked by #3',
    '2026-11-02T10:00:00.000Z acme/widget ready issues: held: acme/widget#9 changes hot file docs/a.md',
  ]);
  assert.deepEqual(out, {
    tokensPerMerge: 3250,
    tokensPerMergeByHost: { claude: 2250, codex: 1000 },
    merges: 2,
    mergesPerDay: 1,
    firstTryRate: 0.25,
    ownerStops: 1,
    heldStarts: 2,
    heldByReason: { blocked: 1, 'hot file': 1 },
    medianHours: { claimToPr: 1.5, prToOwner: 4, ownerToMerge: 18, claimToMerge: 14 },
    ownerTouchesPerMerge: 1,
    runs: { tasks: 4, jobs: 6, tokensUnread: 1, withOwner: 1 },
    window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-03T00:00:00.000Z' },
  });
});

test('tune: failed jobs count in tokens per merged change', () => {
  const out = tune([
    claimed(1, '2026-11-01T09:00:00.000Z'),
    ended(1, 'b1', 'build', '2026-11-01T09:00:00.000Z', '2026-11-01T10:00:00.000Z', null, tokens('claude', 1000)),
    merged(1, 10, '2026-11-01T10:00:00.000Z', '2026-11-01T13:00:00.000Z', [], 0),
    claimed(3, '2026-11-02T08:00:00.000Z'),
    ended(3, 'b3', 'build', '2026-11-02T08:00:00.000Z', '2026-11-02T09:00:00.000Z', 'failed', tokens('claude', 3000)),
  ]);
  assert.equal(out.tokensPerMerge, 4000);
});

test('tune: an empty window prints zeros, no null', () => {
  assert.deepEqual(tune([]), {
    tokensPerMerge: 0,
    tokensPerMergeByHost: {},
    merges: 0,
    mergesPerDay: 0,
    firstTryRate: 0,
    ownerStops: 0,
    heldStarts: 0,
    heldByReason: {},
    medianHours: { claimToPr: 0, prToOwner: 0, ownerToMerge: 0, claimToMerge: 0 },
    ownerTouchesPerMerge: 0,
    runs: { tasks: 0, jobs: 0, tokensUnread: 0, withOwner: 0 },
    window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-03T00:00:00.000Z' },
  });
});
