import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GIT, NO_FSMONITOR, gitOptions } from '../lib/git.mts';
import { Refused, excludeLocalFolder, prepareLocalFolder, refuseSharedFolder } from '../lib/local-folder.mts';

function withTemp(fn) {
  const dirs = [];
  const makeDir = (prefix) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  };
  const makeRepo = () => {
    assert.ok(GIT, 'system git must be available for local-folder tests');
    const dir = makeDir('skills-local-folder-');
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
    const git = (...args) => execFileSync(
      GIT,
      [...NO_FSMONITOR, '-c', 'core.hooksPath=/dev/null', '-C', dir, ...args],
      { ...gitOptions(env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test User');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '-q', '--allow-empty', '-m', 'init');
    return { dir, git };
  };
  try {
    return fn({ makeDir, makeRepo });
  } finally {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  }
}

test('prepareLocalFolder creates a 0o700 folder, appends info/exclude once, and supports linked worktrees', () => {
  withTemp(({ makeDir, makeRepo }) => {
    const { dir, git } = makeRepo();
    const first = prepareLocalFolder(dir, '.cedarloom/demo');
    assert.deepEqual(first, { dir: join(dir, '.cedarloom/demo'), excluded: true });
    // Windows has no file modes: the folder takes the access rules of its parent.
    if (process.platform !== 'win32') assert.equal(statSync(first.dir).mode & 0o777, 0o700);
    assert.equal(readFileSync(join(dir, '.git/info/exclude'), 'utf8').split(/\r?\n/).filter((l) => l === '.cedarloom/demo/').length, 1);

    const second = prepareLocalFolder(dir, '.cedarloom/demo');
    assert.deepEqual(second, { dir: join(dir, '.cedarloom/demo'), excluded: false });

    const negated = makeRepo();
    writeFileSync(join(negated.dir, '.gitignore'), '.cedarloom/demo/*\n!.cedarloom/demo/keep.md\n');
    const res = prepareLocalFolder(negated.dir, '.cedarloom/demo');
    assert.equal(res.excluded, true);
    assert.match(readFileSync(join(negated.dir, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/demo\/$/m);

    const wt = join(makeDir('skills-local-wt-'), 'wt');
    git('worktree', 'add', '-q', '--detach', wt);
    const wtRes = prepareLocalFolder(wt, '.cedarloom/wt-demo', { paths: ['.cedarloom/wt-demo/a.json'] });
    assert.deepEqual(wtRes, { dir: join(wt, '.cedarloom/wt-demo'), excluded: true });
    assert.match(readFileSync(join(dir, '.git/info/exclude'), 'utf8'), /^\.cedarloom\/wt-demo\/$/m);
  });
});

test('prepareLocalFolder with paths checks all paths before creating the folder and refuses negating .gitignore', () => {
  withTemp(({ makeRepo }) => {
    const { dir } = makeRepo();
    writeFileSync(join(dir, '.gitignore'), '!.cedarloom/demo/\n!.cedarloom/demo/*.json\n');
    const paths = ['.cedarloom/demo/a.json', '.cedarloom/demo/a.json.1.tmp'];

    assert.throws(() => prepareLocalFolder(dir, '.cedarloom/demo', { paths }), Refused);
    assert.throws(() => prepareLocalFolder(dir, '.cedarloom/demo', { paths }), Refused);
    assert.equal(existsSync(join(dir, '.cedarloom')), false);
    assert.equal(readFileSync(join(dir, '.git/info/exclude'), 'utf8').split(/\r?\n/).filter((l) => l === '.cedarloom/demo/').length, 1);

    const partial = makeRepo();
    writeFileSync(join(partial.dir, '.git/info/exclude'), '.cedarloom/demo/a.json');
    const out = prepareLocalFolder(partial.dir, '.cedarloom/demo', { paths });
    assert.equal(out.excluded, true);
    assert.equal(readFileSync(join(partial.dir, '.git/info/exclude'), 'utf8'), '.cedarloom/demo/a.json\n.cedarloom/demo/\n');
  });
});

test('refuseSharedFolder refuses links on parent, folder or child and tracked files without touching info/exclude', () => {
  withTemp(({ makeDir, makeRepo }) => {
    const outside = makeDir('skills-local-outside-');

    const linkedParent = makeRepo();
    symlinkSync(outside, join(linkedParent.dir, '.cedarloom'));
    assert.throws(() => refuseSharedFolder(linkedParent.dir, '.cedarloom/demo'), /\.cedarloom is a link/);
    assert.throws(() => refuseSharedFolder(linkedParent.dir, '.cedarloom/demo'), Refused);
    assert.equal(readFileSync(join(linkedParent.dir, '.git/info/exclude'), 'utf8').includes('.cedarloom'), false);

    const linkedChild = makeRepo();
    mkdirSync(join(linkedChild.dir, '.cedarloom/demo'), { recursive: true });
    symlinkSync(join(outside, 'x'), join(linkedChild.dir, '.cedarloom/demo/item.json'));
    assert.throws(() => refuseSharedFolder(linkedChild.dir, '.cedarloom/demo'), /\.cedarloom\/demo\/item\.json is a link/);

    const tracked = makeRepo();
    mkdirSync(join(tracked.dir, '.CedarLoom/Demo'), { recursive: true });
    writeFileSync(join(tracked.dir, '.CedarLoom/Demo/state.json'), '{}\n');
    tracked.git('add', '-f', '.CedarLoom/Demo/state.json');
    assert.throws(() => refuseSharedFolder(tracked.dir, '.cedarloom/demo'), /\.CedarLoom\/Demo\/state\.json is tracked/);
  });
});

test('excludeLocalFolder refuses a symlinked info/exclude and rejects invalid base paths', () => {
  withTemp(({ makeRepo }) => {
    const linked = makeRepo();
    const target = join(linked.dir, 'target.txt');
    writeFileSync(target, 'keep\n');
    const exclude = join(linked.dir, '.git/info/exclude');
    rmSync(exclude, { force: true });
    symlinkSync(target, exclude);
    assert.throws(() => excludeLocalFolder(linked.dir, '.cedarloom/demo', ['.cedarloom/demo/a.json']), { code: 'ELOOP' });
    assert.equal(readFileSync(target, 'utf8'), 'keep\n');

    for (const bad of ['', '/abs', '.cedarloom/demo/', '../escape', '.cedarloom/../x', '.cedarloom\\demo']) {
      assert.throws(() => refuseSharedFolder(linked.dir, bad), /invalid local folder path/);
    }
  });
});
