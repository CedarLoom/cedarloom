import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeHost, type HostData, hostAnswer, setup } from './fixtures.mts';

test('cli: project prints each setting of a watched repository with the layer it comes from and the key that sets it there', () => {
  const { home, cli } = setup(JSON.stringify({
    maxWorkers: 4, merge: true, needsHuman: 'never', repos: { 'Acme/site': { flow: { default: 'builtin/implement' } } },
    watch: { owners: { acme: { workMode: 'watch', priority: 'low', repos: { 'acme/site': { workMode: 'fix', maxWorkers: 'auto', areas: { web: { paths: ['web/**'], maxWorkers: 1 } } } } } } },
  }));
  fakeHost<HostData>(home, hostAnswer, { owned: {}, files: { 'acme/site/cedarloom.json': '{ "merge": false }' } });
  const project = (repo: string) => cli.env({ PATH: '/usr/bin:/bin' })('project', repo, '--json');
  const out = project('acme/site');
  assert.equal(out.status, 0, out.stderr);
  const entry = ['watch', 'owners', 'acme', 'repos', 'acme/site'];
  assert.deepEqual(JSON.parse(out.stdout), { repo: 'acme/site', settings: {
    workMode: { value: 'fix', layer: 'user', key: [...entry, 'workMode'] },
    merge: { value: false, layer: 'project', key: ['repos', 'Acme/site', 'merge'] },
    priority: { value: 'low', layer: 'user', key: [...entry, 'priority'] },
    // The top level overrides every entry.
    needsHuman: { value: 'never', layer: 'user', key: ['needsHuman'] },
    session: { value: 'plain', layer: 'default', key: [...entry, 'session'] },
    // The entry's own, though the default is the same.
    maxWorkers: { value: 'auto', layer: 'user', key: [...entry, 'maxWorkers'] },
    maxOpenPullRequests: { value: 20, layer: 'default', key: [...entry, 'maxOpenPullRequests'] },
    areas: { value: { web: { paths: ['web/**'], maxWorkers: 1 } }, layer: 'user', key: [...entry, 'areas'] },
    'flow.default': { value: 'builtin/implement', layer: 'local', key: ['repos', 'Acme/site', 'flow', 'default'] },
    'flow.select': { value: [], layer: 'default', key: ['repos', 'Acme/site', 'flow', 'select'] },
  } });
  const unwatched = project('o/r');
  assert.equal(unwatched.status, 1);
  assert.match(unwatched.stderr, /o\/r: not watched/);
});
