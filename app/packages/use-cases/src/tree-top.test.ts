import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { isTreeTop } from './tree-top.ts';

// statSync fails with `statFails.code` while it is set.
const statFails = vi.hoisted(() => ({ code: '' }));
// realpathSync.native fails with `realpathFails.code` while it is set.
const realpathFails = vi.hoisted(() => ({ code: '' }));
// openSync fails with `openFails.code` while it is set.
const openFails = vi.hoisted(() => ({ code: '' }));
vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  const statSync = vi.fn(fs.statSync).mockImplementation((path, options) => {
    const { code } = statFails;
    if (code !== '') throw Object.assign(new Error(`${code}: stat failed`), { code });
    return fs.statSync(path, options);
  });
  const native = vi.fn(fs.realpathSync.native).mockImplementation((path) => {
    const { code } = realpathFails;
    if (code !== '') throw Object.assign(new Error(`${code}: realpath failed`), { code });
    return fs.realpathSync.native(path);
  });
  const openSync = vi.fn(fs.openSync).mockImplementation((path, flags, mode) => {
    const { code } = openFails;
    if (code !== '') throw Object.assign(new Error(`${code}: open failed`), { code });
    return fs.openSync(path, flags, mode);
  });
  return { ...fs, statSync, openSync, realpathSync: Object.assign(vi.fn(fs.realpathSync), { native }) };
});

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A working tree with a .git folder.
const repository = (): string => {
  const main = mkdtempSync(join(tmpdir(), 'cedarloom-root-'));
  folders.push(main);
  mkdirSync(join(main, '.git', 'objects'), { recursive: true });
  return main;
};

it('takes a folder whose .git is a folder or a "gitdir: " file of a linked worktree, and no folder below it', () => {
  const main = repository();
  const worktree = join(main, 'linked');
  mkdirSync(worktree);
  writeFileSync(join(worktree, '.git'), 'gitdir: ../.git/worktrees/linked\n');
  expect([isTreeTop(main), isTreeTop(worktree), isTreeTop(join(main, '.git', 'objects'))]).toEqual([true, true, false]);
});

it('follows a .git link to a folder or to a "gitdir: " file, as Git does', () => {
  const main = repository();
  const linked = join(main, 'linked');
  const filed = join(main, 'filed');
  mkdirSync(linked);
  mkdirSync(filed);
  symlinkSync(join(main, '.git'), join(linked, '.git'), 'junction');
  writeFileSync(join(main, 'gitfile'), 'gitdir: .git\n');
  symlinkSync(join(main, 'gitfile'), join(filed, '.git'));
  expect([isTreeTop(linked), isTreeTop(filed)]).toEqual([true, true]);
});

it('takes no .git file that does not start with "gitdir: ", no link to a missing target and no path too long', () => {
  const main = repository();
  const filed = join(main, 'filed');
  const broken = join(main, 'broken');
  mkdirSync(filed);
  mkdirSync(broken);
  writeFileSync(join(filed, '.git'), 'gitdir:../x\n');
  symlinkSync(join(main, 'missing'), join(broken, '.git'), 'junction');
  expect([isTreeTop(filed), isTreeTop(broken), isTreeTop(join(main, 'a'.repeat(300)))]).toEqual([false, false, false]);
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('takes no folder it may not read', () => {
  const main = repository();
  const locked = join(main, 'locked');
  mkdirSync(join(locked, 'deep'), { recursive: true });
  chmodSync(locked, 0o000);
  const found = isTreeTop(join(locked, 'deep'));
  chmodSync(locked, 0o700);
  expect(found).toBe(false);
});

it('passes on a stat error that does not mean the path is unreachable', () => {
  const main = repository();
  statFails.code = 'EIO';
  try {
    expect(() => isTreeTop(main)).toThrow(expect.objectContaining({ code: 'EIO' }));
  } finally {
    statFails.code = '';
  }
});

it.each([
  ['real path cannot be read', realpathFails, 'UNKNOWN'],
  ['file cannot be opened', openFails, 'EIO'],
])('takes no .git file whose %s', (_, fails, code) => {
  const main = repository();
  const inner = join(main, 'inner');
  mkdirSync(inner);
  writeFileSync(join(inner, '.git'), 'gitdir: ../.git\n');
  fails.code = code;
  try {
    expect(isTreeTop(inner)).toBe(false);
  } finally {
    fails.code = '';
  }
});
