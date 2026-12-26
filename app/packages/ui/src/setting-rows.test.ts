import { type ProjectSettings, type SchemaNode, type SettingsRead } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { guardRulesText } from './back-link.tsx';
import { ownerRows, projectRows, type SettingRow } from './setting-rows.ts';

const count: SchemaNode = { type: 'integer' };
const risk: SchemaNode = { enum: ['critical', 'high'] };
const whole: SchemaNode = { type: 'object' };
const entry: SchemaNode = {
  properties: {
    workMode: { enum: ['watch', 'build'] },
    autonomy: { properties: { level: risk, actions: whole } },
    maxWorkers: { ...count, default: 'auto' },
    maxOpenPullRequests: count,
  },
};
const repos: SchemaNode = { patternProperties: { '.': entry } };
const schema: SchemaNode = {
  properties: {
    autonomy: {
      properties: { level: risk, actions: whole },
      'x-scopes': ['user', 'project'],
      'x-project': {
        properties: {
          level: risk,
          actions: { ...whole, propertyNames: { enum: ['merge', 'release'] }, properties: { release: risk } },
        },
      },
    },
    merge: { type: 'boolean', 'x-scopes': ['user', 'owner', 'local', 'project'] },
    maxOpenPullRequests: { ...count, default: 20, 'x-scopes': ['user'] },
    daysKept: { ...count, 'x-scopes': ['user', 'owner', 'local'] },
    limits: { properties: { maxWorkers: count }, 'x-scopes': ['project'] },
    watch: {
      properties: { repos, owners: { patternProperties: { '.': { properties: { ...entry.properties, repos } } } } },
      'x-scopes': ['user'],
    },
  },
};
const read: SettingsRead = {
  schema,
  repo: 'acme/site',
  sources: { merge: 'user', daysKept: 'owner' },
  resolved: {},
  inEffect: { merge: true, daysKept: 21 },
  values: {
    user: {
      merge: true,
      watch: { owners: { acme: { maxOpenPullRequests: 8, repos: { 'acme/site': { maxWorkers: 2 } } } } },
    },
    owner: { daysKept: 21 },
    local: {},
    project: {},
  },
  hidden: { user: [], owner: [], local: [], project: [] },
  host: { file: '/state/host.json', values: {}, error: null },
};

const by = (layer: 'default' | 'user', name: string) => ({
  layer,
  key: ['watch', 'owners', 'acme', 'repos', 'acme/site', name],
});
const project: ProjectSettings = {
  repo: 'acme/site',
  settings: {
    workMode: { value: 'build', ...by('default', 'workMode') },
    merge: { value: true, layer: 'user', key: ['merge'] },
    priority: { value: 'normal', ...by('default', 'priority') },
    'autonomy.level': { value: 'none', ...by('default', 'autonomy') },
    session: { value: 'plain', ...by('default', 'session') },
    maxWorkers: { value: 2, ...by('user', 'maxWorkers') },
    maxOpenPullRequests: { value: 20, ...by('default', 'maxOpenPullRequests') },
    areas: { value: {}, ...by('default', 'areas') },
    'flow.default': { value: 'builtin/implement', layer: 'default', key: ['flow', 'default'] },
    'flow.select': { value: [], layer: 'default', key: ['flow', 'select'] },
  },
};

// The value in effect, its layer and what the place holds.
const shown = (rows: SettingRow[], id: string): unknown => {
  const row = rows.find((one) => one.id === id);
  return row && [row.value, row.origin, row.field?.value];
};

it('a row names where its value comes from and what the place holds', () => {
  const local = projectRows(read, project, 'local');
  expect(shown(local, 'maxWorkers')).toEqual([2, 'local', 2]);
  // The organization's limit counts all its projects together.
  expect(shown(local, 'maxOpenPullRequests')).toEqual([20, 'default', undefined]);
  expect(shown(local, 'workMode')).toEqual(['build', 'default', undefined]);
  expect(shown(local, 'merge')).toEqual([true, 'user', undefined]);
  expect(shown(local, 'daysKept')).toEqual([21, 'owner', undefined]);
  expect(shown(ownerRows(read, 'Acme'), 'maxOpenPullRequests')).toEqual([8, 'owner', 8]);
  expect(shown(ownerRows(read, 'Acme'), 'maxWorkers')).toEqual(['auto', 'default', undefined]);
});

