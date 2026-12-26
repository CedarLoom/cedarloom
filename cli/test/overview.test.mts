import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeHost, hostAnswer, openPr, ranCheck, setup } from './fixtures.mts';

test('cli: overview joins the watcher\'s jobs, notes and needs-human reasons with the watched repositories\' pull requests, and fits 80 columns before the URL', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  // The watcher's last poll names the review bots its config of o/r lists, cedarloom.json's too.
  const job = (fields: object) => ({ sessionProvider: 'plain', repo: 'o/r', branch: 'b', started: '2026-12-09T08:00:00.000Z', ...fields });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([
    job({ job: 'b1', issue: 7 }),
    job({ job: 'f1', pr: 3, followUp: true, waited: [{ cause: 'owner', from: '2026-12-09T08:30:00.000Z' }] }),
    job({ job: 'w1', issue: 9, stopped: true }),
    job({ job: 'h1', pr: 5, handled: true }),
  ]));
  // The newest line of each key since the watcher's start; a line whose text says held but holds nothing is no hold.
  const note = (key: string, text: string, hold: string | null = null) => ({ at: '2026-12-09T09:00:02.000Z', key, text, hold });
  writeFileSync(join(state, 'notes.json'), JSON.stringify([
    note('o/r#3 reviews', 'at abc1234 review requested from a'),
    note('o/r#3', 'skip: it waits for the owner (cl:needs-human)'),
    note('o/r#4', 'wait: merge is off'),
    note('o/r#7', 'not picked: blocked by #6', 'start'),
    note('o/r#8', 'build worker c0 started on feat/8-x'),
    note('o/r#12', 'not picked: blocked by #6', 'start'),
    note('o/r#11', 'follow-up held: host: ceiling 2', 'start'),
    note('cleanup o/r', 'deleted branches b, which held abc1234'),
    note('o/s main', 'red at def5678, merges held, adopted #2 as the fix', 'merges'),
    note('o/r ready issues', 'held: host: ceiling 2', 'start'),
    note('o/r main', 'red at abc1234, merges held, adopted #10 as the fix', 'merges'),
  ]));
  writeFileSync(join(state, 'owner.json'), JSON.stringify({
    'o/r#3': { reason: 'cl:needs-human: 6 follow-ups ran and still a failed check', cap: null },
    'o/r#6': { reason: 'worker f2 stopped at its cap', cap: 'outputTokens' },
  }));
  const followUp = (author: string, n: number) => ({ author, association: 'OWNER', body: `CedarLoom follow-up ${n} of 6 at ${'a'.repeat(40)}: CI red: checks. A worker is on it.`, at: '', url: '' });
  const failed = { checks: [ranCheck('o/r', 1, 'FAILURE')] };
  // A pending commit status by its author: a review bot's goes to botChecks, out of checks.
  const status = (name: string, by: string) => ({ name, workflow: null, state: 'pending', conclusion: null, runId: null, startedAt: '', completedAt: '', url: '', by });
  const merged = (n: number, title: string, closedAt: string) => ({ number: n, title, url: `https://github.com/o/r/pull/${n}`, headRefName: `b${n}`, headRefOid: 'abc', isCrossRepository: false, labels: [], createdAt: '2020-01-01T00:00:00Z', closedAt });
  const item = (number: number, title: string, state: string) => ({ number, title, state, author: 'me', association: 'OWNER', body: '', at: '', url: '', labels: [], repo: 'o/r', pullRequest: false });
  const open = [
    openPr('o/r', 4, 'BLOCKED', { title: `A title long enough to be cut ${'x'.repeat(80)}`, labels: [], ...failed }),
    openPr('o/r', 3, 'BLOCKED', { title: 'Three', reviewDecision: 'CHANGES_REQUESTED', ...failed }),
    openPr('o/r', 6, 'BLOCKED', { title: 'Six', checks: [ranCheck('o/r', 6), status('CodeRabbit', 'app/coderabbitai'), status('deploy', 'someone')] }),
    openPr('o/r', 5, 'BLOCKED', { title: 'Not mine', author: { login: 'someone' } }),
  ];
  const pulls = Object.fromEntries(open.map((pr) => [`o/r#${pr.number}`, pr]));
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({ repos: { 'o/r': { polled: new Date().toISOString(), merge: false, sensitivePaths: [], ownerPaths: {}, reviewBots: ['coderabbitai[bot]'] } }, pulls }));
  // The open pull requests of the login, not another's; #12, which the host does not read (a deleted issue), keeps its hold.
  fakeHost(home, hostAnswer, {
    open: { 'o/r': open },
    comments: { 'o/r#3': [followUp('me', 1), followUp('someone', 2), followUp('me', 2)] },
    merged: { 'o/r': [merged(2, 'Two', new Date(Date.now() - 3_600_000).toISOString()), merged(1, 'Old', '2020-01-01T00:00:00Z')] },
    items: Object.fromEntries([item(7, 'Seven', 'OPEN'), item(3, 'Three', 'OPEN'), item(8, 'Eight', 'OPEN'), item(11, 'Eleven', 'MERGED'), item(13, 'Thirteen', 'OPEN'), item(14, 'Fourteen', 'OPEN'), item(15, 'Fifteen', 'CLOSED')].map((i) => [`o/r#${i.number}`, i])),
    blocking: { 'o/r#14': [{ repo: 'o/r', number: 16, state: 'OPEN' }, { repo: 'x/y', number: 17, state: 'OPEN' }, { repo: 'o/r', number: 18, state: 'CLOSED' }] },
    branch: { 'o/r': 'FAILURE', 'o/s': 'SUCCESS' },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  // A blocked and an unblocked ready issue; #15, closed since the watcher's read, is no longer ready.
  const ready = (number: number, priority: string | null, size: string | null, blockers: string[], more = {}) => ({ number, title: `T${number}`, priority, size, ...more, blockers });
  const spec = { labels: ['cl:p1', 'area:ui'], assignees: ['ada'], risk: 'medium', goal: 'Ship it.', done: ['It ships.'] };
  const bare = { labels: [], assignees: [], risk: null, goal: null, done: [] };
  writeFileSync(join(state, 'ready.json'), JSON.stringify({ 'o/r': { repo: 'o/r', read: '2026-12-09T09:00:02.000Z', issues: [ready(13, 'cl:p1', 'M', ['#14', 'x/y#2'], spec), ready(14, null, null, [], bare), ready(15, null, null, [], bare)] } }));
  // The guard's action log: counted per day within --since (24h, so from yesterday's day), newest first.
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const action = (action: string) => `${JSON.stringify({ at: '', action, kind: 'gh issue comment', refused: false, command: 'gh issue comment 1' })}\n`;
  writeFileSync(join(state, `actions-${day(3)}.jsonl`), action('unclassified'));
  writeFileSync(join(state, `actions-${day(1)}.jsonl`), action('unclassified'));
  writeFileSync(join(state, `actions-${day(0)}.jsonl`), action('unclassified') + action('merge') + action('unclassified'));
  writeFileSync(join(state, 'watcher.json'), JSON.stringify({ ended: '2026-12-09T08:00:00.000Z error ended: signal SIGTERM', scopes: [{ name: 'host', maxOpenPullRequests: 20, workers: 2, open: 3, starting: 1 }, { name: 'repo o/r', maxWorkers: 2, maxOpenPullRequests: 5, workers: 2, open: 3, starting: 1 }] }));

  const out = run('overview', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stderr, /not read/);
  const o = JSON.parse(out.stdout);
  assert.deepEqual([o.health.running, o.health.ended, o.health.sessionProvider, o.health.maxWorkers], [false, '2026-12-09T08:00:00.000Z error ended: signal SIGTERM', 'plain', 'auto']);
  assert.deepEqual(o.inProgress.map((j: { kind: unknown; numbers: unknown; titles: unknown; status: unknown }) => [j.kind, j.numbers, j.titles, j.status]), [['worker', [7], ['Seven'], 'running'], ['follow-up', [3], ['Three'], 'needs-you']]);
  assert.deepEqual(o.pullRequests.map((p: { number: unknown; createdAt: unknown; checks: unknown; mergeState: unknown; review: unknown; followUps: unknown; needsOwner: unknown; capped: unknown; cap: unknown; watcher: unknown }) => [p.number, p.createdAt, p.checks, p.mergeState, p.review, p.followUps, p.needsOwner, p.capped, p.cap, p.watcher]), [
    [3, '2026-01-01T00:00:00Z', 'failure', 'blocked', 'changes_requested', 2, 'cl:needs-human: 6 follow-ups ran and still a failed check', false, null, 'skip: it waits for the owner (cl:needs-human)'],
    [4, '2026-01-01T00:00:00Z', 'failure', 'blocked', null, 0, null, false, null, 'wait: merge is off'],
    [6, '2026-01-01T00:00:00Z', 'pending', 'blocked', null, 0, 'worker f2 stopped at its cap', true, 'outputTokens', null],
  ]);
  assert.deepEqual(o.pullRequests.map((p: { botChecks: unknown }) => p.botChecks), [[], [], ['CodeRabbit']]);
  assert.deepEqual(o.merged.map((p: { url: unknown }) => p.url), ['https://github.com/o/r/pull/2']);
  assert.deepEqual(o.actions, { days: [{ day: day(0), counts: { unclassified: 2, merge: 1 } }, { day: day(1), counts: { unclassified: 1 } }] });
  assert.deepEqual(o.held.map((h: { at: unknown; reason: unknown }) => [h.at, h.reason]), [
    ['o/r#12', 'not picked: blocked by #6'],
    ['o/r ready issues', 'held: host: ceiling 2'],
    ['o/r main', 'red at abc1234, merges held, adopted #10 as the fix'],
  ]);
  assert.deepEqual(o.ready, [{ repo: 'o/r', read: '2026-12-09T09:00:02.000Z', issues: [
    { number: 13, title: 'T13', priority: 'cl:p1', size: 'M', ...spec, hold: false, blockers: ['#14', 'x/y#2'], blocks: 0, blocking: [] },
    { number: 14, title: 'T14', priority: null, size: null, ...bare, hold: false, blockers: [], blocks: 2, blocking: ['#16', 'x/y#17'] },
  ] }]);

  writeFileSync(join(state, 'order.json'), JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ class: 'ready', source: 'label', repo: 'o/r', number: 20 + i, issue: `o/r#${20 + i}`, title: 'T', priority: 'normal', held: null }))));
  assert.deepEqual(JSON.parse(run('overview', '--json').stdout).next.map((r: { number: unknown }) => r.number), [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);

  const text = run('overview');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^o\/r#3 .* 2 .* https:\/\/github\.com\/o\/r\/pull\/3\n  cl:needs-human: 6 follow-ups ran and still a failed check\n/m);
  assert.match(text.stdout, /^o\/r#4 .* A title long enough[^.]*\.\.\. /m);
  // A detail line is printed whole, however long.
  writeFileSync(join(state, 'owner.json'), JSON.stringify({ 'o/r#3': { reason: `cl:needs-human: ${'long reason '.repeat(10)}end`, cap: null } }));
  assert.ok(run('overview').stdout.includes(`\n  cl:needs-human: ${'long reason '.repeat(10)}end\n`));
  assert.match(text.stdout, /^  worker f2 stopped at its cap; to go on: cedarloom cap o\/r#6 <x2\|unlimited>$/m);
  assert.match(text.stdout, /^host +2\/auto +3\+1\/20\nrepo o\/r +2\/2 +3\+1\/5$/m);
  assert.match(text.stdout, /^o\/r +2 +1 +.+ ago$/m);
  for (const line of text.stdout.split('\n')) assert.ok(line.replace(/ *(https:\/\/\S+|URL)$/, '').length <= 80, line);
});

test('cli: overview names the worktree and branch of each running job, null before its status names a worktree', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const job = (fields: object) => ({ sessionProvider: 'plain', repo: 'o/r', started: '2026-12-09T08:00:00.000Z', ...fields });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([job({ job: 'b1', issue: 7, branch: 'feat/7-x', worktree: '/work/o-r/feat-7-x' }), job({ job: 'f1', pr: 3, followUp: true, branch: 'fix/3-y' })]));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const o = JSON.parse(cli.env({ PATH: `${bin}:/usr/bin:/bin` })('overview', '--json').stdout);
  assert.deepEqual(o.inProgress.map((j: { job: unknown; branch: unknown; worktree: unknown }) => [j.job, j.branch, j.worktree]), [['b1', 'feat/7-x', '/work/o-r/feat-7-x'], ['f1', 'fix/3-y', null]]);
});

