import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { FlowAccessError } from '@cedarloom/config/flow';
import { gitProgram } from '@cedarloom/shared/git';
import { snapshotWorktree, verifyWriteAccess } from '../src/write-access.mts';

const GIT = gitProgram()!;

// A repository with one commit, a staged change, a changed tracked file, an untracked file and an excluded scratch folder.
function repo(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-write-access-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync(GIT, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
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

test('writeAccess unchanged: a read-only step that leaves HEAD and the tree alone, or writes only excluded scratch files, passes, whatever another worker of the git folder sets', (t) => {
  const { dir, git } = repo(t);
  // A name holding U+FFFD itself is a name like any other, also for a staged file deleted since.
  writeFileSync(join(dir, 'new', 'valid\ufffd.txt'), 'v\n');
  writeFileSync(join(dir, 'gone\ufffd.txt'), 'g\n');
  git('add', 'gone\ufffd.txt');
  unlinkSync(join(dir, 'gone\ufffd.txt'));
  const before = snapshotWorktree(dir);
  verifyWriteAccess(dir, 'read-only', before);
  // A script writes a tracked file again with the bytes it has.
  utimesSync(join(dir, 'a.txt'), new Date(0), new Date(0));
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  verifyWriteAccess(dir, 'read-only', before);
  mkdirSync(join(dir, '.cedarloom'));
  writeFileSync(join(dir, '.cedarloom', 'verdicts.jsonl'), '{}\n');
  // A push elsewhere sets the branch's remote; a gate elsewhere excludes its scratch folder.
  git('config', 'branch.other.remote', 'origin');
  appendFileSync(join(dir, '.git', 'info', 'exclude'), '.scratch/\n');
  verifyWriteAccess(dir, 'read-only', before);
});

type Repo = ReturnType<typeof repo>;
// An act on a repository that a read-only step must not do, with the path the error names, and what comes before the step.
type Case = [string | null, (r: Repo) => void, ((r: Repo) => void)?];
const OLD = new Date('2020-01-01T00:00:00Z');
const validName = ({ dir }: Pick<Repo, 'dir'>) => writeFileSync(join(dir, 'new', 'valid\ufffd.txt'), 'v\n');
const oddName = Buffer.concat([Buffer.from('new/valid'), Buffer.from([0xff]), Buffer.from('.txt')]);

test('writeAccess violation: a moved HEAD, an edit tracked, staged, flagged or of an untracked file, a new file, a mode, a link, a changed rule or an untracked repository fails, and so does git', (t) => {
  // Each case: the path the error names, or null where it names none.
  const cases: Case[] = [
    [null, ({ git }) => git('commit', '-q', '-m', 'two')],
    [null, ({ git }) => git('checkout', '-q', '-b', 'other')],
    ['a.txt', ({ dir }) => writeFileSync(join(dir, 'a.txt'), 'edited\n')],
    // The same length and bytes that are not UTF-8: only a hash of the bytes tells them apart.
    ['b.bin', ({ dir }) => writeFileSync(join(dir, 'b.bin'), Buffer.from([0xe7, 0x0a]))],
    ['b.bin', ({ git }) => git('checkout', '--', 'b.bin')],
    [null, ({ git }) => git('reset', '-q', 'c.txt')],
    ['a.txt', ({ dir, git }) => { git('update-index', '--skip-worktree', 'a.txt'); writeFileSync(join(dir, 'a.txt'), 'hidden\n'); }],
    [null, ({ dir, git }) => { git('config', 'core.fileMode', 'false'); chmodSync(join(dir, 'a.txt'), 0o755); }],
    // A mode git ignores, set before the step, on a clean tracked file.
    ['a.txt', ({ dir }) => chmodSync(join(dir, 'a.txt'), 0o755), ({ git }) => git('config', 'core.fileMode', 'false')],
    // Times and size as before, so git's stat data, told to trust them, hides the edit from status.
    ['a.txt', ({ dir }) => { writeFileSync(join(dir, 'a.txt'), 'x\n'); utimesSync(join(dir, 'a.txt'), OLD, OLD); }, ({ dir, git }) => {
      git('config', 'core.trustctime', 'false');
      utimesSync(join(dir, 'a.txt'), OLD, OLD);
      git('add', 'a.txt');
    }],
    // An ident text of the same length, which git stores as the commit's.
    ['id.txt', ({ dir }) => writeFileSync(join(dir, 'id.txt'), '$Id: 2$\n'), ({ dir, git }) => {
      writeFileSync(join(dir, '.gitattributes'), 'id.txt ident\n');
      writeFileSync(join(dir, 'id.txt'), '$Id: 1$\n');
      git('add', '.gitattributes', 'id.txt');
      git('commit', '-q', '-m', 'ident');
    }],
    [null, ({ git }) => git('add', '-N', 'new/u.txt')],
    ['new/u.txt', ({ dir }) => writeFileSync(join(dir, 'new', 'u.txt'), 'v\n')],
    // A name that starts with U+FEFF, which a decoder dropping a byte order mark would read as another name.
    ['\ufeffbom.txt', ({ dir }) => writeFileSync(join(dir, '\ufeffbom.txt'), 'v\n'), ({ dir }) => writeFileSync(join(dir, '\ufeffbom.txt'), 'u\n')],
    ['new/v.txt', ({ dir }) => writeFileSync(join(dir, 'new', 'v.txt'), 'v\n')],
    ['new/u.txt', ({ dir }) => chmodSync(join(dir, 'new', 'u.txt'), 0o755)],
    ['new/u.txt', ({ dir }) => { unlinkSync(join(dir, 'new', 'u.txt')); symlinkSync('a.txt', join(dir, 'new', 'u.txt')); }],
    ['new/u.txt', ({ dir }) => unlinkSync(join(dir, 'new', 'u.txt'))],
    ['new/u.txt', ({ dir }) => { appendFileSync(join(dir, '.git', 'info', 'exclude'), 'new/\n'); writeFileSync(join(dir, 'new', 'u.txt'), 'v\n'); }],
    ['repo/', ({ dir }) => writeFileSync(join(dir, 'repo', 'r.txt'), 'edited\n')],
    [null, ({ dir }) => rmSync(join(dir, '.git'), { recursive: true })],
    // A new name that is not UTF-8 beside one holding U+FFFD, which git's UTF-8 text would print alike, where the file system takes
    // such a name (not APFS).
    ...(process.platform === 'darwin' ? [] : [[null, ({ dir }: Repo) => writeFileSync(Buffer.concat([Buffer.from(`${dir}/`), oddName]), 'x\n'), validName] satisfies Case]),
  ];
  for (const [path, act, prep] of cases) {
    const r = repo(t);
    prep?.(r);
    // An untracked repository, which status lists as one folder.
    execFileSync(GIT, ['init', '-q', join(r.dir, 'repo')]);
    writeFileSync(join(r.dir, 'repo', 'r.txt'), 'r\n');
    const before = snapshotWorktree(r.dir);
    act(r);
    assert.throws(() => verifyWriteAccess(r.dir, 'read-only', before), (e) => e instanceof FlowAccessError && (path === null || e.message.includes(`${String(path)} changed`)), String(act));
    // A workspace step may change it.
    verifyWriteAccess(r.dir, 'workspace', before);
  }
});

test('writeAccess name: a snapshot refuses a path that is not UTF-8, which git\'s UTF-8 text prints as one holding U+FFFD, also beside a file of that name', (t) => {
  const r = repo(t);
  validName(r);
  const blob = r.git('hash-object', '-w', 'a.txt').trim();
  execFileSync(GIT, ['-C', r.dir, 'update-index', '--add', '--index-info'], { input: Buffer.concat([Buffer.from(`100644 ${blob}\t`), oddName, Buffer.from('\n')]) });
  assert.throws(() => snapshotWorktree(r.dir), /not UTF-8/);
});

test('writeAccess submodule: a snapshot of a worktree with a gitlink fails before git runs a command of the submodule\'s config', (t) => {
  const { dir, git } = repo(t);
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  const subGit = (...args: string[]) => execFileSync(GIT, ['-C', sub, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  subGit('init', '-q', '-b', 'main');
  writeFileSync(join(sub, '.gitattributes'), '* filter=x\n');
  writeFileSync(join(sub, 'f'), 'f\n');
  subGit('add', '.');
  subGit('commit', '-q', '-m', 's');
  const ran = join(dir, 'ran');
  subGit('config', 'filter.x.clean', `touch ${ran}; cat`);
  git('-c', 'advice.addEmbeddedRepo=false', 'add', 'sub');
  utimesSync(join(sub, 'f'), new Date(), new Date(Date.now() + 5000));
  assert.throws(() => snapshotWorktree(dir));
  assert.equal(existsSync(ran), false);
});
