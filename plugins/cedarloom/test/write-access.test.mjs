import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FlowAccessError } from '../core/flow.mts';
import { gitProgram } from '../core/git.mts';
import { snapshotWorktree, verifyWriteAccess } from '../watcher/write-access.mts';

// A repository with one commit, a staged change, a changed tracked file, an untracked file and an excluded scratch folder.
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-write-access-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync(gitProgram(), ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  writeFileSync(join(dir, 'b.bin'), Buffer.from([0xe9, 0x0a]));
  writeFileSync(join(dir, 'c.txt'), 'c\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  writeFileSync(join(dir, 'c.txt'), 'c staged\n');
  git('add', 'c.txt');
  writeFileSync(join(dir, 'b.bin'), Buffer.from([0xe8, 0x0a]));
  mkdirSync(join(dir, 'new'));
  writeFileSync(join(dir, 'new', 'u.txt'), 'u\n');
  appendFileSync(join(dir, '.git', 'info', 'exclude'), '.cedarloom/\n');
  return { dir, git };
}

test('writeAccess unchanged: a read-only step that leaves HEAD and the tree alone, or writes only excluded scratch files, passes', (t) => {
  const { dir } = repo(t);
  const before = snapshotWorktree(dir);
  verifyWriteAccess(dir, 'read-only', before);
  mkdirSync(join(dir, '.cedarloom'));
  writeFileSync(join(dir, '.cedarloom', 'verdicts.jsonl'), '{}\n');
  verifyWriteAccess(dir, 'read-only', before);
});

test('writeAccess violation: a moved HEAD, an edit tracked, staged or of an untracked file, a new file, a mode or a link fails, and so does git', (t) => {
  const cases = [
    ['HEAD moved', ({ git }) => git('commit', '-q', '-m', 'two')],
    ['HEAD moved from refs/heads/main to refs/heads/other', ({ git }) => git('checkout', '-q', '-b', 'other')],
    ['a.txt changed', ({ dir }) => writeFileSync(join(dir, 'a.txt'), 'edited\n')],
    // The same length and bytes that are not UTF-8: only a hash of the bytes tells them apart.
    ['b.bin changed', ({ dir }) => writeFileSync(join(dir, 'b.bin'), Buffer.from([0xe7, 0x0a]))],
    ['b.bin changed', ({ git }) => git('checkout', '--', 'b.bin')],
    ['the staged changes changed', ({ git }) => git('reset', '-q', 'c.txt')],
    ['new/u.txt changed', ({ dir }) => writeFileSync(join(dir, 'new', 'u.txt'), 'v\n')],
    ['new/v.txt changed', ({ dir }) => writeFileSync(join(dir, 'new', 'v.txt'), 'v\n')],
    ['new/u.txt changed', ({ dir }) => chmodSync(join(dir, 'new', 'u.txt'), 0o755)],
    ['new/u.txt changed', ({ dir }) => { unlinkSync(join(dir, 'new', 'u.txt')); symlinkSync('a.txt', join(dir, 'new', 'u.txt')); }],
    ['new/u.txt changed', ({ dir }) => unlinkSync(join(dir, 'new', 'u.txt'))],
    ['cannot be read', ({ dir }) => rmSync(join(dir, '.git'), { recursive: true })],
  ];
  for (const [what, act] of cases) {
    const r = repo(t);
    const before = snapshotWorktree(r.dir);
    act(r);
    assert.throws(() => verifyWriteAccess(r.dir, 'read-only', before), (e) => e instanceof FlowAccessError && e.message.includes(what), what);
    // A workspace step may change it.
    verifyWriteAccess(r.dir, 'workspace', before);
  }
});
