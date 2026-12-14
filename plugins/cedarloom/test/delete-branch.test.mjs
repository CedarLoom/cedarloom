import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { hookFreeGit } from '../watcher/delete-branch.mjs';
import { initRepo } from './git-repo.mjs';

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
  assert.throws(() => git('add', '-A'), (e) => e.message.includes(s.project) && /core\.sshcommand, filter\.\*\.clean/.test(e.message));
  assert.equal(existsSync(mark), false);
});

test('hookFreeGit refuses git status in a checkout whose index holds a submodule with its own repository unless it ignores every submodule, and runs no command of its config', () => {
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
  assert.throws(() => hookFreeGit(s.project)('status', '--porcelain'), (e) => e.message.includes('holds a submodule'));
  // Ignoring every submodule, status runs and lists the change as nothing; another option that can take it back, or one after --, refuses.
  assert.equal(hookFreeGit(s.project)('status', '--porcelain', '--ignore-submodules=all'), '');
  for (const args of [['--ignore-submodules=all', '--ignore-submodules=dirty'], ['--ignore-submodules=all', '--no-ignore-submodules'], ['--ignore-submodules=all', '--ignore-sub=none'], ['--', '--ignore-submodules=all']]) assert.throws(() => hookFreeGit(s.project)('status', '--porcelain', ...args), (e) => e.message.includes('holds a submodule'));
  assert.equal(existsSync(mark), false);
  // Its work tree moved away (core.worktree can do that): the index entry alone refuses.
  rmSync(sub, { recursive: true });
  assert.throws(() => hookFreeGit(s.project)('status', '--porcelain'), (e) => e.message.includes('holds a submodule'));
});
