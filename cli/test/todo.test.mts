import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fakeApp, fakeHost, type HostData, hostAnswer, openPr, ranCheck, setup, teamConfig } from './fixtures.mts';

// The polled entry's built-in owner-only kinds, each asking.
const OWNED = Object.fromEntries(['ciPaths', 'hookPaths', 'gatePaths', 'trustPaths', 'providerPaths', 'supplyChainPaths'].map((kind) => [kind, { asks: true, allow: [], block: [] }]));

test('cli: todo lists the open owner steps, and its script checks each again, asks, reports a failure, goes on and leaves merges to cedarloom merge', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  // A check that failed and passed on its rerun is green; a newer failed run a fork pull request started at the same commit (run 13) does not count.
  const checks = [ranCheck('o/r', 11, 'FAILURE', '2026-01-01T00:00:00Z'), ranCheck('o/r', 12, 'SUCCESS', '2026-01-01T01:00:00Z'), ranCheck('o/r', 13, 'FAILURE', '2026-01-01T02:00:00Z')];
  // Pull request 3, from a fork without cl:needs-human, is a merge step for cedarloom merge.
  const open = [openPr('o/r', 1, 'CLEAN', { checks }), openPr('o/r', 2, 'DIRTY', { checks }), openPr('o/r', 3, 'CLEAN', { isCrossRepository: true, labels: [], checks: [ranCheck('o/r', 12)] })];
  const data = { open: { 'o/r': open }, heads: { 11: 'o/r', 12: 'o/r', 13: 'fork/r' } };
  const host = fakeHost<HostData>(home, hostAnswer, data);
  const todo = cli.env({ PATH: '/usr/bin:/bin' });
  const listed = todo('todo', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  // A merge step labelled cl:needs-human is the owner's by hand; one without it is cedarloom merge's.
  // Steps targeting an issue or pull request carry createdAt (null when host omits it); non-item steps omit createdAt.
  const listedSteps = JSON.parse(listed.stdout).steps;
  assert.deepEqual(listedSteps.map((s: { kind: unknown; target: unknown; command: unknown; page: unknown; createdAt: unknown }) => [s.kind, s.target, s.command ?? s.page, s.createdAt]), [
    ['watcher', '', ['cedarloom', 'start'], undefined],
    ['merge', 'o/r#1', 'https://github.com/o/r/pull/1', '2026-01-01T00:00:00Z'],
    ['merge', 'o/r#3', ['cedarloom', 'merge'], '2026-01-01T00:00:00Z'],
    ['needs-human', 'o/r#2', 'https://github.com/o/r/pull/2', '2026-01-01T00:00:00Z'],
  ]);

  // status counts them; the status line prints its counts, and without counts it prints none and starts a status that writes them.
  const order = join(home, 'state', 'cedarloom', 'watcher', 'order.json');
  mkdirSync(dirname(order), { recursive: true });
  const start = (repo: string, number: number, held: string | null) => ({ class: 'issue', source: 'queue', repo, number, issue: `${repo}#${number}`, title: 't', priority: 'normal', held });
  writeFileSync(order, JSON.stringify([start('o/r', 4, null), start('o/r', 5, 'the worker cap')]));
  // The watcher's note of a red default branch (its commit, failed check and adopted fix) is on the line too.
  writeFileSync(join(dirname(order), 'notes.json'), JSON.stringify([{ at: '2026-12-09T09:00:00Z', key: 'o/r main', text: 'red at abc1234 (ci / unit), merges held, adopted #3 as the fix', hold: 'merges' }]));
  const line = 'cedarloom: 0 running, 4 owner steps, next o/r#5 | red o/r main: red at abc1234 (ci / unit), merges held, adopted #3 as the fix\n';
  const status = todo('status');
  assert.equal(status.stdout.split('\n')[0], line.trim(), status.stderr);
  assert.equal(todo('statusline').stdout, line);
  const counts = join(dirname(order), 'status-line.json');
  rmSync(counts);
  assert.equal(todo('statusline').stdout, '');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (const end = Date.now() + 60_000; Date.now() < end && !readFileSync(counts, 'utf8');) Atomics.wait(pause, 0, 0, 200);
  assert.equal(todo('statusline').stdout, line);
  // Counts older than 5 minutes are read again, also with the watcher stopped; a step not read leaves the earlier counts.
  const ago = new Date(Date.now() - 10 * 60_000), read = () => JSON.parse(readFileSync(counts, 'utf8'));
  const age = () => { writeFileSync(counts, JSON.stringify({ ...read(), at: ago.toISOString() })); utimesSync(counts, ago, ago); };
  age();
  assert.equal(todo('statusline').stdout, line);
  for (const end = Date.now() + 30_000; Date.now() < end && read().at === ago.toISOString();) Atomics.wait(pause, 0, 0, 200);
  assert.notEqual(read().at, ago.toISOString());
  age();
  host.host({ ...data, offline: true });
  assert.equal(todo('status', '--refresh').status, 1);
  assert.equal(todo('statusline').stdout, line);

  // Logged out when the script is written: the login is a step by hand, with its page; no to the watcher's start. The script merges
  // nothing, and the steps to take by hand follow.
  host.host({ ...data, loggedOut: true });
  const file = join(home, 'todo.sh');
  assert.equal(todo('todo', '--script', file).status, 0);
  const bash = (input: string) => spawnSync('bash', [file], { env: { PATH: '/usr/bin:/bin', CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state') }, input, encoding: 'utf8' });
  // A second yes would run a merge step the script must not hold.
  const first = bash('n\ny\n');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^login : .*gh auth login \(by hand: https:\/\/github\.com\/CedarLoom\/cedarloom\/blob\/main\/docs\/providers\/index\.md#support\)$/m);
  assert.ok(first.stdout.includes('https://github.com/o/r/pull/1)'), first.stdout);
  assert.ok(first.stdout.trimEnd().endsWith('https://github.com/o/r/pull/2)'), first.stdout);
  assert.ok(!host.calls().some(([, operation]) => operation === 'mergePullRequest'));

  // No step can be checked: the script names each, goes on to the next and fails.
  host.host({ ...data, offline: true });
  const offline = bash('n\n');
  assert.equal(offline.status, 1, offline.stdout);
  assert.match(offline.stdout, /^FAILED merge o\/r#1: not checked\n(.*\n)*FAILED needs-human o\/r#2: not checked$/m);

  // Logged in, merged and closed by now: the login and the steps by hand are not printed.
  host.host({ ...data, state: { 'o/r#1': 'MERGED', 'o/r#2': 'CLOSED' } });
  const second = bash('n\n');
  assert.equal(second.status, 0, second.stdout);
  assert.ok(!/^login /m.test(second.stdout), second.stdout);
  assert.ok(!second.stdout.includes('pull/'), second.stdout);
});

test('cli: todo lists owner issues: each open needs-human or decision issue of a watched repository but a deferred one, with its page', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/b': { path: '/tmp/o-b' }, 'o/a': { path: '/tmp/o-a' } } } }));
  const issue = (repo: string, number: number, title: string, labels: string[], state = 'OPEN', createdAt = `2026-01-0${number}T00:00:00Z`) => ({ number, title, state, body: '', url: `https://github.com/${repo}/issues/${number}`, labels: labels.map((name: string) => ({ name })), createdAt, updatedAt: '', closedAt: null });
  fakeHost(home, hostAnswer, {
    issues: { 'o/a': { 'cl:needs-decision': [{ ...issue('o/a', 2, 'Which name?', ['cl:needs-decision']), createdAt: undefined }, issue('o/a', 3, 'Later', ['cl:needs-decision', 'cl:deferred'])] }, 'o/b': { 'cl:needs-human': [issue('o/b', 5, 'Pick a plan', ['cl:needs-human', 'bug'])] } },
    items: { 'o/a#2': issue('o/a', 2, 'Which name?', ['cl:needs-decision'], 'CLOSED') },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const steps = JSON.parse(run('todo', '--json').stdout).steps.filter((s: { kind: string }) => s.kind === 'owner-issue');
  assert.deepEqual(steps, [
    { kind: 'owner-issue', target: 'o/b#5', reason: 'labelled cl:needs-human: Pick a plan', page: 'https://github.com/o/b/issues/5', createdAt: '2026-01-05T00:00:00Z' },
    { kind: 'owner-issue', target: 'o/a#2', reason: 'labelled cl:needs-decision: Which name?', page: 'https://github.com/o/a/issues/2', createdAt: null },
  ]);
  // The script's check reads the issue again: closed since, it is done.
  assert.equal(run('todo', '--check', 'owner-issue', 'o/a#2').stdout.trim(), 'done: no longer open');
});

test('cli: todo takes a pull request as mergeable where only a review bot\'s own check is not green, as the watcher merges it', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const status = (name: string, by: string, conclusion: string | null = 'FAILURE') => ({ name, workflow: null, state: conclusion ? 'completed' : 'pending', conclusion, runId: null, startedAt: '2026-01-01T00:00:00Z', completedAt: '', url: '', by });
  const bot = status('CodeRabbit', 'app/coderabbitai', null), ci = ranCheck('o/r', 1), red = ranCheck('o/r', 1, 'FAILURE');
  const open = [
    openPr('o/r', 9, 'UNSTABLE', { checks: [ci, bot] }),
    openPr('o/r', 8, 'UNSTABLE', { checks: [ci, status('CodeRabbit', 'app/coderabbitai')] }),
    openPr('o/r', 7, 'CLEAN', { checks: [ci, bot] }),
    openPr('o/r', 6, 'UNSTABLE', { checks: [red, bot] }),
    openPr('o/r', 5, 'UNSTABLE', { checks: [ci, bot, status('deploy', 'app/vercel')] }),
    openPr('o/r', 4, 'UNSTABLE', { checks: [ci, status('CodeRabbit', 'someone')] }),
    openPr('o/r', 3, 'UNSTABLE', { checks: [ci] }),
    openPr('o/r', 2, 'DIRTY', { checks: [ci, bot] }),
  ];
  fakeHost<HostData>(home, hostAnswer, { open: { 'o/r': open }, heads: { 1: 'o/r' } });
  // The poll's list names no author of a check.
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: { 'o/r': { polled: new Date().toISOString(), merge: true, sensitivePaths: [], ownerPaths: OWNED, reviewBots: ['coderabbitai[bot]'] } },
    pulls: Object.fromEntries(open.map((pr) => [`o/r#${pr.number}`, { ...pr, files: [], changedFiles: 0, checks: pr.checks.map((c) => ({ ...c, by: null })) }])),
  }));
  for (const args of [[], ['--refresh']]) {
    const steps = JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json', ...args).stdout).steps.filter((s: { target: string }) => s.target);
    assert.deepEqual(steps.map((s: { kind: string; target: string }) => `${s.kind} ${s.target}`), ['merge o/r#9', 'merge o/r#8', 'merge o/r#7', 'needs-human o/r#6', 'needs-human o/r#5', 'needs-human o/r#4', 'needs-human o/r#3', 'needs-human o/r#2'], args.join(' '));
  }
});

test('cli: todo names the branch rules a blocked needs-human pull request breaks, as the check script finds them', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  fakeHost(home, hostAnswer, { open: { 'o/r': [openPr('o/r', 1, 'BLOCKED'), openPr('o/r', 2, 'BLOCKED')] }, heads: { 1: 'o/r', 2: 'o/r' } });
  // The watcher's scripts, with another check script: it reads #1 and fails at #2.
  const watcher = join(home, 'host', 'packages', 'watcher'), real = realpathSync(watcher);
  rmSync(watcher);
  mkdirSync(join(watcher, 'src'), { recursive: true });
  for (const entry of readdirSync(real)) if (entry !== 'src') symlinkSync(join(real, entry), join(watcher, entry));
  for (const entry of readdirSync(join(real, 'src'))) if (entry !== 'branch-check.mts') symlinkSync(join(real, 'src', entry), join(watcher, 'src', entry));
  writeFileSync(join(watcher, 'src', 'branch-check.mts'), "if (process.argv[2] === '2') { console.error('gh: Bad Gateway (HTTP 502)'); process.exitCode = 2; } else { console.log(JSON.stringify({ violations: [{ rule: 'approvals', at: 'reviews', text: '0 of 1', by: 'owner' }], unchecked: ['classic branch protection of main: not readable'] })); process.exitCode = 1; }\n");
  const listed = cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json');
  const reasons = JSON.parse(listed.stdout).steps.filter((s: { kind: string }) => s.kind === 'needs-human').map((s: { reason: unknown }) => s.reason).sort();
  assert.deepEqual(reasons, ['labelled cl:needs-human: blocked, its branch rules not read: gh: Bad Gateway (HTTP 502)', 'labelled cl:needs-human: blocked: approvals: reviews: 0 of 1; not checked: classic branch protection of main: not readable']);
  // The read that failed makes the answer incomplete.
  assert.equal(listed.status, 1);
  assert.match(listed.stderr, /^warning: o\/r#2: its branch rules not read: gh: Bad Gateway \(HTTP 502\)$/m);
});

test('cli: todo names a host the user config\'s agents name, with its CLI, that lacks the plugin at this version', () => {
  const { home, cli } = setup(JSON.stringify({ agents: ['claude', 'codex'] }));
  fakeHost(home, hostAnswer, {});
  const bin = join(home, 'host-bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const steps = JSON.parse(cli.env({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: join(home, 'codex-home') })('todo', '--json').stdout).steps.filter((s: { kind: string }) => s.kind === 'host-plugin');
  assert.deepEqual(steps.map((s: { target: unknown; command: unknown }) => [s.target, s.command]), [['codex', ['cedarloom', 'update']]]);
});

test('cli: todo keeps each run\'s head repository in run-heads.json, so a run the host answers once still counts as the repository\'s own', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const host = fakeHost<HostData>(home, hostAnswer, { open: { 'o/r': [openPr('o/r', 21, 'CLEAN')] }, heads: { 21: 'o/r' } });
  const merges = () => JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json').stdout).steps.filter((s: { kind: string }) => s.kind === 'merge').map((s: { target: unknown }) => s.target);
  assert.deepEqual(merges(), ['o/r#21']);
  // The host answers the run no more: run-heads.json still names its head repository.
  host.host({ open: { 'o/r': [openPr('o/r', 21, 'CLEAN')] }, heads: {} });
  assert.deepEqual(merges(), ['o/r#21']);
});

test('cli: push-only todo lists the watcher\'s note of a failed push-only run once, with its workflow name and run link, until the watcher clears it', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  fakeHost(home, hostAnswer);
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const notes = (hold: string | null, text: string) => writeFileSync(join(state, 'notes.json'), JSON.stringify([{ at: '2026-12-14T06:20:00.000Z', key: 'o/r main push-only', text, hold }]));
  notes('owner', 'failed at caf2ab7, merges go on: Release https://github.com/o/r/actions/runs/7');
  const todo = cli.env({ PATH: '/usr/bin:/bin' });
  const owner = () => JSON.parse(todo('todo', '--json').stdout).steps.filter((s: { kind: string }) => s.kind === 'owner').map((s: { target: unknown; reason: unknown; page: unknown }) => [s.target, s.reason, s.page]);
  assert.deepEqual(owner(), [['o/r main push-only', 'failed at caf2ab7, merges go on: Release https://github.com/o/r/actions/runs/7', 'https://github.com/o/r/actions/runs/7']]);
  notes('owner', 'failed at caf2ab7, merges go on: Release http://[::1]:3000/o/r/job(main)/7');
  assert.equal(owner()[0][2], 'http://[::1]:3000/o/r/job(main)/7');
  notes(null, 'none failed at b643505');
  assert.deepEqual(owner(), []);
  assert.equal(todo('todo', '--check', 'owner', 'o/r main push-only').stdout, 'done: no longer open\n');
});

test('cli: todo gives a used-up red fix the checks page, not a link in its worker\'s words, a pull request the trigger pull-requests leaves to you its own page, not a link in a check\'s name, as a failed step on one does, and an unread config file the page on the config', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  fakeHost(home, hostAnswer);
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const at = '2026-12-14T06:20:00.000Z', hold = 'owner';
  writeFileSync(join(state, 'notes.json'), JSON.stringify([
    { at, hold, key: 'o/r main red fix', text: 'red at caf2ab7: its build worker found no cause in the code: npm is down <https://status.example.com>. Fix it yourself: https://github.com/o/r/commit/caf2ab7/checks' },
    { at, hold, key: 'o/r#7', text: 'waits for you at https://github.com/o/r/pull/7 (the trigger pull-requests is off (user)), no worker starts: CI red: https://evil.example.com' },
    { at, hold, key: 'o/r#8', text: 'step failed at https://github.com/o/r/pull/8 (HTTP 500: see https://status.example.com)' },
    { at, hold, key: '/home/me/cedarloom.json', text: 'notify.heartbeat: must be a ping URL, as https://hc-ping.com/<uuid>' },
  ]));
  const { steps } = JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json').stdout);
  assert.deepEqual(steps.filter((s: { kind: string }) => s.kind === 'owner').map((s: { target: string; page: string }) => [s.target, s.page]), [
    ['o/r main red fix', 'https://github.com/o/r/commit/caf2ab7/checks'],
    ['o/r#7', 'https://github.com/o/r/pull/7'],
    ['o/r#8', 'https://github.com/o/r/pull/8'],
    ['/home/me/cedarloom.json', 'https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md'],
  ]);
});

