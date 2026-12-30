import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Edit, edit } from '../src/config-edit.mts';
import type { Doc } from '../src/values.mts';
import { fakeHost, type HostData, hostAnswer, setup } from './fixtures.mts';

test('cli: watch add and remove keep one entry per repository, and removing one of a watched owner turns it off', () => {
  let doc: Doc = { repos: { 'acme/site': { path: '/srv/site' }, 'me/dots': { path: '/srv/dots' } } };
  for (const change of [
    { name: 'watch add', target: 'acme' }, { name: 'watch add', target: 'acme/api', path: '/srv/api' }, { name: 'watch remove', target: 'acme/site' },
    { name: 'watch add', target: 'acme/site' }, { name: 'watch remove', target: 'me/dots' },
  ] satisfies Edit[]) doc = edit(doc, change);
  assert.deepEqual(doc, { owners: { acme: { workMode: 'fix' } }, repos: { 'acme/site': { path: '/srv/site' }, 'acme/api': { path: '/srv/api' } } });
  assert.deepEqual(edit(doc, { name: 'watch remove', target: 'acme/site' }), { owners: { acme: { workMode: 'fix' } }, repos: { 'acme/site': { path: '/srv/site', workMode: 'off' }, 'acme/api': { path: '/srv/api' } } });
  // Under an owner of work mode off, watch add gives the repository a mode of its own; any mode but off it keeps.
  assert.deepEqual(edit({ owners: { acme: { workMode: 'off' } } }, { name: 'watch add', target: 'acme/api' }), { owners: { acme: { workMode: 'off' } }, repos: { 'acme/api': { workMode: 'fix' } } });
  assert.throws(() => edit(structuredClone(doc), { name: 'watch add', target: 'other/x' }), /give the path of its clone, or watch its owner/);
  assert.deepEqual(edit({ ...doc, stacks: true }, { name: 'watch remove', target: 'acme' }), { stacks: true });
});

test('cli: mode writes the mode in the entry of the owner or the repository, and refuses one not watched', () => {
  const doc: Doc = { owners: { Acme: { workMode: 'fix' } }, repos: { 'Acme/site': { path: '/srv/site' }, 'o/r': { path: '/srv/r' } } };
  edit(doc, [{ name: 'mode', target: 'acme', mode: 'watch' }, { name: 'mode', target: 'acme/site', mode: 'fix' }, { name: 'mode', target: 'acme/api', mode: 'build' }, { name: 'mode', target: 'O/r', mode: 'off' }]);
  assert.deepEqual(doc, { owners: { Acme: { workMode: 'watch' } }, repos: { 'Acme/site': { path: '/srv/site', workMode: 'fix' }, 'acme/api': { workMode: 'build' }, 'o/r': { path: '/srv/r', workMode: 'off' } } });
  for (const target of ['other', 'other/x', 'o']) assert.throws(() => edit(doc, { name: 'mode', target, mode: 'fix' }), /not watched, so it has no work mode/, target);
});

test('cli: mode refuses a repository of a watched owner that discovery skips, but for off', () => {
  const { home, file, cli } = setup(JSON.stringify({ owners: { acme: { workMode: 'fix' } } }));
  const owned = (name: string, isFork = false) => ({ nameWithOwner: name, isArchived: false, isFork, viewerPermission: 'WRITE' });
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: [owned('acme/site'), owned('acme/fork', true)] } });
  const mode = (repo: string, to: string) => cli.env({ PATH: '/usr/bin:/bin' })('mode', repo, to);
  for (const repo of ['acme/fork', 'acme/typo']) assert.match(mode(repo, 'watch').stderr, /not watched/, repo);
  for (const [repo, to] of [['acme/site', 'watch'], ['acme/fork', 'off']] as const) assert.equal(mode(repo, to).status, 0, repo);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { acme: { workMode: 'fix' } }, repos: { 'acme/site': { workMode: 'watch' }, 'acme/fork': { workMode: 'off' } } });
});

test('cli: watch remove refuses what is not watched and writes nothing, and removes a repository its host no longer finds without asking it', () => {
  const user = JSON.stringify({ owners: { acme: { workMode: 'fix' } }, repos: { 'acme/gone': { stacks: false }, 'o/site': { path: '/srv/site' } } });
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
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { acme: { workMode: 'fix' } }, repos: { 'acme/gone': { stacks: false, workMode: 'off' }, 'acme/site': { workMode: 'off' } } });
});

test('cli: watch list gives each repository what merges by itself there, which its default branch\'s cedarloom.json tightens, and its mode, sorted by name', () => {
  const { home, cli } = setup(JSON.stringify({ autonomy: { level: 'high' }, owners: { acme: { workMode: 'fix' } }, repos: { 'acme/old': { workMode: 'off' }, 'acme/site': { workMode: 'watch' }, 'o/r': { path: '/tmp/o-r', autonomy: { actions: { merge: 'ask' } } }, 'o/gone': { path: '/tmp/o-gone' } } }));
  const owned = (name: string, extra = {}) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE', ...extra });
  // The default branch's cedarloom.json by repository; one without an entry has none.
  const data = {
    owned: { acme: [...['acme/site', 'acme/d', 'acme/c', 'acme/b', 'acme/a', 'acme/old'].map((name) => owned(name)), owned('acme/fork', { isFork: true }), owned('acme/api', { viewerPermission: 'READ' })] },
    files: { 'acme/a/cedarloom.json': '{ "autonomy": { "actions": { "merge": "ask" } } }', 'acme/c/cedarloom.json': '{ "autonomy": { "level": "low" } }', 'acme/d/cedarloom.json': '{}' },
  };
  const host = fakeHost<HostData>(home, hostAnswer, data);
  const list = () => cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  const out = list();
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual({ repos: JSON.parse(out.stdout).repos.map(({ repo, workMode, merges }: { repo: string; workMode: string; merges: string }) => ({ repo, workMode, merges })) }, { repos: [
    { repo: 'acme/a', workMode: 'fix', merges: 'none' }, { repo: 'acme/b', workMode: 'fix', merges: 'high' }, { repo: 'acme/c', workMode: 'fix', merges: 'low' },
    { repo: 'acme/d', workMode: 'fix', merges: 'high' }, { repo: 'acme/site', workMode: 'watch', merges: 'high' }, { repo: 'o/gone', workMode: 'fix', merges: 'high' },
    { repo: 'o/r', workMode: 'fix', merges: 'none' },
  ] });
  // A file the host does not read ends the command.
  host.host({ ...data, unread: ['acme/b'] });
  const failed = list();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /acme\/b: cedarloom.json not read: .*Something went wrong/);
});
