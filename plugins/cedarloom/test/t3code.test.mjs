import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../adapter/t3code.mts', import.meta.url));
const FAKE = fileURLToPath(new URL('./fake-t3.mjs', import.meta.url));

// A clone of a local origin on main, the fake t3 on PATH, and the adapter run against them.
function setup() {
  const root = mkdtempSync(join(tmpdir(), 't3code-adapter-'));
  // Started from a git hook, these name the caller's repository.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))), GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', XDG_STATE_HOME: join(root, 'state'), FAKE_T3_DIR: join(root, 't3') };
  writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\temail = t@example.com\n\tname = t\n[init]\n\tdefaultBranch = main\n');
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' }).trim();
  const origin = join(root, 'origin');
  mkdirSync(origin);
  git(origin, 'init', '-q');
  writeFileSync(join(origin, 'README.md'), '# P\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'init');
  const repo = join(root, 'repo');
  git(root, 'clone', '-q', origin, repo);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  mkdirSync(env.FAKE_T3_DIR);
  writeFileSync(join(bin, 't3'), `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' "$@"\n`, { mode: 0o755 });
  env.PATH = `${bin}${delimiter}${process.env.PATH}`;
  const brief = join(root, 'brief.md');
  writeFileSync(brief, '# Brief\n');
  const adapter = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  // Moves the fake thread on, as T3 Code would.
  const thread = (id, fields) => {
    const path = join(env.FAKE_T3_DIR, `${id}.json`);
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ...fields }));
  };
  adapter.env = env;
  return { repo, brief, git, adapter, thread };
}

test('status maps the states of t3 thread show and the result file', () => {
  const { repo, brief, adapter, thread } = setup();
  // An existing branch that is checked out locally too: T3 Code would refuse it as --branch.
  const { out: started } = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief);
  assert.equal(started.branch, 'main');
  assert.equal(existsSync(join(started.worktree, 'README.md')), true);
  const status = () => adapter('status', started.job).out;

  assert.equal(status().status, 'running');
  thread('thread-1', { status: 'waiting', pendingRequestCount: 1 });
  assert.equal(status().status, 'needs-you');
  thread('thread-1', { status: 'completed', pendingRequestCount: 0 });
  assert.deepEqual(status(), { job: started.job, status: 'needs-you', worktree: started.worktree, branch: 'main', result: null });
  thread('thread-1', { status: 'interrupted' });
  assert.equal(status().status, 'stopped');
  thread('thread-1', { status: 'failed' });
  assert.deepEqual(status(), { job: started.job, status: 'failed', worktree: started.worktree, branch: 'main', result: null, reason: 'the worker ended without .cedarloom/result.json (T3 Code: failed, The provider exited.)' });

  mkdirSync(join(started.worktree, '.cedarloom'));
  writeFileSync(join(started.worktree, '.cedarloom', 'result.json'), '{"summary":"ok"}');
  assert.deepEqual(status(), { job: started.job, status: 'done', worktree: started.worktree, branch: 'main', result: { pr: null, summary: 'ok', followUps: [], question: null, default: null, done: null, reason: null } });
  writeFileSync(join(started.worktree, '.cedarloom', 'result.json'), '{"reason":"tests fail"}');
  thread('thread-1', { status: 'interrupted' });
  assert.equal(status().status, 'failed');
});

test('cleanup refuses a running worker and unpushed work, then removes the worktree, its branch and its checkpoint refs', () => {
  const { repo, brief, git, adapter, thread } = setup();
  const { out: job } = adapter('start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief);
  adapter('start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/y', '--brief-file', brief);

  assert.deepEqual(adapter('cleanup', job.job), { code: 1, out: { job: job.job, removed: false, reason: 'the worker is running; stop it first' } });

  writeFileSync(join(job.worktree, 'x.txt'), 'x\n');
  git(job.worktree, 'add', 'x.txt');
  git(job.worktree, 'commit', '-qm', 'x');
  thread('thread-1', { status: 'completed' });
  assert.deepEqual(adapter('cleanup', job.job), { code: 1, out: { job: job.job, removed: false, reason: '1 commits that no origin branch holds' } });
  assert.equal(existsSync(join(job.worktree, 'x.txt')), true);

  git(job.worktree, 'push', '-q', 'origin', 'HEAD:refs/heads/feat/x');
  assert.deepEqual(adapter('cleanup', job.job), { code: 0, out: { job: job.job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } } });
  assert.equal(existsSync(job.worktree), false);
  assert.equal(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads/t3/'), 'refs/heads/t3/00000002');
  assert.equal(git(repo, 'for-each-ref', '--format=%(refname)', 'refs/t3/'), 'refs/t3/orchestration-v2/checkpoints/OGFkNjM2ZTg4OGE0NTJiYjUyNDM4MzExNWM4ZTE4ZWI/ordinal/0');
});

test('start refuses a proxy the worker could set in the shared git config, before its fetch', () => {
  const { repo, brief, git, adapter } = setup();
  git(repo, 'config', 'http.proxy', 'http://127.0.0.1:9');
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief], { env: adapter.env, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /http\.proxy/);
});

