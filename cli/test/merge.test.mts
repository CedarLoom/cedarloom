import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWNER_ONLY, OWNER_ONLY_NAMES } from '@cedarloom/config/policy';
import { ownerOnly } from '@cedarloom/watcher/merge-checks';
import { mergeRun, WATCHER_CODE } from '../src/commands/merge.mts';
import { CLI, fakeHost, type HostData, hostAnswer, openPr, parses, setup } from './fixtures.mts';

test('merge: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['merge', 'off', 'o/r.js'], { name: 'merge', on: false, repo: 'o/r.js' }],
    [['merge'], { name: 'merge steps' }],
  ], [
    ['merge', 'yes', 'o/r']
  ]);
});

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
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> '${home}/gh'\nexit 1\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('merge');
  assert.equal(out.status, 1, out.stderr);
  assert.ok(!existsSync(join(home, 'gh')));
});

test('cli: merge turns auto-merge off again where the host turned it on in place of the merge, and tries once more where that fails', () => {
  const { home, env } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const open = { 'o/r': [openPr('o/r', 1, 'CLEAN', { labels: [], autoMerge: true })] };
  const host = fakeHost<HostData>(home, hostAnswer, { open, heads: { 1: 'o/r' } });
  // The answer comes from a pipe that counts as a terminal.
  const terminal = join(home, 'terminal.mjs');
  writeFileSync(terminal, 'process.stdin.isTTY = true; process.stdout.isTTY = true;\n');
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

test('cli: merge on says so where every merge there still waits for the owner, and nothing where the watcher may merge', () => {
  for (const [level, waits] of [['none', true], ['full', false]] as const) {
    const { home, cli } = setup(JSON.stringify({ autonomy: { level } }));
    fakeHost<HostData>(home, hostAnswer, {});
    const out = cli.env({ PATH: '/usr/bin:/bin' })('merge', 'on', 'o/r');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout.includes('merge is on for o/r, but every merge there waits for you.'), waits, out.stdout);
  }
});
