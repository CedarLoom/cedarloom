import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LABELS } from '@cedarloom/config/config';
import { planBody } from '@cedarloom/watcher/plan';
import { botThreads } from '@cedarloom/watcher/tasks';

const SCRIPT = fileURLToPath(new URL('../src/kaizen.mts', import.meta.url));
const WINDOW = ['--since', '2026-11-01', '--until', '2026-11-03'];

// kaizen.mts with args over a watcher state folder holding these events and log lines, and the log parts by name, for the two days of WINDOW.
function measures(events: object[], log: string[] = [], args: string[] = [], parts: Record<string, string[]> = {}) {
  const state = mkdtempSync(join(tmpdir(), 'kaizen-'));
  const watcher = join(state, 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  if (events.length) writeFileSync(join(watcher, 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  if (log.length) writeFileSync(join(watcher, 'watcher.log'), log.join('\n') + '\n');
  for (const [name, lines] of Object.entries(parts)) writeFileSync(join(watcher, name), lines.join('\n') + '\n');
  const r = spawnSync(process.execPath, [SCRIPT, ...WINDOW, ...args], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// Input, output and cache writes count, cache reads do not: each row counts n tokens.
const tokens = (agent: string, n: number) => [{ agent, model: 'm', account: null, subagent: false, reviewer: false, input_tokens: n - 300, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 }];
const claimed = (issue: number, at: string) => ({ event: 'claimed', at, repo: 'acme/widget', issue, pr: null });
const ended = (issue: number, job: string, kind: string, start: string, exitAt: string, outcome: string | null, t: unknown) => ({ event: 'ended', at: exitAt, repo: 'acme/widget', issue, pr: null, job, kind, start, exitAt, outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens: t, sessions: [], calls: null });
const merged = (issue: number, pr: number, opened: string, at: string, owner: unknown[], questions: number) => ({ event: 'closed', at, repo: 'acme/widget', issue, pr, state: 'merged', pushed: opened, opened, ci: [], reviews: [], questions, owner });

test('kaizen: the measures of a window with merged, failed and stopped tasks and held starts', () => {
  const out = measures([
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
    '2026-10-31T09:00:00.000Z info acme/widget#8: held: blocked by #3',
    '2026-11-02T09:05:00.000Z info acme/widget#7: held: blocked by #3',
    '2026-11-02T10:00:00.000Z info acme/widget#9: not picked: starts after acme/widget#12 merges',
    '2026-11-02T11:00:00.000Z info acme/widget plans, chains and triggers: held: the repository is in work mode fix',
  ]);
  assert.deepEqual(out, {
    tokensPerMerge: 3250,
    tokensPerMergeByAgent: { claude: 2250, codex: 1000 },
    merges: 2,
    mergesPerDay: 1,
    firstTryRate: 0.25,
    ownerStops: 1,
    heldStarts: 2,
    heldByReason: { blocked: 1, 'starts after': 1 },
    medianHours: { claimToPr: 1.5, prToOwner: 4, ownerToMerge: 18, claimToMerge: 14 },
    ownerTouchesPerMerge: 1,
    conflictsPerMerge: 0.5,
    ciRunsPerMerge: 0,
    reverts: 0,
    revertRate: 0,
    fixedAfterRate: 0,
    revertsByAgent: {},
    revertsByModel: {},
    addressedRate: {},
    roundGate: { threads: 0, wouldSkip: 0, wouldSkipShare: 0 },
    runs: { tasks: 4, jobs: 6, tokensUnread: 1, withOwner: 1 },
    footprintThreshold: null,
    flowPoints: {},
    window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-03T00:00:00.000Z' },
  });
});

// Four merges on 2026-11-01, each by its own build worker on agent and model, with a merge commit; revert e reverts one of them at the
// time given.
const build = (issue: number, agent: string, model: string): [object, object, object] => [claimed(issue, '2026-11-01T09:00:00.000Z'), { ...ended(issue, `b${issue}`, 'build', '2026-11-01T09:00:00.000Z', '2026-11-01T09:30:00.000Z', null, []), agent, model }, { ...merged(issue, 10 + issue, '2026-11-01T10:00:00.000Z', '2026-11-01T12:00:00.000Z', [], 0), mergeCommit: `m${issue}` }];
const revert = (issue: number, at: string) => ({ event: 'reverted', at, repo: 'acme/widget', issue, pr: 10 + issue, merge: `m${issue}`, commit: `r${issue}` });

test('kaizen: reverted merge counts within 14 days of the merge, and one reverted on day 15 does not', () => {
  const out = measures([...build(1, 'claude', 'opus'), ...build(2, 'claude', 'opus'), ...build(3, 'claude', 'opus'), ...build(4, 'claude', 'opus'),
    revert(1, '2026-11-15T12:00:00.000Z'), revert(2, '2026-11-15T12:00:01.000Z')]);
  assert.deepEqual([out.merges, out.reverts, out.revertRate], [4, 1, 0.25]);
});

test('kaizen: a task that ended in the queue counts as no ended task', () => {
  const left = (event: string, at: string) => ({ event, at, repo: 'acme/widget', issue: 9, pr: null });
  const out = measures([...build(1, 'claude', 'opus'), left('queued', '2026-11-01T08:00:00.000Z'), { ...left('dequeued', '2026-11-01T09:00:00.000Z'), state: 'closed' }]);
  assert.deepEqual([out.runs.tasks, out.firstTryRate], [1, 1]);
});

test('kaizen: fixedAfterRate: the merged tasks a later change fixed within 14 days, over the merges', () => {
  const fixed = (issue: number, at: string) => ({ ...revert(issue, at), event: 'fixed-after' });
  const out = measures([...build(1, 'claude', 'opus'), ...build(2, 'claude', 'opus'), ...build(3, 'claude', 'opus'), ...build(4, 'claude', 'opus'),
    fixed(1, '2026-11-15T12:00:00.000Z'), fixed(2, '2026-11-15T12:00:01.000Z'), fixed(3, '2026-11-02T00:00:00.000Z')]);
  assert.deepEqual([out.merges, out.reverts, out.fixedAfterRate], [4, 0, 0.5]);
});

test('kaizen: reverts by agent and model of the worker that built the reverted change, not of an earlier attempt', () => {
  // Issue 3's first attempt, by claude haiku, failed; codex gpt built what merged.
  const [claim3, ...rest3] = build(3, 'codex', 'gpt');
  const failed3 = { ...ended(3, 'b3a', 'build', '2026-11-01T08:00:00.000Z', '2026-11-01T08:30:00.000Z', 'failed', []), agent: 'claude', model: 'haiku' };
  const out = measures([...build(1, 'claude', 'opus'), ...build(2, 'claude', 'sonnet'), claim3, failed3, ...rest3, ...build(4, 'claude', 'opus'),
    revert(1, '2026-11-02T00:00:00.000Z'), revert(2, '2026-11-02T00:00:00.000Z'), revert(3, '2026-11-02T00:00:00.000Z')]);
  assert.deepEqual([out.reverts, out.revertsByAgent, out.revertsByModel], [3, { claude: 2, codex: 1 }, { gpt: 1, opus: 1, sonnet: 1 }]);
});

test('kaizen: addressed rate: a bot thread on a line a later commit changed within 3 lines is addressed, one elsewhere is not, grouped by bot', () => {
  const comment = (thread: string, author: string, line: number, at = '2026-11-01T10:10:00Z', bot = true) => ({ author, association: 'NONE', body: 'x', at, url: 'u', editors: [], thread, bot, path: 'src/a.ts', line, commit: 'c1' });
  // From c1 to the head, lines 10 and 11 of src/a.ts change (one removed, one added before old line 11).
  const compared = (commit: string) => (commit === 'c1' ? [{ path: 'src/a.ts', previousPath: null, status: 'modified', additions: 1, patch: '@@ -8,4 +8,4 @@\n a\n b\n-c\n+d\n e' }] : null);
  const comments = [
    comment('1', 'rabbit[bot]', 13), comment('1', 'rabbit[bot]', 13, '2026-11-01T11:00:00Z'),
    comment('2', 'rabbit[bot]', 20), comment('3', 'qodo[bot]', 7),
    // A person's thread counts for no bot.
    comment('4', 'alice', 10, undefined, false),
  ];
  assert.deepEqual(botThreads(comments, 'h', compared), [{ bot: 'rabbit[bot]', addressed: true }, { bot: 'rabbit[bot]', addressed: false }, { bot: 'qodo[bot]', addressed: true }]);
  const [claim1, end1, merge1] = build(1, 'claude', 'opus');
  const [claim2, end2, merge2] = build(2, 'claude', 'opus');
  const out = measures([claim1, end1, { ...merge1, bots: botThreads(comments, 'h', compared) }, claim2, end2, { ...merge2, bots: [{ bot: 'qodo[bot]', addressed: false }] }]);
  assert.deepEqual(out.addressedRate, { 'qodo[bot]': { threads: 2, addressed: 1, rate: 0.5 }, 'rabbit[bot]': { threads: 2, addressed: 1, rate: 0.5 } });
});

test('kaizen: wouldSkipShare: the round gate shadow counts of the follow-ups that ended in the window, over their review bot threads', () => {
  const followUp = (job: string, exitAt: string, roundGate?: object) => ({ ...ended(1, job, 'follow-up', new Date(Date.parse(exitAt) - 600_000).toISOString(), exitAt, null, []), ...(roundGate ? { roundGate } : {}) });
  const out = measures([...build(1, 'claude', 'opus'),
    followUp('f1', '2026-11-01T10:30:00.000Z', { wouldStart: 1, wouldSkip: 2 }), followUp('f2', '2026-11-01T11:00:00.000Z', { wouldStart: 2, wouldSkip: 3 }),
    // A first follow-up records none; one that ended before the window does not count.
    followUp('f0', '2026-11-01T10:20:00.000Z'), followUp('fx', '2026-10-31T10:00:00.000Z', { wouldStart: 0, wouldSkip: 4 })]);
  assert.deepEqual(out.roundGate, { threads: 8, wouldSkip: 5, wouldSkipShare: 0.625 });
});

test('kaizen: reverted task is no first try, though one worker built it with no round', () => {
  const out = measures([...build(1, 'claude', 'opus'), ...build(2, 'claude', 'opus'), revert(2, '2026-11-02T00:00:00.000Z')]);
  assert.equal(out.firstTryRate, 0.5);
});

test('kaizen: per merge conflicts and ci runs: the conflict jobs and the red and green CI rounds of the merged tasks, per merged task; --repo narrows them to a repository', () => {
  const ci = (result: string) => ({ start: '2026-11-01T10:00:00.000Z', end: '2026-11-01T10:10:00.000Z', result });
  const other = (e: object) => ({ ...e, repo: 'acme/other' });
  const out = (args: string[]) => measures([
    // acme/widget: two conflicts and three CI rounds on #1, none and one round on #2. acme/other: no conflict and one round on #3.
    claimed(1, '2026-11-01T09:00:00.000Z'),
    ended(1, 'c1', 'conflict', '2026-11-01T09:00:00.000Z', '2026-11-01T09:30:00.000Z', null, []),
    ended(1, 'c2', 'conflict', '2026-11-01T09:40:00.000Z', '2026-11-01T09:50:00.000Z', null, []),
    { ...merged(1, 10, '2026-11-01T10:00:00.000Z', '2026-11-01T13:00:00.000Z', [], 0), ci: [ci('red'), ci('red'), ci('green')] },
    claimed(2, '2026-11-01T09:00:00.000Z'),
    { ...merged(2, 11, '2026-11-01T10:00:00.000Z', '2026-11-01T13:00:00.000Z', [], 0), ci: [ci('green')] },
    other(claimed(3, '2026-11-01T09:00:00.000Z')),
    other({ ...merged(3, 12, '2026-11-01T10:00:00.000Z', '2026-11-01T13:00:00.000Z', [], 0), ci: [ci('green')] }),
  ], [], args);
  assert.deepEqual([out([]).conflictsPerMerge, out([]).ciRunsPerMerge], [0.67, 1.67]);
  assert.deepEqual([out(['--repo', 'acme/widget']).conflictsPerMerge, out(['--repo', 'acme/widget']).ciRunsPerMerge], [1, 2]);
  assert.deepEqual([out(['--repo', 'acme/other']).conflictsPerMerge, out(['--repo', 'acme/other']).ciRunsPerMerge], [0, 1]);
});

test('kaizen: held starts of a rotated log part count; of the parts moved before the window, only the newest is read', () => {
  const out = measures([], ['2026-11-02T13:00:00.000Z info acme/widget#7: held: blocked by #3'], [], {
    'watcher.log.2026-10-30T12-00-00-000Z': ['2026-11-01T09:00:00.000Z info acme/widget#9: held: blocked by #4'],
    // #7's hold began before the window: its line in the window is no new held start.
    'watcher.log.2026-10-31T12-00-00-000Z': ['2026-10-31T11:00:00.000Z info acme/widget#7: held: blocked by #3'],
    'watcher.log.2026-11-02T12-00-00-000Z': ['2026-11-01T10:00:00.000Z info acme/widget#8: held: blocked by #3'],
  });
  assert.deepEqual([out.heldStarts, out.heldByReason], [1, { blocked: 1 }]);
});

test('kaizen: failed jobs count in tokens per merged change', () => {
  const out = measures([
    claimed(1, '2026-11-01T09:00:00.000Z'),
    ended(1, 'b1', 'build', '2026-11-01T09:00:00.000Z', '2026-11-01T10:00:00.000Z', null, tokens('claude', 1000)),
    merged(1, 10, '2026-11-01T10:00:00.000Z', '2026-11-01T13:00:00.000Z', [], 0),
    claimed(3, '2026-11-02T08:00:00.000Z'),
    ended(3, 'b3', 'build', '2026-11-02T08:00:00.000Z', '2026-11-02T09:00:00.000Z', 'failed', tokens('claude', 3000)),
  ]);
  assert.equal(out.tokensPerMerge, 4000);
});

test('kaizen: an empty window prints zeros, no null', () => {
  assert.deepEqual(measures([]), {
    tokensPerMerge: 0,
    tokensPerMergeByAgent: {},
    merges: 0,
    mergesPerDay: 0,
    firstTryRate: 0,
    ownerStops: 0,
    heldStarts: 0,
    heldByReason: {},
    medianHours: { claimToPr: 0, prToOwner: 0, ownerToMerge: 0, claimToMerge: 0 },
    ownerTouchesPerMerge: 0,
    conflictsPerMerge: 0,
    ciRunsPerMerge: 0,
    reverts: 0,
    revertRate: 0,
    fixedAfterRate: 0,
    revertsByAgent: {},
    revertsByModel: {},
    addressedRate: {},
    roundGate: { threads: 0, wouldSkip: 0, wouldSkipShare: 0 },
    runs: { tasks: 0, jobs: 0, tokensUnread: 0, withOwner: 0 },
    flowPoints: {},
    footprintThreshold: null,
    window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-03T00:00:00.000Z' },
  });
});

test('kaizen: rows reason: --rows carries why each job failed, null for a job that ended done', () => {
  const reason = { class: 'no result', text: 'the worker ended without .cedarloom/result.json' };
  const rows = measures([
    { ...ended(1, 'b1', 'build', '2026-11-01T09:00:00.000Z', '2026-11-01T10:00:00.000Z', 'failed', []), reason },
    ended(2, 'b2', 'build', '2026-11-01T11:00:00.000Z', '2026-11-01T12:00:00.000Z', null, []),
  ], [], ['--rows']);
  assert.deepEqual(rows.map((r: { job: string; reason: unknown }) => [r.job, r.reason]), [['b1', reason], ['b2', null]]);
});

const IMPROVE = fileURLToPath(new URL('../src/improve.mts', import.meta.url));

// improve.mts with args in cwd and env, with features.kaizen on in the user config; returns its exit status, output and state folder.
function improve(args: string[], cwd = tmpdir(), home = mkdtempSync(join(tmpdir(), 'improve-')), env: NodeJS.ProcessEnv = {}) {
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { kaizen: true } }));
  const r = spawnSync(process.execPath, [IMPROVE, ...args], { cwd, env: { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), ...env }, encoding: 'utf8' });
  return { ...r, state: join(home, 'state', 'cedarloom') };
}

// rank over these failures (run and source each) and the model's causes, from files.
function rank(failures: [run: string, source: string][], causes: object[]): { ranked: { cause: string; runs: number; severity: number; score: number; proposal: boolean; reason: string }[]; state: string } {
  const dir = mkdtempSync(join(tmpdir(), 'rank-'));
  writeFileSync(join(dir, 'failures.json'), JSON.stringify({ window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' }, failures: failures.map(([run, source]) => ({ run, source, repo: 'acme/widget', pr: null })) }));
  writeFileSync(join(dir, 'causes.json'), JSON.stringify(causes));
  const r = improve(['rank', join(dir, 'failures.json'), join(dir, 'causes.json')]);
  assert.equal(r.status, 0, r.stderr);
  return { ranked: JSON.parse(r.stdout), state: r.state };
}
const cause = (name: string, runs: string[], rule: string | null = null) => ({ cause: name, surface: 'skills/workflow/SKILL.md', runs, rule, change: `replace the line on ${name}` });

test('improve: the improvement bar takes a cause seen in two runs, and neither one seen once nor an ignored existing rule', () => {
  const { ranked, state } = rank([['acme/widget b1', 'job'], ['acme/widget b2', 'job'], ['acme/widget b3', 'score']], [
    cause('once', ['acme/widget b3']),
    cause('twice', ['acme/widget b1', 'acme/widget b2']),
    cause('ruled', ['acme/widget b1', 'acme/widget b2'], 'Run the full gate before the push.'),
  ]);
  assert.deepEqual(ranked.map((c) => [c.cause, c.proposal, c.reason]), [
    ['ruled', false, 'an existing rule was ignored, so more text would not prevent it: Run the full gate before the push.'],
    ['twice', true, 'seen in 2 runs at severity 3'],
    ['once', false, 'seen in 1 run, a proposal needs 2'],
  ]);
  const rows = readFileSync(join(state, 'improvements.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => [r.cause, r.proposal, r.window.since, r.title]), [['ruled', false, '2026-11-01T00:00:00.000Z', 'improve: ruled in skills/workflow/SKILL.md'], ['twice', true, '2026-11-01T00:00:00.000Z', 'improve: twice in skills/workflow/SKILL.md'], ['once', false, '2026-11-01T00:00:00.000Z', 'improve: once in skills/workflow/SKILL.md']]);
});

test('improve: ranked causes order by runs affected times severity, and the top three become the proposals', () => {
  const { ranked } = rank([
    ['acme/widget j1', 'job'], ['acme/widget j2', 'job'],
    ['acme/widget#1', 'review'], ['acme/widget#2', 'review'], ['acme/widget#3', 'review'],
    ['acme/widget s1', 'score'], ['acme/widget s2', 'score'], ['acme/widget s3', 'score'], ['acme/widget s4', 'score'],
  ], [
    cause('scores', ['acme/widget s1', 'acme/widget s2', 'acme/widget s3', 'acme/widget s4']),
    cause('two scores', ['acme/widget s1', 'acme/widget s2']),
    cause('jobs', ['acme/widget j1', 'acme/widget j2']),
    cause('reviews', ['acme/widget#1', 'acme/widget#2', 'acme/widget#3']),
  ]);
  assert.deepEqual(ranked.map((c) => [c.cause, c.runs, c.severity, c.score, c.proposal]), [
    ['reviews', 3, 2, 6, true],
    ['jobs', 2, 3, 6, true],
    ['scores', 4, 1, 4, true],
    ['two scores', 2, 1, 2, false],
  ]);
  assert.equal(ranked[3]!.reason, 'ranked below the top 3 proposals');
});

// A gh on PATH that lists the CedarLoom plans given for gh issue list, prints a new issue's URL for gh issue create, and fails for any
// other call; each call's arguments go to calls.jsonl in bin.
function fakeGh(bin: string, listed: unknown) {
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), [
    `#!${process.execPath}`,
    "const args = process.argv.slice(2);",
    `require('fs').appendFileSync(${JSON.stringify(join(bin, 'calls.jsonl'))}, JSON.stringify(args) + '\\n');`,
    `if (args[0] === 'issue' && args[1] === 'list') console.log(JSON.stringify(${JSON.stringify(listed)}));`,
    "else if (args[0] === 'issue' && args[1] === 'create') console.log('https://github.com/CedarLoom/cedarloom/issues/77');",
    'else process.exit(1);',
  ].join('\n'), { mode: 0o755 });
  return () => readFileSync(join(bin, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('improve files one plan, no pull request: its proposals as items, labelled cl:from-improve and cl:needs-human, none with a private name', () => {
  const home = mkdtempSync(join(tmpdir(), 'improve-'));
  const title = (name: string) => `improve: ${name.replace(' ', '-')} in skills/workflow/SKILL.md`;
  const calls = fakeGh(join(home, 'bin'), []);
  const ranked = (name: string, proposal: boolean, change = `replace the line on ${name}`) => ({ cause: name, surface: 'skills/workflow/SKILL.md', runs: 2, severity: 3, score: 6, proposal, reason: 'seen in 2 runs at severity 3', change, title: title(name) });
  const run = (entries: object[]) => {
    writeFileSync(join(home, 'ranked.json'), JSON.stringify(entries));
    writeFileSync(join(home, 'failures.json'), JSON.stringify({ window: {}, failures: [{ run: 'acme/billing#3', source: 'job', repo: 'acme/billing', pr: null }] }));
    return improve(['file', join(home, 'ranked.json'), join(home, 'failures.json')], tmpdir(), home, { PATH: `${join(home, 'bin')}:${process.env['PATH']}` });
  };
  const r = run([ranked('retries', true), ranked('stale docs', true), ranked('leaks', true, 'name the billing repo of acme'), ranked('agent outage', false)]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.plan, out.added.map((i: { title: string }) => i.title), out.unfit], ['https://github.com/CedarLoom/cedarloom/issues/77', [title('retries'), title('stale docs')], [{ title: title('leaks'), why: 'not proposed: it names acme' }]]);
  const made = calls();
  assert.deepEqual(made.map((a) => a.slice(0, 2)), [['issue', 'list'], ['issue', 'create']]);
  assert.match(made[1][5], /^Plan: kaizen \d{4}-\d\d-\d\d$/);
  assert.deepEqual([...made[1].slice(2, 5), ...made[1].slice(6, 10)], ['-R', 'CedarLoom/cedarloom', '--title', '--label', 'cl:from-improve', '--label', 'cl:needs-human']);
  // A ranked file rank would not give files nothing.
  for (const entries of [[ranked('a', true), ranked('b', true), ranked('c', true), ranked('d', true)], [{ ...ranked('a', true), title: 'any title' }], [{ ...ranked('a', true), surface: 'skills/kaizen/./SKILL.md', title: 'improve: a in skills/kaizen/./SKILL.md' }]]) {
    const refused = run(entries);
    assert.equal(refused.status, 1, JSON.stringify(entries));
  }
  assert.equal(calls().length, 2);
});

test('improve run cannot open a pull request: improve.mts names no pull request create, push or worktree', () => {
  const text = readFileSync(IMPROVE, 'utf8');
  for (const forbidden of [/\bpr\b['",\s]+(create|new)\b/i, /draft pull request/i, /\bgit\b['",\s]+push\b/i, /['"`]push['"`]/, /\bworktree\b/i, /pulls['"`]?\s*,\s*['"`]?-X/i]) assert.doesNotMatch(text, forbidden, `packages/monitor/src/improve.mts: ${forbidden}`);
});

test('improve: owner feedback is the owner\'s replies to the reviewer, each on the review agent', async () => {
  const { feedback } = await import('../src/improve.mts');
  const at = (m: string) => `2026-11-01T10:${m}:00Z`;
  const review = '1. **Important: the test computes its expected value.**\n\n<!-- cedarloom: agent -->';
  const text = (author: string, body: string, m: string, kind: 'comment' | 'review comment' = 'comment') => ({ url: 'u', kind, author, association: 'OWNER', body, at: at(m), editors: [] as { author: string; association: string }[] });
  assert.deepEqual(feedback([
    text('owner', 'Before any review.', '00'),
    text('owner', review, '01'),
    text('someone', 'Not the owner.', '02'),
    text('owner', 'Wrong: the value is hardcoded.', '03'),
    // A fixer's answer in a thread ends the reply window: the owner answers the fixer, not the reviewer.
    text('owner', 'Disproved: it fails on revert.\n\n<!-- cedarloom: agent -->', '04', 'review comment'),
    text('owner', 'No, fix it.', '05', 'review comment'),
    // Agent text by another login is no reviewer text.
    text('mallory', review, '06'),
    text('owner', 'A reply to mallory.', '07'),
    text('owner', review, '08'),
    text('Owner', 'Keep the rule.', '09'),
    { ...text('owner', 'Drop the rule.', '10'), editors: [{ author: 'someone', association: 'NONE' }] },
  ], 'owner'), [
    { review, reply: 'Wrong: the value is hardcoded.', at: at('03') },
    { review, reply: 'Keep the rule.', at: at('09') },
  ]);
});

test('improvements report: the window\'s newest row per cause, ranked by score, each with the plan that holds it and the state counts', () => {
  const home = mkdtempSync(join(tmpdir(), 'improve-'));
  const row = (at: string, cause: string, score: number, more: object = {}) => ({ at, window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' }, cause, surface: 'skills/workflow/SKILL.md', runs: 2, severity: score / 2, score, proposal: true, reason: `seen in 2 runs at severity ${score / 2}`, change: `replace the line on ${cause}`, title: `improve: ${cause.toLowerCase().replace(' ', '-')} in skills/workflow/SKILL.md`, ...more });
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'improvements.jsonl'), [
    row('2026-10-20T10:00:00.000Z', 'old cause', 6),
    row('2026-11-02T10:00:00.000Z', 'stale docs', 2),
    row('2026-11-09T10:00:00.000Z', 'agent outage', 2, { proposal: false, reason: 'seen in 1 run, a proposal needs 2' }),
    row('2026-11-09T10:00:00.000Z', 'retries', 6),
    row('2026-11-09T10:00:00.000Z', 'stale docs', 4),
    row('2026-11-03T10:00:00.000Z', 'Stale docs', 2),
  ].map((r) => `\n${JSON.stringify(r)}`).join(''));
  const bin = join(home, 'bin');
  // Plans, newest first, by the titles of their items.
  const plan = (number: number, state: string, ...titles: string[]) => ({ number, url: `https://github.com/CedarLoom/cedarloom/issues/${number}`, state, title: 'Plan: kaizen 2026-11-09', body: planBody(titles.map((t, i) => ({ key: t, title: t, why: 'w', impact: 'i', evidence: 'e', removal: false, body: 'b', n: i + 1, at: '2026-11-09T00:00:00.000Z' })), LABELS) });
  fakeGh(bin, [
    plan(43, 'CLOSED', 'improve: stale-docs in skills/workflow/SKILL.md'),
    plan(41, 'CLOSED', 'improve: retries in skills/workflow/SKILL.md'),
    plan(42, 'OPEN', 'improve: stale-docs in skills/workflow/SKILL.md'),
  ]);
  const r = improve(['report', '--since', '2026-11-01'], tmpdir(), home, { PATH: `${bin}:${process.env['PATH']}` });
  assert.equal(r.status, 0, r.stderr);
  const cause = (name: string, score: number, issue: { number: number; url: string; state: string } | null, more: object = {}) => ({ repo: null, cause: name, surface: 'skills/workflow/SKILL.md', runs: 2, severity: score / 2, score, proposal: true, reason: `seen in 2 runs at severity ${score / 2}`, change: `replace the line on ${name}`, issue, ...more });
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.causes, out.counts], [[
    cause('retries', 6, { number: 41, url: 'https://github.com/CedarLoom/cedarloom/issues/41', state: 'closed' }),
    cause('stale docs', 4, { number: 42, url: 'https://github.com/CedarLoom/cedarloom/issues/42', state: 'open' }),
    cause('agent outage', 2, null, { proposal: false, reason: 'seen in 1 run, a proposal needs 2' }),
    cause('Stale docs', 2, { number: 42, url: 'https://github.com/CedarLoom/cedarloom/issues/42', state: 'open' }),
  ], { open: 1, closed: 1 }]);
});

// A clone of acme/widget at its default folder under data, with commit i (1 to count) replacing src/app.js by 2 * i lines, so changing 4 * i - 2 of
// them, and the lockfile by 100 + i, and the watcher's events for count merged tasks, task i merged by commit i a day ago, task i marked fixed where fixed(i).
function footprints(count: number, fixed: (i: number) => boolean) {
  const root = mkdtempSync(join(tmpdir(), 'footprint-'));
  const clone = join(root, 'data', 'cedarloom', 'clones', 'acme', 'widget');
  mkdirSync(join(clone, 'src'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', clone, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/acme/widget.git');
  writeFileSync(join(clone, 'README.md'), 'x\n');
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  const day = new Date(Date.now() - 86_400_000).toISOString(), later = new Date(Date.now() - 3_600_000).toISOString();
  const events = [];
  for (let i = 1; i <= count; i++) {
    writeFileSync(join(clone, 'src', 'app.js'), Array.from({ length: 2 * i }, (_, n) => `line ${i} ${n}\n`).join(''));
    writeFileSync(join(clone, 'package-lock.json'), Array.from({ length: 100 + i }, (_, n) => `lock ${i} ${n}\n`).join(''));
    git('add', '.');
    git('commit', '-q', '-m', `task ${i}`);
    const merge = git('rev-parse', 'HEAD');
    events.push({ event: 'closed', at: day, repo: 'acme/widget', issue: i, pr: 100 + i, state: 'merged', pushed: day, opened: day, ci: [], reviews: [], questions: 0, owner: [], mergeCommit: merge });
    if (fixed(i)) events.push({ event: 'fixed-after', at: later, repo: 'acme/widget', issue: i, pr: 100 + i, merge, commit: 'f'.repeat(40) });
  }
  const state = join(root, 'state');
  mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(state, 'cedarloom', 'watcher', 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const threshold = () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--since', '30d'], { env: { ...process.env, XDG_STATE_HOME: state, XDG_DATA_HOME: join(root, 'data') }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).footprintThreshold;
  };
  const first = threshold();
  // Each merge is counted once: the next read needs no clone.
  rmSync(clone, { recursive: true });
  assert.equal(threshold(), first);
  return first;
}

test('kaizen footprintThreshold: the lowest percentile of a merged task\'s changed lines, lockfiles left out, above which a later fix is twice as likely', () => {
  // 50 tasks of 2, 6, ... 198 lines. Fixed again: tasks 1 to 10 and 40 to 50. Above the 50th percentile (98 lines, tasks 26 to 50) 11 of
  // 25 are fixed, 0.44, under twice the 0.4 of the rest. Above the 75th (150 lines, tasks 39 to 50) 11 of 12, 0.92, over twice the
  // 0.26 of the rest. Above the 90th (178 lines) 5 tasks are too few.
  assert.equal(footprints(50, (i) => i <= 10 || i >= 40), 150);
  // The same tasks with fewer than 40 merged, or where no percentile holds, give none.
  assert.equal(footprints(39, (i) => i <= 10 || i >= 30), null);
  assert.equal(footprints(50, () => false), null);
});

test('kaizen: reference prune: --propose records one proposal for a reference file no session read in 30 days and none for one read on day 29, for one only a sandboxed job read, for one a script reads or while the transcripts do not reach back to the start of the 30 days', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-references-'));
  const skills = join(root, 'skills-package');
  const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
  put(join(skills, 'package.json'), '{}');
  for (const file of ['x/SKILL.md', 'x/references/unread.md', 'x/references/read.md', 'x/references/job.md', 'spec/references/risk-classes.md']) put(join(skills, 'skills', file), 'text\n');
  const env = { ...process.env, HOME: root, CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), CEDARLOOM_SKILLS_DIR: skills };
  // One session that read a file of the skill x days days ago.
  const reads = (days: number, file: string) => put(join(root, 'claude', 'projects', '-w-alpha', `s${days}.jsonl`), JSON.stringify({ type: 'assistant', cwd: '/w/alpha', timestamp: new Date(Date.now() - days * 86_400_000).toISOString(), message: { id: `m${days}`, content: [{ type: 'tool_use', id: `t${days}`, name: 'Read', input: { file_path: `/p/skills/x/${file}` } }] } }) + '\n');
  const propose = () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--propose', '--repo', 'CedarLoom/cedarloom'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return { ...(JSON.parse(r.stdout) as { added: { repo: string; title: string }[]; skipped: unknown[] }), stderr: r.stderr };
  };
  reads(10, 'references/read.md');
  // Another agent's older session does not stand in for the transcripts this one deleted.
  put(join(root, 'codex', 'sessions', 'rollout-1.jsonl'), ['session_meta', 'response_item'].map((type) => JSON.stringify({ timestamp: new Date(Date.now() - 29 * 86_400_000).toISOString(), type, payload: { type: 'function_call', id: 'c1', call_id: 'cc1', name: 'exec', arguments: '{}', cwd: '/w/alpha' } })).join('\n') + '\n');
  const short = propose();
  assert.deepEqual(short.added, []);
  assert.match(short.stderr, /no reference-prune proposal recorded: no transcript of claude from /);
  reads(10, 'SKILL.md');
  reads(29, 'references/read.md');
  reads(31, 'references/unread.md');
  // The ended event of a job whose transcripts went with its sandbox.
  put(join(root, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), JSON.stringify({ event: 'ended', at: new Date(Date.now() - 86_400_000).toISOString(), repo: 'o/r', issue: 1, pr: null, job: 'b1', references: ['x/job.md'] }) + '\n');
  const first = propose();
  assert.deepEqual(first.added.filter((a) => a.title.includes('/skills/x/')).map((a) => [a.repo, a.title]), [['CedarLoom/cedarloom', 'Remove the reference file plugins/cedarloom-skills/skills/x/references/unread.md: no read in 30 days']]);
  const again = propose();
  assert.deepEqual([again.added.length, again.skipped.length], [0, first.added.length]);
});
