import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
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
  assert.deepEqual(edit(doc, { name: 'watch remove', target: 'acme/site' }), { watch: { owners: { acme: { repos: { 'acme/site': { path: '/srv/site', workMode: 'off' }, 'acme/api': { path: '/srv/api' } } } }, repos: {} } });
  // Under an owner of work mode off, watch add gives the repository a mode of its own; any mode but off it keeps.
  assert.deepEqual(edit({ watch: { owners: { acme: { workMode: 'off' } } } }, { name: 'watch add', target: 'acme/api' }), { watch: { owners: { acme: { workMode: 'off', repos: { 'acme/api': { workMode: 'fix' } } } } } });
  assert.throws(() => edit(doc, { name: 'watch add', target: 'other/x' }), /give the path of its clone, or watch its owner/);
  assert.deepEqual(edit(doc, { name: 'watch remove', target: 'acme' }), { watch: { owners: {}, repos: {} } });
});

test('cli: mode writes the mode in the entry of the owner or the repository, and refuses one not watched', async () => {
  await parses([
    [['mode', 'acme', 'fix'], { name: 'mode', target: 'acme', mode: 'fix' }],
    [['mode', 'acme/site', 'off'], { name: 'mode', target: 'acme/site', mode: 'off' }],
  ], [
    ['mode', 'acme'], ['mode', 'acme/site', 'pause'], ['mode', 'acme/site', 'watch', 'now']
  ]);
  const doc: Doc = { watch: { owners: { Acme: { repos: { 'Acme/site': { path: '/srv/site' } } } }, repos: { 'o/r': { path: '/srv/r' } } } };
  edit(doc, [{ name: 'mode', target: 'acme', mode: 'watch' }, { name: 'mode', target: 'acme/site', mode: 'fix' }, { name: 'mode', target: 'acme/api', mode: 'build' }, { name: 'mode', target: 'O/r', mode: 'off' }]);
  assert.deepEqual(doc, { watch: { owners: { Acme: { workMode: 'watch', repos: { 'Acme/site': { path: '/srv/site', workMode: 'fix' }, 'acme/api': { workMode: 'build' } } } }, repos: { 'o/r': { path: '/srv/r', workMode: 'off' } } } });
  for (const target of ['other', 'other/x', 'o']) assert.throws(() => edit(doc, { name: 'mode', target, mode: 'fix' }), /not watched, so it has no work mode/, target);
});

test('cli: mode refuses a repository of a watched owner that discovery skips, but for off', () => {
  const { home, file, cli } = setup(JSON.stringify({ watch: { owners: { acme: {} } } }));
  const owned = (name: string, isFork = false) => ({ nameWithOwner: name, isArchived: false, isFork, viewerPermission: 'WRITE' });
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: [owned('acme/site'), owned('acme/fork', true)] } });
  const mode = (repo: string, to: string) => cli.env({ PATH: '/usr/bin:/bin' })('mode', repo, to);
  for (const repo of ['acme/fork', 'acme/typo']) assert.match(mode(repo, 'watch').stderr, /not watched/, repo);
  for (const [repo, to] of [['acme/site', 'watch'], ['acme/fork', 'off']] as const) assert.equal(mode(repo, to).status, 0, repo);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { watch: { owners: { acme: { repos: { 'acme/site': { workMode: 'watch' }, 'acme/fork': { workMode: 'off' } } } } } });
});

test('cli: watch remove refuses what is not watched and writes nothing, and removes a repository its host no longer finds without asking it', () => {
  const user = JSON.stringify({ repos: { 'acme/gone': { merge: false } }, watch: { owners: { acme: {} }, repos: { 'o/site': { path: '/srv/site' } } } });
  const { home, file, cli } = setup(user);
  const host = fakeHost<HostData>(home, hostAnswer, { owned: { acme: [{ nameWithOwner: 'acme/site', isArchived: false, isFork: false, viewerPermission: 'WRITE' }] } });
  const remove = (target: string) => cli.env({ PATH: '/usr/bin:/bin' })('watch', 'remove', target);
  for (const target of ['o/stie', 'nobody', 'acme/stie']) {
    const out = remove(target);
    assert.deepEqual([out.status, out.stdout], [1, ''], target);
    assert.match(out.stderr, /not watched/, target);
  }
  assert.equal(readFileSync(file, 'utf8'), user);
  const asked = host.calls().length;
  for (const target of ['acme/gone', 'o/site']) assert.equal(remove(target).status, 0, target);
  assert.equal(host.calls().length, asked);
  assert.equal(remove('acme/site').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).watch, { owners: { acme: { repos: { 'acme/gone': { workMode: 'off' }, 'acme/site': { workMode: 'off' } } } }, repos: {} });
});

test('cli: watch list gives each repository its own merge from its default branch\'s cedarloom.json, and its mode, sorted by name', () => {
  const { home, cli } = setup(JSON.stringify({ merge: true, repos: { 'o/r': { merge: false } }, watch: { owners: { acme: { repos: { 'acme/old': { workMode: 'off' }, 'acme/site': { workMode: 'watch' } } } }, repos: { 'o/r': { path: '/tmp/o-r' }, 'o/gone': { path: '/tmp/o-gone' } } } }));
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
  assert.deepEqual({ repos: JSON.parse(out.stdout).repos.map(({ repo, workMode, merge }: { repo: string; workMode: string; merge: boolean }) => ({ repo, workMode, merge })) }, { repos: [
    { repo: 'acme/a', workMode: 'fix', merge: false }, { repo: 'acme/b', workMode: 'fix', merge: true }, { repo: 'acme/c', workMode: 'fix', merge: false },
    { repo: 'acme/d', workMode: 'fix', merge: true }, { repo: 'acme/site', workMode: 'watch', merge: true }, { repo: 'o/gone', workMode: 'fix', merge: true },
    { repo: 'o/r', workMode: 'fix', merge: false },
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

test('cli: watch add names the work mode the project starts in and the command that lets it build', () => {
  const { cli } = setup('{}');
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'add', 'o/r', '/srv/r');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^o\/r starts in work mode fix: .*\nto let it build: cedarloom mode o\/r build$/m);
});
