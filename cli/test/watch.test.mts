import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Edit, edit } from '../src/config-edit.mts';
import type { Doc } from '../src/values.mts';
import { fakeHost, type HostData, hostAnswer, setup } from './fixtures.mts';

test('cli: watch add and remove keep one entry per repository, and removing one of a watched owner leaves it alone until it is added again', () => {
  let doc: Doc = { repos: { 'acme/site': { path: '/srv/site' }, 'me/dots': { path: '/srv/dots' } } };
  for (const change of [
    { name: 'watch add', target: 'acme' }, { name: 'watch add', target: 'acme/api', path: '/srv/api' }, { name: 'watch remove', target: 'acme/site' },
    { name: 'watch add', target: 'acme/site' }, { name: 'watch remove', target: 'me/dots' },
  ] satisfies Edit[]) doc = edit(doc, change);
  assert.deepEqual(doc, { owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/site': { path: '/srv/site' }, 'acme/api': { path: '/srv/api' } } });
  const removed = edit(structuredClone(doc), { name: 'watch remove', target: 'acme/site' });
  assert.deepEqual(removed, { owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/site': { path: '/srv/site', watched: false }, 'acme/api': { path: '/srv/api' } } });
  for (const change of [{ name: 'mode', target: 'acme/site', mode: 'active' }, { name: 'merge', on: true, target: 'acme/site' }, { name: 'watch remove', target: 'acme/site' }] satisfies Edit[]) assert.throws(() => edit(structuredClone(removed), change), /acme\/site: not watched/, change.name);
  assert.deepEqual(edit(removed, { name: 'watch add', target: 'acme/site' }), doc);
  // watch add leaves each work mode as it is.
  const off = { owners: { acme: { workMode: 'off' } }, repos: { 'acme/api': { workMode: 'off', watched: false } } };
  assert.deepEqual(edit(off, [{ name: 'watch add', target: 'acme' }, { name: 'watch add', target: 'acme/api' }]), { owners: { acme: { workMode: 'off' } }, repos: { 'acme/api': { workMode: 'off' } } });
  // Without a path and a watched owner, its work mode has the watcher poll it.
  assert.deepEqual(edit({}, { name: 'watch add', target: 'other/x' }), { repos: { 'other/x': { workMode: 'maintain' } } });
  assert.deepEqual(edit({ ...doc, stacks: true }, { name: 'watch remove', target: 'acme' }), { stacks: true });
});

test('cli: mode writes the mode in the entry of the owner or the repository, and refuses one not watched', () => {
  const doc: Doc = { owners: { Acme: { workMode: 'maintain' } }, repos: { 'Acme/site': { path: '/srv/site' }, 'o/r': { path: '/srv/r' } } };
  edit(doc, [{ name: 'mode', target: 'acme', mode: 'off' }, { name: 'mode', target: 'acme/site', mode: 'maintain' }, { name: 'mode', target: 'acme/api', mode: 'active' }, { name: 'mode', target: 'O/r', mode: 'off' }]);
  assert.deepEqual(doc, { owners: { Acme: { workMode: 'off' } }, repos: { 'Acme/site': { path: '/srv/site', workMode: 'maintain' }, 'acme/api': { workMode: 'active' }, 'o/r': { path: '/srv/r', workMode: 'off' } } });
  for (const target of ['other', 'other/x', 'o']) assert.throws(() => edit(doc, { name: 'mode', target, mode: 'maintain' }), /not watched, so it has no work mode/, target);
});

test('cli: mode refuses a repository of a watched owner that discovery skips', () => {
  const { home, file, cli } = setup(JSON.stringify({ owners: { acme: { workMode: 'maintain' } } }));
  const owned = (name: string, isFork = false) => ({ nameWithOwner: name, isArchived: false, isFork, viewerPermission: 'WRITE' });
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: [owned('acme/site'), owned('acme/fork', true)] } });
  const mode = (repo: string, to: string) => cli.env({ PATH: '/usr/bin:/bin' })('mode', repo, to);
  for (const repo of ['acme/fork', 'acme/typo']) assert.match(mode(repo, 'off').stderr, /not watched/, repo);
  assert.equal(mode('acme/site', 'off').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/site': { workMode: 'off' } } });
});

test('cli: watch remove refuses what is not watched and writes nothing, and removes a repository its host no longer finds without asking it', () => {
  const user = JSON.stringify({ owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/gone': { stacks: false }, 'o/site': { path: '/srv/site' } } });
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
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/gone': { stacks: false, watched: false }, 'acme/site': { watched: false } } });
});

test('cli: watch list gives each repository what merges by itself there, which its default branch\'s cedarloom.json tightens, and its mode, sorted by name', () => {
  const { home, cli } = setup(JSON.stringify({ autonomy: { level: 'high' }, owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/old': { watched: false }, 'acme/site': { workMode: 'off' }, 'o/r': { path: '/tmp/o-r', autonomy: { actions: { merge: 'ask' } } }, 'o/gone': { path: '/tmp/o-gone' } } }));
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
    { repo: 'acme/a', workMode: 'maintain', merges: 'none' }, { repo: 'acme/b', workMode: 'maintain', merges: 'high' }, { repo: 'acme/c', workMode: 'maintain', merges: 'low' },
    { repo: 'acme/d', workMode: 'maintain', merges: 'high' }, { repo: 'acme/site', workMode: 'off', merges: 'none' }, { repo: 'o/gone', workMode: 'maintain', merges: 'high' },
    { repo: 'o/r', workMode: 'maintain', merges: 'none' },
  ] });
  // A file the host does not read ends the command.
  host.host({ ...data, unread: ['acme/b'] });
  const failed = list();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /acme\/b: cedarloom.json not read: .*Something went wrong/);
});

test('cli: mode follow and --follow take out the own mode of the named repositories alone, keeping their other keys', () => {
  const { home, file, cli } = setup(JSON.stringify({ owners: { acme: { workMode: 'maintain', priority: 'low' } }, repos: { 'acme/a': { workMode: 'off', stacks: false }, 'acme/b': { workMode: 'active' }, 'acme/c': { workMode: 'off' }, 'o/r': { workMode: 'active' } } }));
  const mode = (...args: string[]) => cli.env({ PATH: '/usr/bin:/bin' })('mode', ...args);
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  // Refused as a whole: one repository not watched, one only its mode watches, another owner's.
  const before = readFileSync(file, 'utf8');
  for (const args of [['o/r', 'follow'], ['acme', 'off', '--follow', 'o/r'], ['acme/a', 'off', '--follow', 'acme/b']]) assert.notEqual(mode(...args).status, 0, args.join(' '));
  assert.equal(readFileSync(file, 'utf8'), before);
  const owned = (name: string) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE' });
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: ['acme/a', 'acme/b', 'acme/c'].map(owned) } });
  assert.equal(mode('acme', 'active', '--follow', 'Acme/A', '--follow', 'acme/b').status, 0);
  assert.deepEqual(read(), { owners: { acme: { workMode: 'active', priority: 'low' } }, repos: { 'acme/a': { stacks: false }, 'acme/c': { workMode: 'off' }, 'o/r': { workMode: 'active' } } });
  assert.equal(mode('acme/c', 'follow').status, 0);
  assert.deepEqual(read()['repos'], { 'acme/a': { stacks: false }, 'o/r': { workMode: 'active' } });
  // A fork has no other way to be watched than its own mode.
  writeFileSync(file, JSON.stringify({ owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/fork': { workMode: 'off' } } }));
  const forked = readFileSync(file, 'utf8');
  for (const args of [['acme/fork', 'follow'], ['acme', 'active', '--follow', 'acme/fork']]) assert.match(mode(...args).stderr, /cannot follow/, args.join(' '));
  assert.equal(readFileSync(file, 'utf8'), forked);
});

test('cli: watch list names where each mode comes from and the ready tickets that would start, without asking the host for them', () => {
  const { home, cli } = setup(JSON.stringify({ owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/own': { workMode: 'off' }, 'o/r': { path: '/tmp/o-r' } } }));
  const owned = (name: string) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE' });
  const host = fakeHost<HostData>(home, hostAnswer, { owned: { acme: [owned('acme/own'), owned('acme/site')] } });
  const issue = (number: number, labels: string[], blockers: string[] | null) => ({ number, title: 't', priority: null, size: null, labels, assignees: [], risk: null, goal: null, done: [], blockers });
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'ready.json'), JSON.stringify({ 'acme/own': { repo: 'acme/own', read: '2026-01-01T00:00:00Z', issues: [issue(1, [], []), issue(2, [], []), issue(3, [], ['#1']), issue(4, ['cl:needs-human'], null)] }, 'acme/site': { repo: 'acme/site', read: '2026-01-01T00:00:00Z', issues: [issue(1, [], []), issue(2, [], null)] } }));
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { repos, owners } = JSON.parse(out.stdout);
  assert.deepEqual(repos.map(({ repo, modeFrom, wouldStart }: Record<string, unknown>) => [repo, modeFrom, wouldStart]), [['acme/own', 'own', 2], ['acme/site', 'owner', null], ['o/r', 'default', null]]);
  assert.deepEqual(owners, [{ owner: 'acme', workMode: 'maintain' }]);
  assert.deepEqual([...new Set(host.calls().map(([, operation]) => operation))].sort(), ['defaultBranch', 'ownerRepositories']);
});


test('cli: watch list names a missing and an archived repository with the command that removes it, lists the others, and says nothing merges in work mode off', () => {
  const { home, cli } = setup(JSON.stringify({ autonomy: { level: 'high' }, repos: { 'o/gone': { path: '/tmp/o-gone' }, 'o/old': { path: '/tmp/o-old' }, 'o/off': { path: '/tmp/o-off', workMode: 'off' }, 'o/r': { path: '/tmp/o-r' } } }));
  fakeHost<HostData>(home, hostAnswer, { gone: ['o/gone'], archived: ['o/old'] });
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'list');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.trim().split('\n'), [
    'o/gone: not found on the host: deleted or moved, or your login cannot see it; to stop watching it: cedarloom watch remove o/gone',
    'o/off   off       merges nothing',
    'o/old: archived, so nothing merges there; to stop watching it: cedarloom watch remove o/old',
    'o/r     maintain  merges up to high risk',
  ]);
});

test('cli: watch restore puts back what the last watch remove took out, with all its settings', () => {
  const user = { owners: { acme: { workMode: 'active', priority: 'high' } }, repos: { 'acme/site': { path: '/srv/site', stacks: false }, 'o/r': { workMode: 'off' } } };
  const { home, file, cli } = setup(JSON.stringify(user));
  fakeHost<HostData>(home, hostAnswer, {});
  const watch = (...args: string[]) => cli.env({ PATH: '/usr/bin:/bin' })('watch', ...args);
  assert.equal(watch('remove', 'acme').status, 0);
  assert.equal(watch('add', 'o/new', '--mode', 'maintain').status, 0);
  assert.equal(watch('restore', 'acme').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: user.owners, repos: { ...user.repos, 'o/new': { workMode: 'maintain' } } });
  assert.match(watch('restore', 'acme').stderr, /no watch remove of it/);
  // One of the owner's repositories added again keeps its newer entry, and so does one added again alone.
  assert.equal(watch('remove', 'acme').status, 0);
  assert.equal(watch('add', 'acme/site', '/srv/new', '--mode', 'active').status, 0);
  assert.equal(watch('restore', 'acme').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).repos['acme/site'], { stacks: false, path: '/srv/new', workMode: 'active' });
  assert.equal(watch('remove', 'o/new').status, 0);
  assert.equal(watch('add', 'o/new', '--mode', 'active').status, 0);
  assert.match(watch('restore', 'o/new').stderr, /o\/new: watched again/);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).repos['o/new'].workMode, 'active');
});

