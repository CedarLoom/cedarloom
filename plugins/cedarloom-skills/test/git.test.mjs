import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, closeSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { GIT, NO_FSMONITOR, executable, gitArgs, gitAtOrAbove, gitEnv, gitOptions, isIgnored, openNoFollow, repoFiles, trackedAt } from '../lib/git.mts';

function makeTempGitRepo() {
  assert.ok(GIT, 'system git must be available for git helper tests');
  const dir = mkdtempSync(join(tmpdir(), 'skills-git-test-'));
  const isolatedEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...args) => execFileSync(
    GIT,
    [...NO_FSMONITOR, '-c', 'core.hooksPath=/dev/null', '-C', dir, ...args],
    { ...gitOptions(isolatedEnv), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test User');
  git('config', 'commit.gpgsign', 'false');
  return { dir, git };
}

test('gitEnv strips hook repo variables and GIT_CONFIG_* inside hooks, keeps GIT_CONFIG_* outside hooks', () => {
  const outside = gitEnv({ PATH: '/usr/bin', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' });
  assert.equal(outside['GIT_CONFIG_COUNT'], '1');
  assert.equal(outside['GIT_TERMINAL_PROMPT'], '0');

  const inside = gitEnv({
    PATH: '/usr/bin',
    GIT_DIR: '/other/.git',
    GIT_WORK_TREE: '/other',
    GIT_INDEX_FILE: '/other/.git/index',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.bare',
    GIT_CONFIG_VALUE_0: 'true',
  });
  assert.equal(inside['GIT_DIR'], undefined);
  assert.equal(inside['GIT_WORK_TREE'], undefined);
  assert.equal(inside['GIT_INDEX_FILE'], undefined);
  assert.equal(inside['GIT_CONFIG_COUNT'], undefined);
  assert.equal(inside['GIT_CONFIG_KEY_0'], undefined);
  assert.equal(inside['GIT_TERMINAL_PROMPT'], '0');
});

test('gitOptions sets windowsHide, timeout, SIGKILL, and filtered env', () => {
  const opts = gitOptions({ PATH: '/usr/bin', GIT_DIR: '/bad' }, 5_000);
  assert.equal(opts.windowsHide, true);
  assert.equal(opts.timeout, 5_000);
  assert.equal(opts.killSignal, 'SIGKILL');
  assert.equal(opts.env['GIT_DIR'], undefined);
  assert.equal(opts.env['GIT_TERMINAL_PROMPT'], '0');
});

test('gitArgs prefixes core.fsmonitor=false and -C root, and throws when git binary missing', () => {
  const [bin, args] = gitArgs('/repo', ['status'], '/usr/bin/git');
  assert.equal(bin, '/usr/bin/git');
  assert.deepEqual(args, ['-c', 'core.fsmonitor=false', '-C', '/repo', 'status']);
  assert.throws(() => gitArgs('/repo', ['status'], null), /git is not/);
});

test('executable resolves executable files in absolute PATH directories and ignores relative entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-exec-test-'));
  try {
    const binDir = join(dir, 'bin');
    mkdirSync(binDir);
    // Windows starts programs by extension, the other systems by mode.
    const program = process.env.PATHEXT ? '.EXE' : '';
    const tool = join(binDir, `demo-tool${program}`);
    writeFileSync(tool, '#!/bin/sh\necho ok\n');
    chmodSync(tool, 0o755);

    const nonExec = join(binDir, 'not-exec');
    writeFileSync(nonExec, '#!/bin/sh\necho no\n');
    chmodSync(nonExec, 0o644);

    assert.equal(executable('demo-tool', `.${delimiter}relative/bin${delimiter}${binDir}`), tool);
    assert.equal(executable('not-exec', binDir), undefined);
    assert.equal(executable('missing-tool', binDir), undefined);
    assert.equal(executable('../demo-tool', binDir), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('where PATHEXT lists extensions, executable takes only a file with one of them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-pathext-test-'));
  const { PATHEXT } = process.env;
  try {
    // What npm installs for a CLI on Windows: a shell script and a batch file.
    for (const name of ['demo-tool', 'demo-tool.CMD', 'script-only', 'real.EXE']) writeFileSync(join(dir, name), '', { mode: 0o755 });
    process.env.PATHEXT = ['.EXE', '.CMD'].join(delimiter);
    assert.equal(executable('demo-tool', dir), join(dir, 'demo-tool.CMD'));
    assert.equal(executable('script-only', dir), undefined);
    assert.equal(executable('real', dir), join(dir, 'real.EXE'));
  } finally {
    if (PATHEXT === undefined) delete process.env.PATHEXT;
    else process.env.PATHEXT = PATHEXT;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('openNoFollow opens a file and refuses a link', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-nofollow-test-'));
  try {
    writeFileSync(join(dir, 'file.txt'), 'text');
    symlinkSync(join(dir, 'file.txt'), join(dir, 'link.txt'));
    const fd = openNoFollow(join(dir, 'file.txt'), constants.O_RDONLY);
    assert.equal(readFileSync(fd, 'utf8'), 'text');
    closeSync(fd);
    assert.throws(() => openNoFollow(join(dir, 'link.txt'), constants.O_RDONLY), { code: 'ELOOP' });
    assert.throws(() => openNoFollow(join(dir, 'gone.txt'), constants.O_RDONLY), { code: 'ENOENT' });
    symlinkSync(join(dir, 'gone.txt'), join(dir, 'dangling.txt'));
    for (const flags of [constants.O_RDONLY, constants.O_WRONLY | constants.O_CREAT]) {
      assert.throws(() => openNoFollow(join(dir, 'dangling.txt'), flags), { code: 'ELOOP' });
    }
    assert.throws(() => openNoFollow(join(dir, 'gone.txt'), constants.O_RDONLY), { code: 'ENOENT' }, 'the refused link created its target');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('trackedAt, repoFiles, isIgnored and gitAtOrAbove work in a git repo and outside one', () => {
  const { dir, git } = makeTempGitRepo();
  const plainDir = mkdtempSync(join(tmpdir(), 'skills-nogit-test-'));
  try {
    writeFileSync(join(dir, '.gitignore'), 'ignored.txt\n.local/\n');
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs/readme.md'), '# hello\n');
    writeFileSync(join(dir, 'untracked.txt'), 'u\n');
    writeFileSync(join(dir, 'ignored.txt'), 'i\n');
    mkdirSync(join(dir, '.local/state'), { recursive: true });
    writeFileSync(join(dir, '.local/state/a.json'), '{}\n');
    git('add', '.gitignore', 'docs/readme.md');
    git('commit', '-q', '-m', 'init');

    assert.equal(gitAtOrAbove(dir), true);
    assert.equal(gitAtOrAbove(join(dir, 'docs')), true);
    assert.equal(trackedAt(dir, 'docs'), 'docs/readme.md');
    assert.equal(trackedAt(dir, 'DOCS/README.MD'), 'docs/readme.md');
    assert.equal(trackedAt(dir, '.local/state'), undefined);

    const files = repoFiles(dir).sort();
    assert.deepEqual(files, ['.gitignore', 'docs/readme.md', 'untracked.txt']);
    assert.equal(isIgnored(dir, 'ignored.txt'), true);
    assert.equal(isIgnored(dir, 'untracked.txt'), false);

    // Outside a git repo, repoFiles falls back to walking files.
    writeFileSync(join(plainDir, 'a.txt'), 'a\n');
    mkdirSync(join(plainDir, 'sub'));
    writeFileSync(join(plainDir, 'sub/b.txt'), 'b\n');
    assert.equal(gitAtOrAbove(plainDir), false);
    assert.deepEqual(repoFiles(plainDir).sort(), ['a.txt', 'sub/b.txt']);
    assert.equal(isIgnored(plainDir, 'a.txt'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(plainDir, { recursive: true, force: true });
  }
});