test('cli: todo names a hold that comes back after the label\'s removal, with the sensitive paths of the pull request', () => {
  const { home, cli } = setup(JSON.stringify({ autonomy: { level: 'low' }, sensitivePaths: ['secret'], watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  // A built-in path, a nested owner-only name and the config's sensitivePaths hold; the last of four is counted. A fork the watcher never
  // merges keeps no label coming back.
  fakeHost(home, hostAnswer, { open: { 'o/r': [
    openPr('o/r', 1, 'CLEAN', { paths: ['src/a.ts', '.github/workflows/ci.yml', 'cedarloom.json', 'secret/key', 'web/.claude/settings.json'] }),
    openPr('o/r', 2, 'DIRTY', { paths: ['.devcontainer/devcontainer.json'] }),
    openPr('o/r', 3, 'DIRTY', { paths: ['src/b.ts'] }),
    openPr('o/r', 4, 'DIRTY', { paths: ['cedarloom.json'], isCrossRepository: true }),
  ] }, heads: { 1: 'o/r', 2: 'o/r', 3: 'o/r', 4: 'o/r' } });
  const listed = cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).steps.filter((s: { target: unknown }) => s.target).map((s: { kind: unknown; target: unknown; reason: unknown; sensitive: unknown }) => [s.kind, s.target, s.reason, s.sensitive]), [
    ['merge', 'o/r#1', 'green and clean, labelled cl:needs-human; comes back after removal: changes .github/workflows/ci.yml, cedarloom.json, secret/key and 1 more; merge or close it yourself: https://github.com/o/r/pull/1', ['.github/workflows/ci.yml', 'cedarloom.json', 'secret/key', 'web/.claude/settings.json']],
    ['needs-human', 'o/r#2', 'labelled cl:needs-human: a merge conflict; comes back after removal: changes .devcontainer/devcontainer.json; merge or close it yourself', ['.devcontainer/devcontainer.json']],
    ['needs-human', 'o/r#3', 'labelled cl:needs-human: a merge conflict', undefined],
    ['needs-human', 'o/r#4', 'labelled cl:needs-human: a merge conflict', undefined],
  ]);
});

test('cli: todo says that the changed files of a polled pull request are not read, not that it changes none', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher'), polled = new Date().toISOString();
  mkdirSync(state, { recursive: true });
  // The rows of a provider whose list of open pull requests gives no files, and one that changes none.
  const { paths: _, ...row } = openPr('o/r', 1, 'DIRTY');
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: { 'o/r': { polled, merge: true, sensitivePaths: [], ownerPaths: OWNED } },
    pulls: { 'o/r#1': row, 'o/r#2': { ...row, number: 2, files: [], changedFiles: 0 } },
  }));
  fakeHost<HostData>(home, hostAnswer, { heads: { 1: 'o/r' } });
  const { steps } = JSON.parse(cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json').stdout);
  assert.deepEqual(steps.filter((s: { target: string }) => s.target).map((s: { target: string; reason: string }) => [s.target, s.reason]), [
    ['o/r#2', 'labelled cl:needs-human: a merge conflict'],
    ['o/r#1', 'labelled cl:needs-human: a merge conflict; its changed files are not read: the label may come back after removal'],
  ]);
});