test('cli: watch remove leaves the config as it was where what it takes out cannot be saved, in the folder the guard keeps', () => {
  const user = JSON.stringify({ repos: { 'o/r': { workMode: 'off' } } });
  const { home, file, cli } = setup(user);
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher', 'watch-removed.json'), { recursive: true });
  assert.notEqual(cli.env({ PATH: '/usr/bin:/bin' })('watch', 'remove', 'o/r').status, 0);
  assert.equal(readFileSync(file, 'utf8'), user);
});

test('cli: watch plan of an owner not yet watched leaves out what discovery skips and what the user left alone, and writes nothing', () => {
  const user = JSON.stringify({ repos: { 'acme/old': { watched: false } } });
  const { home, file, cli } = setup(user);
  fakeHost(home, (_capability: string, operation: string) => (operation === 'ownerRepositories' ? [{ nameWithOwner: 'acme/old', isArchived: false, isFork: false, viewerPermission: 'WRITE' }, { nameWithOwner: 'acme/copy', isArchived: false, isFork: true, viewerPermission: 'WRITE' }] : undefined));
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'plan', 'acme', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { repos, leftOut } = JSON.parse(out.stdout);
  assert.deepEqual({ repos, leftOut }, { repos: [], leftOut: [{ repo: 'acme/old', why: 'excluded' }, { repo: 'acme/copy', why: 'fork' }] });
  assert.equal(readFileSync(file, 'utf8'), user);
});