it('a project counts the guard rules of every config that holds, and lists no part of an own one', () => {
  const rule: SchemaNode = { properties: { enabled: { type: 'boolean' }, action: { enum: ['refuse', 'ask'] } } };
  const guard: SchemaNode = {
    properties: { rules: { patternProperties: { '^(?!custom-)': rule, '^custom-': rule } } },
    'x-scopes': ['user', 'owner', 'local', 'project'],
  };
  const own = { match: [{ command: 'psql' }] };
  const values: SettingsRead['values'] = {
    user: { guard: { rules: { '//': 'mine', 'github-merge': { action: 'ask' }, 'custom-a': own, 'custom-b': own } } },
    owner: { guard: { rules: { 'custom-a': { action: 'refuse' }, 'github-merge': { action: 'refuse' } } } },
    local: {},
    project: { guard: { rules: { 'custom-b': own, 'git-tag-push': { action: 'refuse' } } } },
  };
  const rows = projectRows(
    { ...read, values, schema: { properties: { ...schema.properties, guard } } },
    project,
    'local',
  );
  const row = rows.find(({ id }) => id === 'guard.rules');
  expect(guardRulesText(row?.value)).toBe('2 rules changed, 3 own rules');
  expect(row?.origin).toBe('project');
  expect(guardRulesText(row?.back.value)).toBe('2 rules changed, 3 own rules');
  expect(rows.filter(({ id }) => id.includes('custom-'))).toEqual([]);
});

const back = (rows: SettingRow[], id: string): unknown => rows.find((one) => one.id === id)?.back;

it('what applies without the value of a place is the next one that sets it, else the default', () => {
  const user = { ...read.values.user, daysKept: 30, autonomy: { actions: { merge: 'ask' } } };
  const values = { ...read.values, user, local: { daysKept: 5 }, project: { daysKept: 7 } };
  const set = { ...read, values };
  const local = projectRows(set, project, 'local');
  expect(back(local, 'daysKept')).toEqual({ value: 7, origin: 'project' });
  expect(back(projectRows(set, project, 'project'), 'daysKept')).toEqual({ value: 5, origin: 'local' });
  expect(back(ownerRows(set, 'acme'), 'daysKept')).toEqual({ value: 30, origin: 'user' });
  expect(back(local, 'maxWorkers')).toEqual({ value: 'auto', origin: 'default' });
  expect(back(local, 'maxOpenPullRequests')).toEqual({ value: 20, origin: 'default' });
  // The limit of the entry holds again without the one of cedarloom.json.
  expect(back(projectRows(set, project, 'project'), 'maxWorkers')).toEqual({ value: 2, origin: 'local' });
  expect(back(local, 'autonomy.actions')).toEqual({ value: { merge: 'ask' }, origin: 'user' });
});

it('a limit in the repository is written to its key of cedarloom.json, and one of the local copy shows beside the value in effect', () => {
  const copied = { ...read, values: { ...read.values, project: { limits: { maxWorkers: 1 } } } };
  const rows = projectRows(copied, project, 'project');
  expect(rows.find(({ id }) => id === 'maxWorkers')).toMatchObject({ value: 2, copy: 1, field: { value: 1 } });
  expect(rows.find(({ id }) => id === 'maxWorkers')?.field?.path).toEqual(['limits', 'maxWorkers']);
  expect(rows.find(({ id }) => id === 'daysKept')?.field).toBeNull();
});

it('the level of autonomy of an entry goes over the one of the user config', () => {
  const user = { autonomy: { level: 'high' }, watch: { owners: { acme: { autonomy: { level: 'critical' } } } } };
  const set = { ...read, values: { ...read.values, user } };
  expect(shown(ownerRows(set, 'acme'), 'autonomy.level')).toEqual(['critical', 'owner', 'critical']);
  expect(back(ownerRows(set, 'acme'), 'autonomy.level')).toEqual({ value: 'high', origin: 'user' });
  const level = projectRows(set, project, 'project').find(({ id }) => id === 'autonomy.level');
  expect(level?.field?.path).toEqual(['autonomy', 'level']);
});

it('actions show what each layer sets, as one setting for this machine and in the repository', () => {
  const actions = { merge: { critical: 'ask' }, release: 'ask' };
  const site = { autonomy: { actions } };
  const watch = { owners: { acme: { autonomy: { actions: { merge: 'notify' } }, repos: { 'acme/site': site } } } };
  const set = { ...read, values: { ...read.values, user: { watch } } };
  const local = projectRows(set, project, 'local').filter(({ id }) => id.startsWith('autonomy.actions'));
  expect(local.map(({ id, value, origin }) => [id, value, origin])).toEqual([
    [
      'autonomy.actions',
      { merge: { low: 'notify', medium: 'notify', high: 'notify', critical: 'ask' }, release: 'ask' },
      'local',
    ],
  ]);
  const inRepository = projectRows(set, project, 'project').filter(({ id }) => id.startsWith('autonomy.actions'));
  expect(inRepository.map(({ id, field }) => [id, field?.path])).toEqual([
    ['autonomy.actions', ['autonomy', 'actions']],
  ]);
});