test('cli: todo lists steps from the watched pull requests in a fresh pulls.json with a host that fails every call, and --refresh or older entries read the host', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' }, 'o/idle': { path: '/tmp/o-idle' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const now = new Date().toISOString();
  const polledPr = (n: number, mergeStateStatus: string, labels: string[], extra = {}) => ({
    number: n, url: `https://github.com/o/r/pull/${n}`, title: `p${n}`, author: { login: 'me' },
    headRefName: `b-${n}`, headRefOid: `sha${n}`, baseRefName: 'main', isDraft: false, isCrossRepository: false,
    labels: labels.map((name: string) => ({ name })), mergeable: 'MERGEABLE', mergeStateStatus, reviewDecision: '',
    checks: [{ name: 'ci', workflow: 'w', state: 'completed', conclusion: 'SUCCESS', runId: 21, startedAt: '2026-12-14T00:00:00Z', completedAt: '', url: 'https://github.com/o/r/actions/runs/21/job/1' }],
    createdAt: '2026-12-14T00:00:00Z', updatedAt: '2026-12-14T00:05:00Z', files: [], changedFiles: 0, ...extra,
  });
  writeFileSync(join(state, 'run-heads.json'), JSON.stringify({ 21: { repo: 'o/r', at: now } }));
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: {
      'o/r': { polled: now, merge: false, sensitivePaths: [], ownerPaths: OWNED },
      'o/idle': { polled: now, merge: true, sensitivePaths: [], ownerPaths: OWNED },
    },
    pulls: {
      'o/r#1': polledPr(1, 'CLEAN', ['cl:needs-human']),
      'o/r#2': polledPr(2, 'DIRTY', ['cl:needs-human']),
      'o/r#3': polledPr(3, 'CLEAN', []),
    },
  }));
  const data = { open: { 'o/r': [openPr('o/r', 9, 'CLEAN', { checks: [ranCheck('o/r', 21)] })] }, heads: { 21: 'o/r' } };
  const host = fakeHost<HostData>(home, hostAnswer, { ...data, offline: true });
  const todo = cli.env({ PATH: '/usr/bin:/bin' });
  const offline = JSON.parse(todo('todo', '--json').stdout).steps.filter((s: { target: unknown }) => s.target);
  assert.deepEqual(offline.map((s: { kind: unknown; target: unknown; command: unknown; page: unknown }) => [s.kind, s.target, s.command ?? s.page]), [
    ['merge', 'o/r#3', ['cedarloom', 'merge']],
    ['merge', 'o/r#1', 'https://github.com/o/r/pull/1'],
    ['needs-human', 'o/r#2', 'https://github.com/o/r/pull/2'],
  ]);

  // --refresh ignores fresh pulls.json and reads the host; an entry older than two polls reads the host without --refresh.
  host.host(data);
  const refreshed = JSON.parse(todo('todo', '--json', '--refresh').stdout).steps.filter((s: { target: unknown }) => s.target);
  assert.deepEqual(refreshed.map((s: { kind: unknown; target: unknown }) => [s.kind, s.target]), [['merge', 'o/r#9']]);

  const stale = new Date(Date.now() - 7 * 60_000).toISOString();
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: { 'o/r': { polled: stale, merge: false, sensitivePaths: [], ownerPaths: OWNED }, 'o/idle': { polled: now, merge: true, sensitivePaths: [], ownerPaths: OWNED } },
    pulls: { 'o/r#1': polledPr(1, 'CLEAN', ['cl:needs-human']) },
  }));
  const aged = JSON.parse(todo('todo', '--json').stdout).steps.filter((s: { target: unknown }) => s.target);
  assert.deepEqual(aged.map((s: { kind: unknown; target: unknown }) => [s.kind, s.target]), [['merge', 'o/r#9']]);

  // A fresh entry without its checks is no clean pull request without checks: its repository reads the host.
  const unchecked = { ...polledPr(1, 'CLEAN', ['cl:needs-human']), checks: undefined };
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({
    repos: { 'o/r': { polled: now, merge: false, sensitivePaths: [], ownerPaths: OWNED }, 'o/idle': { polled: now, merge: true, sensitivePaths: [], ownerPaths: OWNED } },
    pulls: { 'o/r#1': unchecked },
  }));
  const live = JSON.parse(todo('todo', '--json').stdout).steps.filter((s: { target: unknown }) => s.target);
  assert.deepEqual(live.map((s: { kind: unknown; target: unknown }) => [s.kind, s.target]), [['merge', 'o/r#9']]);
});

