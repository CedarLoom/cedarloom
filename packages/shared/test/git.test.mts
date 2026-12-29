import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { hookFreeGit } from '../src/git.mts';
import { initRepo } from './git-repo.mts';
import { gone } from './leftovers.mts';

// A checkout with one commit, and a git runner in it.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'hook-free-git-'));
  const project = join(dir, 'project');
  mkdirSync(project);
  return { dir, project, inProject: initRepo(project) };
}

test('hookFreeGit refuses a command a worker set in the repository\'s own config, also one set after the runner was made, and runs no command', () => {
  const s = setup();
  const git = hookFreeGit(s.project);
  const mark = join(s.dir, 'MARK');
  s.inProject('config', 'core.sshCommand', `echo ran >> '${mark}'; ssh`);
  s.inProject('config', 'filter.x.clean', `echo ran >> '${mark}'; cat`);
  writeFileSync(join(s.project, '.gitattributes'), '* filter=x\n');
  writeFileSync(join(s.project, 'README.md'), 'changed\n');
  assert.throws(() => git('add', '-A'), (e: Error) => e.message.includes(s.project) && /core\.sshcommand, filter\.\*\.clean/.test(e.message));
  assert.equal(existsSync(mark), false);
});

test('hookFreeGit refuses a program that Git LFS would run from the repository\'s own config, and no other setting of it', () => {
  for (const key of ['lfs.extension.x.clean', 'lfs.customtransfer.x.path']) {
    const s = setup();
    s.inProject('config', 'lfs.url', 'https://example.com/lfs');
    assert.equal(hookFreeGit(s.project)('status', '--porcelain'), '');
    s.inProject('config', key, 'touch ran');
    assert.throws(() => hookFreeGit(s.project)('status', '--porcelain'), /can make git run a command/, key);
  }
});

test('hookFreeGit refuses gc.recentObjectsHook in the repository\'s own config', () => {
  const s = setup();
  s.inProject('config', 'gc.recentObjectsHook', 'true');
  assert.throws(() => hookFreeGit(s.project)('rev-parse', 'HEAD'), /sets gc\.recentobjectshook, which can make git run a command/);
});

test('hookFreeGit refuses git status in a checkout whose index holds a submodule with its own repository, and runs no command of its config', () => {
  const s = setup();
  const mark = join(s.dir, 'MARK'), sub = join(s.project, 'sub');
  mkdirSync(sub);
  const inSub = initRepo(sub);
  writeFileSync(join(sub, '.gitattributes'), '* filter=x\n');
  inSub('add', '-A');
  inSub('commit', '-qm', 'attributes');
  inSub('config', 'filter.x.clean', `echo ran >> '${mark}'; cat`);
  s.inProject('add', 'sub');
  writeFileSync(join(sub, 'README.md'), 'changed\n');
  assert.throws(() => hookFreeGit(s.project)('status', '--porcelain'), (e: Error) => e.message.includes('holds a submodule'));
  assert.equal(existsSync(mark), false);
  // Its work tree moved away (core.worktree can do that): the index entry alone refuses.
  rmSync(sub, { recursive: true });
  assert.throws(() => hookFreeGit(s.project)('status', '--porcelain'), (e: Error) => e.message.includes('holds a submodule'));
});

test('a git call with group that ends at its time limit leaves no ssh behind, and one that ends before gives its output and exit status', async (t) => {
  const s = setup();
  const ssh = join(s.dir, 'ssh'), pid = join(s.dir, 'pid');
  writeFileSync(ssh, `#!/bin/sh\necho $$ > '${pid}'\nexec sleep 60\n`, { mode: 0o755 });
  const git = hookFreeGit(s.project, undefined, 3000, { GIT_SSH_COMMAND: `'${ssh}'`, GIT_SSH_VARIANT: 'simple' });
  // detached: a session of its own, so no terminal the test runs from counts.
  const code = `const { hookFreeGit } = await import(${JSON.stringify(import.meta.resolve('../src/git.mts'))});
    try { hookFreeGit(${JSON.stringify(s.project)}, undefined, 3000, { GIT_SSH_COMMAND: ${JSON.stringify(`'${ssh}'`)}, GIT_SSH_VARIANT: 'simple' })('-c', 'fetch.recurseSubmodules=false', 'ls-remote', 'ssh://example.com/repo.git'); } catch (e) { console.log(e.message); }`;
  const call = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'], detached: true });
  assert.match(await text(call.stdout), /git ended at its time limit of 3 s$/m);
  const left = Number(readFileSync(pid, 'utf8'));
  t.after(() => { try { process.kill(left, 'SIGKILL'); } catch { /* gone */ } });
  assert.equal(await gone(left), true);
  assert.equal(git('rev-parse', '--is-inside-work-tree'), 'true\n');
  assert.throws(() => git('rev-parse', '--verify', 'none'), (e: Error & { status: number; stderr: string }) => e.status === 128 && /Needed a single revision/.test(e.stderr));
});
