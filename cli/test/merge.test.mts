import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWNER_ONLY, OWNER_ONLY_NAMES } from '@cedarloom/config/policy';
import { ownerOnly } from '@cedarloom/watcher/merge-checks';
import { mergeRun, WATCHER_CODE } from '../src/commands/merge.mts';
import { CLI, fakeApp, fakeHost, type HostData, hostAnswer, openPr, setup, teamConfig } from './fixtures.mts';

test('cli: merge command merges in order and stops: the watcher\'s own code last; at a changed head, a step no longer open or a failed merge', async () => {
  const step = (target: string, watcher = false) => ({ target, head: `h-${target}`, base: 'main', watcher });
  const run = async (answer: string, state: Record<string, () => object> = {}, failing: string | null = null) => {
    const merges: string[] = [];
    const done = await mergeRun([step('o/r#1', true), step('o/r#2'), step('o/r#3')], answer, {
      reread: async (target) => ({ head: `h-${target}`, base: 'main', why: 'from a fork', unknown: false, ...state[target]?.() }),
      merge: async (s) => { merges.push(`${s.target} ${s.head}`); return s.target === failing ? 'refused' : null; },
      say: () => {},
      pause: async () => {},
    });
    return { done, merges };
  };
  assert.deepEqual(await run('all'), { done: true, merges: ['o/r#2 h-o/r#2', 'o/r#3 h-o/r#3', 'o/r#1 h-o/r#1'] });
  // The numbers count in the listed order, the watcher's own code last.
  assert.deepEqual(await run('3 1'), { done: true, merges: ['o/r#2 h-o/r#2', 'o/r#1 h-o/r#1'] });
  for (const answer of ['', 'none']) assert.deepEqual(await run(answer), { done: true, merges: [] });
  for (const answer of ['yes', '4', '1 1', 'all 1']) assert.deepEqual(await run(answer), { done: false, merges: [] });
  assert.deepEqual(await run('all', { 'o/r#3': () => ({ head: 'moved' }) }), { done: false, merges: ['o/r#2 h-o/r#2'] });
  assert.deepEqual(await run('all', { 'o/r#2': () => ({ base: 'next' }) }), { done: false, merges: [] });
  assert.deepEqual(await run('all', { 'o/r#3': () => ({ why: null }) }), { done: false, merges: ['o/r#2 h-o/r#2'] });
  assert.deepEqual(await run('all', {}, 'o/r#2'), { done: false, merges: ['o/r#2 h-o/r#2'] });
  // A merge state GitHub still computes is read again until it is known.
  let reads = 0;
  assert.deepEqual(await run('2', { 'o/r#3': () => ({ unknown: (reads += 1) < 3 }) }), { done: true, merges: ['o/r#3 h-o/r#3'] });
  assert.deepEqual(await run('2', { 'o/r#3': () => ({ unknown: true, why: null }) }), { done: false, merges: [] });
});