test('cli: todo --json attaches structured question metadata via question.mts open for owner-issue and green needs-human merge PRs, while plain todo skips questionRead', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const issue = { number: 5, title: 'Pick a plan', state: 'OPEN', body: '', url: 'https://github.com/o/r/issues/5', labels: [{ name: 'cl:needs-human' }], createdAt: '2026-01-05T00:00:00Z', updatedAt: '', closedAt: null };
  const decision = { ...issue, number: 6, url: 'https://github.com/o/r/issues/6', labels: [{ name: 'cl:needs-decision' }] };
  const inWords = { ...issue, number: 7, url: 'https://github.com/o/r/issues/7' };
  const pr = openPr('o/r', 9, 'CLEAN');
  const makeQuestionRead = (kind: string, id: string, n: number) => ({
    repo: 'o/r',
    kind,
    state: 'OPEN',
    labels: ['cl:needs-human'],
    viewer: 'me',
    viewerPermission: 'ADMIN',
    needsHuman: { label: 'cl:needs-human', labelled: '2026-01-05T00:00:00Z', unlabelled: null },
    issue: { id: `I_${n}`, url: `https://github.com/o/r/issues/${n}`, author: 'me', body: 'hi', at: '2026-01-05T00:00:00Z' },
    comments: [{
      id,
      url: `https://github.com/o/r/issues/${n}#issuecomment-1`,
      author: 'me',
      body: 'CedarLoom follow-up question:\n\n> Ship it?\n\n- **A:** Ship now (Recommended)\n- **B:** Wait\n\n**Recommended (A):** Checks passed\n\n<!-- cedarloom: agent -->',
      at: '2026-01-05T00:01:00Z',
    }],
    reviews: [],
  });
  // A worker that waits posts its own words, without options.
  const asked = makeQuestionRead('Issue', 'IC_issue7', 7);
  const waiting = { ...asked, comments: asked.comments.map((c) => ({ ...c, body: 'CedarLoom follow-up question:\n\n> Which week start?\n\n<!-- cedarloom: agent -->' })) };
  fakeHost(home, hostAnswer, {
    open: { 'o/r': [pr] },
    heads: { 9: 'o/r' },
    issues: { 'o/r': { 'cl:needs-human': [issue, inWords], 'cl:needs-decision': [decision] } },
    questions: { 'o/r#5': makeQuestionRead('Issue', 'IC_issue5', 5), 'o/r#6': makeQuestionRead('Issue', 'IC_issue6', 6), 'o/r#7': waiting, 'o/r#9': makeQuestionRead('PullRequest', 'IC_pr9', 9) },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });

  const plain = run('todo');
  assert.equal(plain.status, 0, plain.stderr);
  const plainCalls = readFileSync(join(home, 'calls.log'), 'utf8');
  assert.doesNotMatch(plainCalls, /"questionRead"/);

  const json = run('todo', '--json');
  assert.equal(json.status, 0, json.stderr);
  const steps = JSON.parse(json.stdout).steps;
  const issueStep = steps.find((s: { kind: string; target: string }) => s.kind === 'owner-issue' && s.target === 'o/r#5');
  const prStep = steps.find((s: { kind: string; target: string }) => s.kind === 'merge' && s.target === 'o/r#9');
  // A question asked after its label sets the step's time; a decision issue has its label's time and no question to answer by letter.
  assert.equal(issueStep?.at, '2026-01-05T00:01:00.000Z');
  assert.equal('at' in issueStep.question, false);
  const decisionStep = steps.find((s: { target: string }) => s.target === 'o/r#6');
  assert.deepEqual([decisionStep?.at, decisionStep?.question], ['2026-01-05T00:00:00.000Z', undefined]);
  assert.equal(issueStep?.question?.id, 'IC_issue5');
  assert.equal(issueStep?.question?.text, 'Ship it?');
  assert.deepEqual(issueStep?.question?.options, [{ letter: 'A', label: 'Ship now', recommended: true }, { letter: 'B', label: 'Wait' }]);
  const wordsStep = steps.find((s: { target: string }) => s.target === 'o/r#7');
  assert.deepEqual(wordsStep?.question, { id: 'IC_issue7', text: 'Which week start?', options: [] });
  assert.equal(prStep?.question?.id, 'IC_pr9');
  assert.deepEqual(prStep?.question?.options, [{ letter: 'A', label: 'Ship now', recommended: true }, { letter: 'B', label: 'Wait' }]);
});