test('cli: watch plan takes an address on a supported host alone, and a fork of a watched owner as not watched', () => {
  const { home, cli } = setup(JSON.stringify({ owners: { acme: { workMode: 'maintain' } } }));
  fakeHost(home, (_capability: string, operation: string) => (operation === 'ownerRepositories' ? [{ nameWithOwner: 'acme/site', isArchived: false, isFork: false, viewerPermission: 'WRITE' }, { nameWithOwner: 'acme/copy', isArchived: false, isFork: true, viewerPermission: 'WRITE' }] : []));
  const plan = (value: string) => cli.env({ PATH: '/usr/bin:/bin' })('watch', 'plan', value, '--json');
  for (const [value, target, watched] of [['https://github.com/acme/site/', 'acme/site', true], ['github.com/acme/copy', 'acme/copy', false], ['https://github.com/acme', 'acme', true], ['git@github.com:o/r.git', 'o/r', false]] as const) {
    const out = plan(value);
    assert.equal(out.status, 0, out.stderr);
    const read = JSON.parse(out.stdout);
    assert.deepEqual([read.target, read.watched], [target, watched], value);
  }
  // Read as a name, it would add the repository of that name on GitHub.
  assert.match(plan('https://git.example.com/acme/site').stderr, /not a repository/);
  for (const value of ['https://gitlab.com/acme/site', 'gitlab.com/acme']) assert.match(plan(value).stderr, /on another host than your repository provider github/, value);
});

