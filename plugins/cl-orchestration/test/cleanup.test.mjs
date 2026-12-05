import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { itemErrors, localWork, sortItems } from '../skills/coordinate/cleanup.mjs';
import { initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../skills/coordinate/cleanup.mjs', import.meta.url));
const NOW = Date.parse('2026-06-15T12:00:00Z');
const OLD = '2026-06-01T12:00:00Z';
const NEW = '2026-06-14T12:00:00Z';

// A fixture tree: origin, and clones of it as a job's checkouts are.
function tree() {
  const root = mkdtempSync(join(tmpdir(), 'cleanup-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const clone = (path) => {
    execFileSync('git', ['clone', '-q', origin, path]);
    const git = (...a) => execFileSync('git', ['-C', path, ...a], { encoding: 'utf8', stdio: 'pipe' });
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    return git;
  };
  const commit = (git, path, name) => {
    writeFileSync(join(path, name), `${name}\n`);
    git('add', name);
    git('commit', '-qm', name);
    return git('rev-parse', 'HEAD').trim();
  };
  return { root, clone, commit };
}

test('cleanup: sorts a fixture tree into gone, clean, local and open', () => {
  const { root, clone, commit } = tree();
  const at = (name) => join(root, name);

  // Merged and pushed: its branch is on the remote.
  const pushed = clone(at('pushed'));
  pushed('switch', '-qc', 'feat/1-a');
  commit(pushed, at('pushed'), 'a.txt');
  pushed('push', '-q', 'origin', 'feat/1-a');

  // Squash-merged with the remote branch deleted: the local commit is the pull request's head, which GitHub holds.
  const squashed = clone(at('squashed'));
  squashed('switch', '-qc', 'feat/2-b');
  const head = commit(squashed, at('squashed'), 'b.txt');

  // Done, but a commit no remote and no pull request head holds.
  const unpushed = clone(at('unpushed'));
  commit(unpushed, at('unpushed'), 'c.txt');

  // Done, but an untracked file.
  clone(at('untracked'));
  writeFileSync(join(at('untracked'), 'notes.md'), 'x\n');

  // A job folder: a clean checkout, and a report beside it.
  mkdirSync(at('job'));
  clone(join(at('job'), 'repo'));
  writeFileSync(join(at('job'), 'report.md'), 'x\n');

  // A worktree whose repository holds a stash: the stash is the repository's, not the worktree's.
  const main = clone(at('main'));
  writeFileSync(join(at('main'), 'README.md'), 'changed\n');
  main('stash', '-q');
  main('worktree', 'add', '-q', '--detach', at('tree'), 'origin/main');

  const merged = (number, closedAt, headRefOid) => [{ number, state: 'MERGED', closedAt, ...(headRefOid ? { headRefOid } : {}) }];
  const items = [
    { id: 'gone', kind: 'worktree', path: at('missing'), running: false, prs: [] },
    { id: 'running', kind: 'worktree', path: at('pushed'), prs: merged(1, OLD), running: true },
    { id: 'no-pr', kind: 'clone', path: at('pushed'), running: false, prs: [] },
    { id: 'open-pr', kind: 'workspace', path: at('pushed'), running: false, prs: [...merged(1, OLD), { number: 3, state: 'OPEN' }] },
    { id: 'pushed', kind: 'clone', path: at('pushed'), running: false, prs: merged(1, OLD) },
    { id: 'young', kind: 'clone', path: at('pushed'), running: false, prs: merged(1, NEW) },
    { id: 'squashed', kind: 'worktree', path: at('squashed'), running: false, prs: merged(2, OLD, head) },
    { id: 'unpushed', kind: 'clone', path: at('unpushed'), running: false, prs: merged(4, OLD) },
    { id: 'untracked', kind: 'clone', path: at('untracked'), running: false, prs: [{ number: 5, state: 'CLOSED', closedAt: OLD }] },
    { id: 'job', kind: 'job', path: at('job'), running: false, prs: merged(6, OLD) },
    { id: 'tree', kind: 'worktree', path: at('tree'), running: false, prs: merged(7, OLD) },
    { id: 'branch', kind: 'branch', prs: merged(8, OLD) },
  ];
  assert.deepEqual(itemErrors(items), []);
  assert.deepEqual(sortItems(items, { daysKept: 7, now: NOW }), {
    gone: [{ id: 'gone', kind: 'worktree', path: at('missing') }],
    clean: [
      { id: 'pushed', kind: 'clone', path: at('pushed'), due: true },
      { id: 'young', kind: 'clone', path: at('pushed'), due: false },
      { id: 'squashed', kind: 'worktree', path: at('squashed'), due: true },
      { id: 'tree', kind: 'worktree', path: at('tree'), due: true },
      { id: 'branch', kind: 'branch', due: true },
    ],
    local: [
      { id: 'unpushed', kind: 'clone', path: at('unpushed'), work: ['commits on no origin branch: 1'] },
      { id: 'untracked', kind: 'clone', path: at('untracked'), work: ['changed or untracked files: 1'] },
      { id: 'job', kind: 'job', path: at('job'), work: ['report.md: outside a checkout'] },
    ],
    open: [
      { id: 'running', kind: 'worktree', path: at('pushed'), why: ['an agent runs'] },
      { id: 'no-pr', kind: 'clone', path: at('pushed'), why: ['no pull request'] },
      { id: 'open-pr', kind: 'workspace', path: at('pushed'), why: ['pull request #3 is open'] },
    ],
  });
});

test('cleanup: the main repository of a worktree counts its stash', () => {
  const { root, clone } = tree();
  const main = clone(join(root, 'main'));
  writeFileSync(join(root, 'main', 'README.md'), 'changed\n');
  main('stash', '-q');
  const items = [{ id: 'main', kind: 'clone', path: join(root, 'main'), running: false, prs: [{ number: 1, state: 'MERGED', closedAt: OLD }] }];
  assert.deepEqual(sortItems(items, { daysKept: 7, now: NOW }).local, [{ id: 'main', kind: 'clone', path: join(root, 'main'), work: ['a stash'] }]);
});

test('cleanup: a checkout git cannot read is local work, never clean', () => {
  const { root } = tree();
  const path = join(root, 'origin');
  // git finds the checkout, then fails on every other read.
  const gitIn = (dir) => (...args) => {
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return `${dir}\n`;
    throw new Error('git failed');
  };
  assert.deepEqual(localWork(path, [], gitIn), ['not read: git failed']);
});

test('cleanup: the script refuses an items file with a bad item', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cleanup-items-'));
  const file = join(dir, 'items.json');
  writeFileSync(file, JSON.stringify([{ id: 'a', kind: 'folder', path: 'relative', prs: [{ number: 1, state: 'DONE' }] }]));
  const run = spawnSync(process.execPath, [SCRIPT, '--items', file, '--days-kept', '7'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
});

test('cleanup: a clone counts the work of its linked worktree outside it', () => {
  const { root, clone, commit } = tree();
  const main = clone(join(root, 'main'));
  const elsewhere = join(root, 'elsewhere');
  main('worktree', 'add', '-q', '--detach', elsewhere);
  commit((...a) => execFileSync('git', ['-C', elsewhere, ...a], { encoding: 'utf8', stdio: 'pipe' }), elsewhere, 'only-here.txt');
  writeFileSync(join(elsewhere, 'draft.md'), 'x\n');
  // git names a worktree by its real path (a temp folder can be a link on macOS).
  const shown = realpathSync(elsewhere);
  assert.deepEqual(localWork(join(root, 'main'), []), [`worktree ${shown}: changed or untracked files: 1`, `worktree ${shown}: commits on no origin branch: 1`]);
});

test('cleanup: an item an agent can work in needs running', () => {
  assert.deepEqual(itemErrors([{ id: 'a', kind: 'job', path: '/x', prs: [] }, { id: 'b', kind: 'branch', prs: [] }]), ['item 0: running is no boolean']);
});