test('cli: todo lists the open question of an outside tracker\'s issue with its text, by the labels of the repository providers.issueMap maps it to, and checks it again by its KEY-n', () => {
  const { home, cli } = setup(JSON.stringify({ providers: { issueMap: { ENG: { issues: 'linear', repo: 'o/r' } } }, watch: { repos: { 'o/r': { path: '/tmp/o-r' } } }, repos: { 'o/r': { labels: { needsHuman: 'wait' } } } }));
  const issue = { number: 42, title: 'Pick a plan', state: 'OPEN', body: '', url: 'https://linear.app/acme/issue/ENG-42', labels: [{ name: 'wait' }], createdAt: '2026-01-05T00:00:00Z', updatedAt: '', closedAt: null };
  fakeHost(home, hostAnswer, {
    issues: { ENG: { wait: [issue] } },
    items: { 'ENG#42': issue },
    questions: { 'ENG#42': {
      repo: 'ENG', kind: 'Issue', state: 'OPEN', labels: ['wait'], viewer: 'me', viewerPermission: 'WRITE', needsHuman: { label: 'wait', labelled: '2026-01-05T00:00:00Z', unlabelled: null },
      issue: { id: issue.url, url: issue.url, author: 'other', body: '', at: '2026-01-05T00:00:00Z' }, reviews: [],
      comments: [{ id: 'c1', url: `${issue.url}#c1`, author: 'me', body: 'CedarLoom follow-up question:\n\n> Ship it?\n> Or wait?\n\n- **A:** Ship now (Recommended)\n- **B:** Wait\n\n**Recommended (A):** Checks passed\n\n<!-- cedarloom: agent -->', at: '2026-01-05T00:01:00Z' }],
    } },
  });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const { steps, reads } = JSON.parse(run('todo', '--json').stdout);
  assert.deepEqual(steps.filter((s: { kind: string }) => s.kind === 'owner-issue'), [{
    kind: 'owner-issue', target: 'ENG-42', reason: 'labelled wait: Pick a plan', page: issue.url, createdAt: issue.createdAt, at: '2026-01-05T00:01:00.000Z',
    question: { id: 'c1', text: 'Ship it?\nOr wait?', recommended: 'A', options: [{ letter: 'A', label: 'Ship now', recommended: true }, { letter: 'B', label: 'Wait' }] },
  }]);
  // A key is no repository name, which a reader of reads expects.
  assert.deepEqual(reads.map((r: { repo: string }) => r.repo), ['o/r']);
  assert.equal(run('todo', '--check', 'owner-issue', 'ENG-42').stdout, 'open: labelled wait: Pick a plan\n');
});