test("cli: the watcher's own code that decides merges, trust and the guard is owner-only by this repository's cedarloom.json, and its helpers are on none of the lists", () => {
  const { ownerPaths, sensitivePaths } = JSON.parse(readFileSync(new URL('../../cedarloom.json', import.meta.url), 'utf8')) as { ownerPaths: Record<string, { block: string[] }>; sensitivePaths: string[] };
  // An entry whose file moved away holds nothing.
  for (const path of [...Object.values(ownerPaths).flatMap((kind) => kind.block), ...sensitivePaths]) assert.ok(existsSync(new URL('../../' + path, import.meta.url)), path);
  const policy = { merge: { ownerOnlyPaths: [...OWNER_ONLY, ...Object.values(ownerPaths).flatMap((kind) => kind.block)], ownerOnlyNames: OWNER_ONLY_NAMES } };
  const watcher = ['packages/config/src/config.mts', 'packages/providers/src/call.mts'];
  assert.ok(watcher.every((file) => WATCHER_CODE.some((folder) => file.startsWith(folder))));
  const owners = [...watcher, 'packages/hosts/src/antigravity.mts', 'packages/hosts/src/claude.mts', 'packages/hosts/src/codex.mts', 'packages/hosts/src/opencode.mts', 'packages/hosts/src/agent/antigravity.mts', 'packages/hosts/src/agent/claude.mts', 'packages/hosts/src/agent/codex.mts', 'packages/hosts/src/agent/opencode.mts', 'packages/hosts/src/agent/usage.mts', 'packages/extensions/src/built-in.mts', 'packages/contracts/src/built-in.mts', 'packages/extensions/src/ext.mts', 'plugins/cedarloom/skills/workflow/scripts/threads.mts', 'plugins/cedarloom/skills/workflow/scripts/text.mts', 'packages/config/src/policy.mts', 'plugins/cedarloom/hooks/guard/guard.mts', 'plugins/cedarloom/hooks/claude-code.json', 'plugins/cedarloom/.claude-plugin/plugin.json', 'packages/watcher/src/merge/merge-before.mts', 'packages/shared/src/issue-text.mts', 'packages/shared/src/prose.mts', 'packages/watcher/src/merge-checks.mts', 'packages/config/src/merge.mts', 'packages/watcher/src/ready.mts', 'packages/shared/src/precheck.mts', 'packages/shared/src/thread.mts', 'packages/shared/src/git.mts', 'packages/config/src/grade.mts', 'packages/config/src/hook-config.mts', 'packages/guard/src/action-log.mts', 'packages/shared/src/ranks.mts', 'packages/watcher/src/log-tail.mts', 'packages/hosts/src/agent/guard-probe.mts', 'packages/contracts/src/model.mts', 'packages/providers/src/model/registry.mts', 'packages/contracts/src/tracker.mts', 'packages/providers/src/tracker/github/repository.mts', 'packages/providers/src/tracker/github/app.mts', 'packages/tracker-gitlab/src/repository.mts', 'packages/tracker-gitea/src/repository.mts', 'packages/tracker-azure/src/repository.mts', 'packages/providers/src/session/cleanup.mts', 'packages/providers/src/session/credentials.mts', 'packages/providers/src/session/origin.mts', 'packages/providers/src/session/pinned-env.mts', 'packages/providers/src/session/plain.mts', 'packages/providers/src/session/runner.mts', 'packages/providers/src/session/settings.mts', 'packages/providers/src/session/start.mts', 'packages/providers/src/session/status.mts', 'packages/providers/src/session/worker.mts', 'packages/providers/src/session/worker-files.mts', 'packages/providers/src/session/worktree.mts'];
  const others = ['packages/shared/src/order.mts', 'packages/shared/src/metrics.mts', 'packages/shared/src/log.mts', 'packages/providers/src/accounts/signed-in.mts', 'packages/providers/src/tracker/issue.mts', 'packages/providers/src/tracker/github/issues.mts', 'packages/providers/src/sandbox/srt.mts', 'packages/providers/src/notify/ntfy.mts', 'packages/providers/src/batch/extension.mts', 'packages/providers/src/model/openrouter.mts', 'packages/providers/src/tracker/repository-events.mts'];
  for (const file of [...owners, ...others]) assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), file);
  assert.deepEqual(ownerOnly(policy, [...others, ...owners], []), owners);
});

