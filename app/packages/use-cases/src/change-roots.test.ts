import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { changeRoots, rootOf } from './change-roots.ts';

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const folder = (): string => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'cedarloom-clones-')));
  folders.push(dir);
  return dir;
};

it('keeps a cloned working tree root, also through a link, and drops every other clone', () => {
  const base = folder();
  const docs = join(base, 'docs');
  mkdirSync(join(docs, '.git'), { recursive: true });
  const nested = join(docs, 'packages', 'site');
  mkdirSync(nested, { recursive: true });
  const plain = join(base, 'plain');
  mkdirSync(plain);
  const link = join(base, 'linked');
  symlinkSync(docs, link, 'junction');
  const entry = { paused: false };
  expect(
    changeRoots(
      [
        { ...entry, repo: 'acme/docs', clone: docs, cloned: true },
        { ...entry, repo: 'acme/linked', clone: link, cloned: true },
        { ...entry, repo: 'acme/off', clone: docs, cloned: false },
        { ...entry, repo: 'acme/old', clone: docs },
        { ...entry, repo: 'acme/none', clone: null, cloned: true },
        { ...entry, repo: 'acme/relative', clone: 'docs', cloned: true },
        { ...entry, repo: 'acme/nested', clone: nested, cloned: true },
        { ...entry, repo: 'acme/plain', clone: plain, cloned: true },
        { ...entry, repo: 'acme/gone', clone: join(base, 'gone'), cloned: true },
        { ...entry, repo: 'acme/nul', clone: `${docs}\0`, cloned: true },
      ],
      rootOf,
    ),
  ).toEqual([
    { repo: 'acme/docs', root: docs },
    { repo: 'acme/linked', root: docs },
  ]);
});