test('start refuses an unknown permission mode and starts the thread with a known one', () => {
  const { repo, brief, adapter } = setup();
  const start = (mode) => spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief, '--permission-mode', mode], { env: adapter.env }).status;
  assert.equal(start('plan'), 2);
  assert.deepEqual(readdirSync(adapter.env.FAKE_T3_DIR), []);
  assert.equal(start('acceptEdits'), 0);
  assert.notDeepEqual(readdirSync(adapter.env.FAKE_T3_DIR), []);
});

test('start refuses a FIFO in place of info/exclude instead of waiting on it', () => {
  const { repo, brief, git, adapter } = setup();
  const exclude = join(repo, git(repo, 'rev-parse', '--git-path', 'info/exclude'));
  rmSync(exclude, { force: true });
  execFileSync('mkfifo', [exclude]);
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief], { env: adapter.env, encoding: 'utf8', timeout: 20_000 });
  assert.deepEqual([r.status, r.stderr], [2, `${exclude} is no regular file\n`]);
  assert.deepEqual(readdirSync(adapter.env.FAKE_T3_DIR), []);
});

test('cleanup refuses a worktree with a checked-out submodule and runs no command its config sets', () => {
  const { git, repo, brief, adapter, thread } = setup();
  const { out: job } = adapter('start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief);
  const sub = join(job.worktree, 'sub');
  mkdirSync(sub);
  git(sub, 'init', '-q');
  writeFileSync(join(sub, 'a.txt'), 'a\n');
  git(sub, 'add', 'a.txt');
  git(sub, 'commit', '-qm', 'a');
  writeFileSync(join(job.worktree, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n');
  git(job.worktree, '-c', 'advice.addEmbeddedRepo=false', 'add', 'sub', '.gitmodules');
  git(job.worktree, 'commit', '-qm', 'sub');
  git(job.worktree, 'push', '-q', 'origin', 'HEAD:refs/heads/feat/x');
  // What a worker can write: sub/.git pointing at a repository whose config sets a filter, and a file git status must hash again.
  const outside = join(repo, '..', 'outside.git');
  renameSync(join(sub, '.git'), outside);
  writeFileSync(join(sub, '.git'), `gitdir: ${outside}\n`);
  const marker = join(repo, '..', 'ran');
  git(sub, 'config', 'filter.evil.clean', `touch '${marker}'; cat`);
  writeFileSync(join(outside, 'info', 'attributes'), '* filter=evil\n');
  utimesSync(join(sub, 'a.txt'), 1, 1);
  thread('thread-1', { status: 'completed' });
  const cleanup = () => {
    const { status } = spawnSync(process.execPath, [SCRIPT, 'cleanup', job.job], { env: adapter.env });
    assert.equal(existsSync(marker), false);
    assert.equal(status, 2);
    assert.equal(existsSync(job.worktree), true);
  };
  cleanup();
  // The same submodule in a work tree the worker moved elsewhere: no sub/.git in the worktree, but git status still goes into it.
  const moved = join(repo, '..', 'moved');
  cpSync(sub, join(moved, 'sub'), { recursive: true });
  rmSync(sub, { recursive: true });
  utimesSync(join(moved, 'sub', 'a.txt'), 1, 1);
  git(job.worktree, 'config', 'extensions.worktreeConfig', 'true');
  git(job.worktree, 'config', '--worktree', 'core.worktree', moved);
  cleanup();
});