test('cli: merge refuses without a terminal before any read of GitHub', () => {
  const { home, cli } = setup(JSON.stringify({ repos: { 'o/r': { path: '/tmp/o-r' } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${home}/gh'\nexit 1\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('merge');
  assert.equal(out.status, 1, out.stderr);
  assert.ok(!existsSync(join(home, 'gh')));
});

// A module that has a pipe count as a terminal, so it can hold the answer.
const asTerminal = (home: string) => {
  const file = join(home, 'terminal.mjs');
  writeFileSync(file, 'process.stdin.isTTY = true; process.stdout.isTTY = true;\n');
  return file;
};

test('cli: merge with whoseWork mine offers the pull requests of the login and its GitHub App, and none of a teammate', () => {
  const { home, env } = setup(teamConfig('mine'));
  const by = (n: number, login: string) => openPr('o/r', n, 'CLEAN', { labels: [], author: { login } });
  fakeHost<HostData>(home, hostAnswer, { open: { 'o/r': [by(1, 'me'), by(2, 'kim'), by(3, 'app/loom')] }, heads: { 1: 'o/r', 2: 'o/r', 3: 'o/r' } });
  fakeApp(home, 'loom[bot]');
  const out = spawnSync(process.execPath, ['--import', asTerminal(home), CLI, 'merge'], { env: { ...env, PATH: '/usr/bin:/bin' }, input: 'none\n', encoding: 'utf8' });
  assert.deepEqual([...out.stdout.matchAll(/^\d+\. (\S+)/gm)].map((m) => m[1]), ['o/r#1', 'o/r#3'], out.stdout + out.stderr);
});

test('cli: merge turns auto-merge off again where the host turned it on in place of the merge, and tries once more where that fails', () => {
  const { home, env } = setup(JSON.stringify({ repos: { 'o/r': { path: '/tmp/o-r' } } }));
  const open = { 'o/r': [openPr('o/r', 1, 'CLEAN', { labels: [], autoMerge: true })] };
  const host = fakeHost<HostData>(home, hostAnswer, { open, heads: { 1: 'o/r' } });
  const terminal = asTerminal(home);
  const merge = () => {
    const before = host.calls().length;
    const out = spawnSync(process.execPath, ['--import', terminal, CLI, 'merge'], { env: { ...env, PATH: '/usr/bin:/bin' }, input: 'all\n', encoding: 'utf8' });
    assert.equal(out.status, 1, out.stderr);
    const calls = host.calls().slice(before).filter(([, operation]) => ['mergePullRequest', 'disableAutoMerge'].includes(operation)).map(([, operation, , args]) => [operation, ...args]);
    return { calls, said: out.stdout };
  };
  const merged = ['mergePullRequest', 'o/r', 1, 'abc1'], off = ['disableAutoMerge', 'o/r', 1];
  const first = merge();
  assert.deepEqual(first.calls, [merged, off]);
  assert.match(first.said, /turned off again; not merged: o\/r#1/);
  host.host({ open, heads: { 1: 'o/r' }, autoMergeStays: true });
  const second = merge();
  assert.deepEqual(second.calls, [merged, off, off]);
  assert.match(second.said, /auto-merge may be on: check https:\/\/github\.com\/o\/r\/pull\/1/);
});

// The highest risk that merges by itself in each repository, as watch list prints it.
const mergesIn = (cli: ReturnType<typeof setup>['cli']) => {
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  assert.equal(out.status, 0, out.stderr);
  return Object.fromEntries(JSON.parse(out.stdout).repos.map((r: { repo: string; merges: string }) => [r.repo, r.merges]));
};

test('cli: merge on and off set the merge row of the repository\'s entry, and say what merges there', () => {
  const { home, file, cli } = setup(JSON.stringify({ autonomy: { level: 'low' }, owners: { acme: { workMode: 'maintain' } }, repos: { 'o/none': { workMode: 'maintain', autonomy: { level: 'none' } }, 'o/tight': { workMode: 'maintain' } } }));
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: [{ nameWithOwner: 'acme/site', isArchived: false, isFork: false, viewerPermission: 'WRITE' }] }, files: { 'o/tight/cedarloom.json': '{ "autonomy": { "actions": { "merge": "ask" } } }' } });
  const merge = (...args: string[]) => { const out = cli.env({ PATH: '/usr/bin:/bin' })('merge', ...args); return [out.status, out.stdout.trim().split('\n').at(-1)]; };
  assert.deepEqual(merge('off', 'acme/site'), [0, 'acme/site merges by itself: nothing']);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).repos['acme/site'], { autonomy: { actions: { merge: 'ask' } } });
  assert.deepEqual(mergesIn(cli), { 'acme/site': 'none', 'o/none': 'none', 'o/tight': 'none' });
  // on takes the level's row, or up to medium risk where that merges nothing.
  assert.deepEqual(merge('on', 'acme/site'), [0, 'acme/site merges by itself: low risk']);
  assert.deepEqual(merge('on', 'o/none'), [0, 'o/none merges by itself: up to medium risk']);
  assert.deepEqual(merge('on', 'o/tight'), [0, 'o/tight merges by itself: nothing, as its cedarloom.json asks for every merge']);
  assert.deepEqual(mergesIn(cli), { 'acme/site': 'low', 'o/none': 'medium', 'o/tight': 'none' });
  const before = readFileSync(file, 'utf8');
  assert.equal(merge('on', 'o/typo')[0], 1);
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('cli: config migrate takes the refused key merge out and leaves what merges in each repository as it was, with merging on and off', () => {
  const watch = { owners: { acme: {}, beta: {} }, repos: { 'o/own': {}, 'o/level': { autonomy: { level: 'low' } }, 'o/plain': {} } };
  const repo = (nameWithOwner: string) => ({ nameWithOwner, isArchived: false, isFork: false, viewerPermission: 'WRITE' });
  for (const [config, merges] of [
    // On everywhere but in one repository and at one owner.
    [{ merge: true, repos: { 'acme/off': { merge: false } }, owners: { beta: { merge: false } } }, { 'acme/off': 'none', 'acme/site': 'high', 'beta/x': 'none', 'o/level': 'low', 'o/own': 'high', 'o/plain': 'high' }],
    // On in one repository and at one owner alone.
    [{ repos: { 'O/own': { merge: true }, 'beta/x': { stacks: false } }, owners: { ACME: { merge: true } } }, { 'acme/off': 'high', 'acme/site': 'high', 'beta/x': 'none', 'o/level': 'none', 'o/own': 'high', 'o/plain': 'none' }],
    // Off everywhere wins over on in one.
    [{ merge: false, repos: { 'o/own': { merge: true } } }, { 'acme/off': 'none', 'acme/site': 'none', 'beta/x': 'none', 'o/level': 'none', 'o/own': 'none', 'o/plain': 'none' }],
  ] as const) {
    const { home, file, cli } = setup(JSON.stringify({ autonomy: { level: 'high' }, ...config, watch }));
    fakeHost<HostData>(home, hostAnswer, { owned: { acme: [repo('acme/site'), repo('acme/off')], beta: [repo('beta/x')] } });
    const refused = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list');
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /to keep what merges now: cedarloom config migrate/);
    const kept = cli.env({ PATH: '/usr/bin:/bin' })('config', 'migrate');
    assert.equal(kept.status, 0, kept.stderr);
    assert.deepEqual(mergesIn(cli), merges, readFileSync(file, 'utf8'));
    // A second run finds no key, and changes nothing.
    const written = readFileSync(file, 'utf8');
    assert.equal(cli('config', 'migrate').status, 1);
    assert.equal(readFileSync(file, 'utf8'), written);
  }
});

test('cli: config migrate --scope project takes the key out of the cedarloom.json here, and one that was off lets nothing merge', () => {
  for (const [merge, expected] of [[false, { stacks: true, autonomy: { actions: { merge: 'ask' } } }], [true, { stacks: true }]] as const) {
    const { home, env } = setup('{}\n');
    const cwd = join(home, 'site'), file = join(cwd, 'cedarloom.json');
    mkdirSync(cwd);
    for (const args of [['init', '-q'], ['remote', 'add', 'origin', 'https://github.com/o/r.git']]) assert.equal(spawnSync('git', args, { cwd, env }).status, 0);
    writeFileSync(file, JSON.stringify({ merge, stacks: true }));
    const out = spawnSync(process.execPath, [CLI, 'config', 'migrate', '--scope', 'project'], { cwd, env, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), expected);
  }
});