test('cli: todo lists by whoseWork: everyone\'s steps, or those of the login, its GitHub App and this machine\'s queue, with mine-and-shared also the questions assigned to nobody', () => {
  const issue = (number: number, author: string, ...assignees: string[]) => ({ number, title: `Q${number}`, state: 'OPEN', body: '', url: `https://github.com/o/r/issues/${number}`, labels: [{ name: 'cl:needs-decision' }], createdAt: `2026-01-${number}T00:00:00Z`, updatedAt: '', closedAt: null, author, assignees });
  const by = (n: number, login: string) => openPr('o/r', n, 'CLEAN', { author: { login } });
  for (const [whoseWork, expected] of [
    ['all', [1, 2, 3, 4, 11, 12, 13, 14, 15]],
    ['mine', [1, 3, 11, 14, 15]],
    ['mine-and-shared', [1, 3, 11, 13, 14, 15]],
  ] as const) {
    const { home, cli } = setup(teamConfig(whoseWork));
    fakeHost<HostData>(home, hostAnswer, {
      open: { 'o/r': [by(1, 'me'), by(2, 'kim'), by(3, 'app/loom'), by(4, 'app/other')] }, heads: { 1: 'o/r', 2: 'o/r', 3: 'o/r', 4: 'o/r' },
      // #13 and #14 are assigned to nobody; #15, kim's, is in the queue here.
      issues: { 'o/r': { 'cl:needs-decision': [issue(11, 'kim', 'me'), issue(12, 'me', 'kim'), issue(13, 'kim'), issue(14, 'loom[bot]'), issue(15, 'kim', 'kim')] } },
    });
    fakeApp(home, 'loom[bot]');
    const state = join(home, 'state', 'cedarloom', 'watcher');
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, 'queue.json'), '["o/r#15"]');
    const out = cli.env({ PATH: '/usr/bin:/bin' })('todo', '--json');
    assert.equal(out.status, 0, out.stderr);
    const targets = JSON.parse(out.stdout).steps.flatMap((s: { target: string }) => (s.target.startsWith('o/r#') ? [Number(s.target.slice(4))] : []));
    assert.deepEqual(targets.sort((a: number, b: number) => a - b), expected, whoseWork);
  }
});
