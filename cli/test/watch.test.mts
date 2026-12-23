import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { type Edit, edit } from '../src/config-edit.mts';
import type { Doc } from '../src/values.mts';
import { fakeHost, type HostData, hostAnswer, parses, setup } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

test('watch: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['watch', 'add', 'acme'], { name: 'watch add', target: 'acme' }],
    [['watch', 'add', 'acme/site'], { name: 'watch add', target: 'acme/site' }],
    [['watch', 'add', 'acme/site', 'src/site'], { name: 'watch add', target: 'acme/site', path: resolve('src/site') }],
    [['watch', 'remove', 'acme/site'], { name: 'watch remove', target: 'acme/site' }],
    [['watch', 'list', '--json'], { name: 'watch list', json: true }],
  ], [
    ['watch', 'remove', 'o/r', 'path'], ['watch', 'list', 'acme'], ['watch', 'add', 'o/r', '']
  ]);
});

test('cli: watch add and remove keep one entry per repository, under its owner once the owner is watched', () => {
  let doc: Doc = { watch: { repos: { 'acme/site': { path: '/srv/site' }, 'me/dots': { path: '/srv/dots' } } } };
  for (const change of [
    { name: 'watch add', target: 'acme' }, { name: 'watch add', target: 'acme/api', path: '/srv/api' }, { name: 'watch remove', target: 'acme/site' },
    { name: 'watch add', target: 'acme/site' }, { name: 'watch remove', target: 'me/dots' },
  ] satisfies Edit[]) doc = edit(doc, change);
  assert.deepEqual(doc, { watch: { owners: { acme: { repos: { 'acme/site': { path: '/srv/site' }, 'acme/api': { path: '/srv/api' } } } }, repos: {} } });
  assert.deepEqual(edit(doc, { name: 'watch remove', target: 'acme/site' }), { watch: { owners: { acme: { repos: { 'acme/site': { path: '/srv/site', enabled: false }, 'acme/api': { path: '/srv/api' } } } }, repos: {} } });
  // Under a switched-off owner, watch add switches the repository back on.
  assert.deepEqual(edit({ watch: { owners: { acme: { enabled: false } } } }, { name: 'watch add', target: 'acme/api' }), { watch: { owners: { acme: { enabled: false, repos: { 'acme/api': { enabled: true } } } } } });
  assert.throws(() => edit(doc, { name: 'watch add', target: 'other/x' }), /give the path of its clone, or watch its owner/);
  assert.deepEqual(edit(doc, { name: 'watch remove', target: 'acme' }), { watch: { owners: {}, repos: {} } });
});

test('cli: watch list gives each repository its own merge from its default branch\'s cedarloom.json, and its pause, sorted by name', () => {
  const { home, cli } = setup(JSON.stringify({ merge: true, repos: { 'o/r': { merge: false } }, watch: { owners: { acme: { repos: { 'acme/old': { enabled: false } } } }, repos: { 'o/r': { path: '/tmp/o-r' }, 'o/gone': { path: '/tmp/o-gone' } }, paused: ['acme/site'] } }));
  const owned = (name: string, extra = {}) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE', ...extra });
  // The default branch's cedarloom.json by repository; one without an entry has none.
  const data = {
    owned: { acme: [...['acme/site', 'acme/d', 'acme/c', 'acme/b', 'acme/a', 'acme/old'].map((name) => owned(name)), owned('acme/fork', { isFork: true }), owned('acme/api', { viewerPermission: 'READ' })] },
    files: { 'acme/a/cedarloom.json': '{ "merge": false }', 'acme/c/cedarloom.json': '{ "merge": false }', 'acme/d/cedarloom.json': '{}' },
  };
  const host = fakeHost<HostData>(home, hostAnswer, data);
  const list = () => cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  const out = list();
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual({ repos: JSON.parse(out.stdout).repos.map(({ repo, paused, merge }: { repo: string; paused: boolean; merge: boolean }) => ({ repo, paused, merge })) }, { repos: [
    { repo: 'acme/a', paused: false, merge: false }, { repo: 'acme/b', paused: false, merge: true }, { repo: 'acme/c', paused: false, merge: false },
    { repo: 'acme/d', paused: false, merge: true }, { repo: 'acme/site', paused: true, merge: true }, { repo: 'o/gone', paused: false, merge: true },
    { repo: 'o/r', paused: false, merge: false },
  ] });
  // A file the host does not read ends the command.
  host.host({ ...data, unread: ['acme/b'] });
  const failed = list();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /acme\/b: cedarloom.json not read: .*Something went wrong/);
});

test('cli: watch list clone names the folder the watcher works in for each repository, and whether the watcher would work there', () => {
  const root = realpathSync(testFolder('cli-clone-'));
  // A Git working tree at name with origin's URL, and config set in it.
  const repo = (name: string, origin: string | null, config: string[][] = []) => {
    const dir = join(root, name);
    mkdirSync(dir);
    for (const args of [['init', '--quiet'], ['remote', 'add', 'origin', `https://github.com/${origin}.git`], ...config.map((c) => ['config', ...c])]) assert.equal(spawnSync('git', ['-C', dir, ...args]).status, 0);
    return dir;
  };
  const plain = join(root, 'plain');
  mkdirSync(plain);
  const entries = {
    'o/a': { path: repo('a', 'o/a') },
    'o/b': {},
    'o/c': { path: join(root, 'missing') },
    'o/e': { path: plain },
    'o/f': { path: join(repo('f', 'o/f'), 'sub') },
    'o/g': { path: repo('g', 'other/g') },
    // A config hook-free git refuses: a clean filter runs a program.
    'o/h': { path: repo('h', 'o/h', [['filter.x.clean', 'cat']]) },
  };
  mkdirSync(entries['o/f'].path);
  const { home, cli } = setup(JSON.stringify({ watch: { repos: entries } }));
  fakeHost(home, hostAnswer);
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  assert.equal(out.status, 0, out.stderr);
  const own = join(home, 'data', 'cedarloom', 'clones', 'o', 'b');
  assert.deepEqual(JSON.parse(out.stdout).repos.map(({ repo: name, clone, cloned }: { repo: string; clone: string; cloned: boolean }) => [name, clone, cloned]), [
    ['o/a', join(root, 'a'), true],
    ['o/b', own, false],
    ['o/c', join(root, 'missing'), false],
    ['o/e', plain, false],
    ['o/f', join(root, 'f', 'sub'), false],
    ['o/g', join(root, 'g'), false],
    ['o/h', join(root, 'h'), false],
  ]);
  // It makes no clone.
  assert.equal(existsSync(own), false);
});