const owned = (name: string, extra = {}) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE', ...extra });

test('cli: watch add <owner> --dry-run lists what it would watch and what it would leave out with why, and writes nothing', () => {
  const user = JSON.stringify({ repos: { 'acme/gone': { watched: false }, 'acme/mine': { path: '/srv/mine' } } });
  const { home, file, cli } = setup(user);
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: [owned('acme/site'), owned('acme/fork', { isFork: true }), owned('acme/old', { isArchived: true }), owned('acme/read', { viewerPermission: 'READ' }), owned('acme/gone'), owned('acme/mine', { isFork: true })] } });
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'add', 'acme', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { owner: 'acme', watches: ['acme/site', 'acme/mine'], leftOut: [{ repo: 'acme/fork', reason: 'fork' }, { repo: 'acme/old', reason: 'archived' }, { repo: 'acme/read', reason: 'no-push' }, { repo: 'acme/gone', reason: 'removed' }] });
  assert.equal(readFileSync(file, 'utf8'), user);
});

test('cli: watch add takes a repository or its address that the host has, without a path or a watched owner, and names what it refuses by a code', () => {
  const { home, file, cli } = setup('{}\n');
  const data: HostData = { gone: ['o/gone'] };
  const host = fakeHost<HostData>(home, hostAnswer, data);
  const add = (target: string) => cli.env({ PATH: '/usr/bin:/bin' })('watch', 'add', target, '--json');
  const refused = (target: string) => JSON.parse(add(target).stdout).error;
  assert.deepEqual(refused('o/gone'), { code: 'repository.unknown', params: { repo: 'o/gone' } });
  assert.deepEqual(refused('https://git.example.com/o/r'), { code: 'host.unknown', params: {} });
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
  for (const [target, repo] of [['o/r', 'o/r'], ['https://github.com/o/web.git', 'o/web'], ['git@github.com:o/ssh.git', 'o/ssh']] as const) {
    const out = add(target);
    assert.deepEqual([out.status, JSON.parse(out.stdout)], [0, { target: repo, workMode: 'maintain' }], out.stderr);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { repos: { 'o/r': { workMode: 'maintain' }, 'o/web': { workMode: 'maintain' }, 'o/ssh': { workMode: 'maintain' } } });
  host.host({ offline: true });
  assert.deepEqual(refused('o/other'), { code: 'failed', params: {} });
});

test('cli: watch add codes a host without a login as login.missing with the command that logs in', () => {
  const { home, cli } = setup('{}\n');
  fakeHost(home, () => new Error('gh: To get started with GitHub CLI, please run:  gh auth login'));
  const out = cli.env({ PATH: '/usr/bin:/bin' })('watch', 'add', 'o/r', '--json');
  assert.deepEqual(JSON.parse(out.stdout), { error: { code: 'login.missing', params: { command: 'gh auth login' } } });
});

test('cli: watch remove returns the entries it changed, which config set puts back as they were', () => {
  const user = { owners: { acme: { workMode: 'maintain', priority: 'low' } }, repos: { 'acme/api': { stacks: false }, 'o/r.js': { path: '/srv/r', workMode: 'off' } } };
  const { home, file, cli } = setup(JSON.stringify(user));
  fakeHost<HostData>(home, hostAnswer, { owned: { acme: [owned('acme/site')] } });
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  for (const target of ['acme/site', 'o/r.js', 'acme']) {
    const before = read();
    const out = run('watch', 'remove', target, '--json');
    assert.equal(out.status, 0, out.stderr);
    const { removed } = JSON.parse(out.stdout) as { removed: { key: string; value: unknown }[] };
    assert.notDeepEqual(read(), before, target);
    for (const { key, value } of removed) assert.equal(run('config', 'set', key, JSON.stringify(value)).status, 0, key);
    assert.deepEqual(read(), before, target);
  }
});