test('cli: overview shows permissions: the provider\'s app in health when the session provider has permissionMode false', () => {
  const { home, cli } = setup(JSON.stringify({ session: 'orca', watch: { repos: {} } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '{"data":{"viewer":{"login":"me"},"open":{"issueCount":0,"nodes":[]},"merged":{"issueCount":0,"nodes":[]}}}'\n`, { mode: 0o755 });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const json = run('overview', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).health.permissions, "the provider's app");
  const text = run('overview');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^permissions: the provider's app$/m);
});

test('cli: overview waits: --json sums the waits by cause of the tasks that ended within --since', () => {
  const { home, cli } = setup('{}\n');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const end = (issue: number, pr: number, start: string, exitAt: string, limit: number) => ({ event: 'ended', at: exitAt, repo: 'o/r', issue, pr, job: `b${issue}`, kind: 'build', start, exitAt, active: 60, waits: { owner: 0, limit, unwatched: 0, ci: 0 }, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', tokens: 'unreadable', sessions: 'unreadable', calls: null });
  const closed = (issue: number, pr: number, at: string, ci: { start: string; end: string }) => ({ event: 'closed', at, repo: 'o/r', issue, pr, state: 'merged', pushed: ci.start, opened: ci.start, ci: [{ ...ci, result: 'green' }], reviews: [], questions: 0, owner: [] });
  writeFileSync(join(state, 'tasks.jsonl'), [
    // Ended 2 hours ago: queued 2 hours, a usage limit of 30 minutes, CI 1 hour.
    { event: 'queued', at: ago(10), repo: 'o/r', issue: 1, pr: null },
    { event: 'claimed', at: ago(8), repo: 'o/r', issue: 1, pr: null },
    end(1, 11, ago(8), ago(4), 30),
    closed(1, 11, ago(2), { start: ago(4), end: ago(3) }),
    // Ended 3 days ago, and one still open: neither counts.
    { event: 'queued', at: ago(90), repo: 'o/r', issue: 2, pr: null },
    { event: 'claimed', at: ago(80), repo: 'o/r', issue: 2, pr: null },
    end(2, 12, ago(80), ago(76), 60),
    closed(2, 12, ago(72), { start: ago(76), end: ago(73) }),
    { event: 'queued', at: ago(9), repo: 'o/r', issue: 3, pr: null },
    { event: 'claimed', at: ago(5), repo: 'o/r', issue: 3, pr: null },
    // Left the queue an hour ago without a start: its 300 hours there are no wait of a task.
    { event: 'queued', at: ago(301), repo: 'o/r', issue: 4, pr: null },
    { event: 'dequeued', at: ago(1), repo: 'o/r', issue: 4, pr: null, state: 'stopped', closedBy: null },
  ].map((e) => JSON.stringify(e)).join('\n'));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '${JSON.stringify({ data: { viewer: { login: 'me' }, open: { issueCount: 0, nodes: [] }, merged: { issueCount: 0, nodes: [] } } })}'\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('overview', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).waits, { queue: 2, owner: 0, ci: 1, limit: 0.5 });
});

test('cli: overview takes the poll\'s list that names no author of a check unless the author could change a row', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  // A commit status as gh pr list gives it: without who wrote it.
  const status = (conclusion: string) => ({ name: 'CodeRabbit', workflow: null, state: 'completed', conclusion, runId: null, startedAt: '', completedAt: '', url: '', by: null });
  const listed = (title: string, conclusion: string) => openPr('o/r', 1, 'BLOCKED', { title, checks: [ranCheck('o/r', 1), status(conclusion)] });
  const poll = (conclusion: string) => writeFileSync(join(state, 'pulls.json'), JSON.stringify({ repos: { 'o/r': { polled: new Date().toISOString(), merge: false, sensitivePaths: [], ownerPaths: {}, reviewBots: ['coderabbitai[bot]'] } }, pulls: { 'o/r#1': listed('From the poll', conclusion) } }));
  fakeHost(home, hostAnswer, { open: { 'o/r': [listed('From the host', 'SUCCESS')] } });
  const titles = () => JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('overview', '--json').stdout).pullRequests.map((p: { title: unknown }) => p.title);
  poll('SUCCESS');
  assert.deepEqual(titles(), ['From the poll']);
  poll('FAILURE');
  assert.deepEqual(titles(), ['From the host']);
});
