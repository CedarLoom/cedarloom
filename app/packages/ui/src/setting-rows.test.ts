import { type ProjectSettings, type SchemaNode, type SettingsRead } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { appliesWithout, ownerRows, projectRows, type SettingRow, reviewedNow, setHere } from './setting-rows.ts';

const count: SchemaNode = { type: 'integer' };
const risk: SchemaNode = { enum: ['critical', 'high'] };
const whole: SchemaNode = { type: 'object' };
const entry: SchemaNode = {
  properties: {
    workMode: { enum: ['off', 'active'] },
    autonomy: { properties: { level: risk, actions: whole } },
    maxWorkers: { ...count, default: 'auto' },
    maxOpenPullRequests: count,
  },
};
const entries: SchemaNode = { patternProperties: { '.': entry } };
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
    repos: { ...entries, 'x-scopes': ['user'] },
    owners: { ...entries, 'x-scopes': ['user'] },
  },
};
const read: SettingsRead = {
  schema,
  repo: 'acme/site',
  sources: { stacks: 'user', daysKept: 'owner' },
  resolved: {},
  inEffect: { stacks: true, daysKept: 21 },
  values: {
    user: {
      stacks: true,
      owners: { acme: { workMode: 'maintain', maxOpenPullRequests: 8 } },
      repos: { 'acme/site': { maxWorkers: 2 } },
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
  key: ['repos', 'acme/site', name],
});
const project: ProjectSettings = {
  repo: 'acme/site',
  acts: { holds: [], rows: [] },
  settings: {
    workMode: { value: 'active', ...by('default', 'workMode') },
    whoseWork: { value: 'all', ...by('default', 'whoseWork') },
    priority: { value: 'normal', ...by('default', 'priority') },
    'autonomy.level': { value: 'none', ...by('default', 'autonomy') },
    session: { value: 'plain', ...by('default', 'session') },
    maxWorkers: { value: 2, ...by('user', 'maxWorkers') },
    maxOpenPullRequests: { value: 20, ...by('default', 'maxOpenPullRequests') },
    maxTokensPerWeek: { value: false, ...by('default', 'maxTokensPerWeek') },
    areas: { value: {}, ...by('default', 'areas') },
    try: { value: [], ...by('default', 'try') },
    'flow.default': { value: 'builtin/implement', layer: 'default', key: ['flow', 'default'] },
    'flow.select': { value: [], layer: 'default', key: ['flow', 'select'] },
  },
};

// The value in effect, its layer and what the place holds.
const shown = (rows: SettingRow[], id: string): unknown => {
  const row = rows.find((one) => one.id === id);
  return row && [row.value, row.origin, row.field?.value];
};

const back = (rows: SettingRow[], id: string): unknown => rows.find((one) => one.id === id)?.back;

it('a limit in the repository is written to its key of cedarloom.json, and one of the local copy shows beside the value in effect', () => {
  const copied = { ...read, values: { ...read.values, project: { limits: { maxWorkers: 1 } } } };
  const rows = projectRows(copied, project, 'project');
  expect(rows.find(({ id }) => id === 'maxWorkers')).toMatchObject({ value: 2, copy: 1, field: { value: 1 } });
  expect(rows.find(({ id }) => id === 'maxWorkers')?.field?.path).toEqual(['limits', 'maxWorkers']);
  expect(rows.find(({ id }) => id === 'daysKept')?.field).toBeNull();
});

it('a tighter limit of the organization is the one that counts for a repository, and only what a place sets is its own', () => {
  const rows = projectRows(read, project, 'local');
  expect(rows.find(({ id }) => id === 'maxOpenPullRequests')).toMatchObject({ value: 8, origin: 'owner', limit: 8 });
  const own = ['repos', 'acme/site'];
  expect(rows.filter(({ id }) => setHere(read, own, ['local', 'project'], id)).map(({ id }) => id)).toEqual([
    'maxWorkers',
  ]);
  expect(setHere(read, null, ['owner'], 'daysKept')).toBe(true);
  expect(setHere(read, null, ['local', 'project'], 'daysKept')).toBe(false);
});

it('the level of autonomy of an entry goes over the one of the user config', () => {
  const user = {
    autonomy: { level: 'high' },
    owners: { acme: { workMode: 'maintain', autonomy: { level: 'critical' } } },
  };
  const set = { ...read, values: { ...read.values, user } };
  expect(shown(ownerRows(set, 'acme'), 'autonomy.level')).toEqual(['critical', 'owner', 'critical']);
  expect(back(ownerRows(set, 'acme'), 'autonomy.level')).toEqual({ value: 'high', origin: 'user' });
  const level = projectRows(set, project, 'project').find(({ id }) => id === 'autonomy.level');
  expect(level?.field?.path).toEqual(['autonomy', 'level']);
});

it('actions show what each layer sets, as one setting for this machine and in the repository', () => {
  const actions = { merge: { upTo: 'high' }, ready: { block: [{ label: 'x' }] }, release: 'ask' };
  const site = { autonomy: { actions } };
  const user = {
    owners: { acme: { autonomy: { actions: { merge: { upTo: 'low', answer: 'allow' }, ready: { upTo: 'low' } } } } },
    repos: { 'acme/site': site },
  };
  const set = { ...read, values: { ...read.values, user } };
  const local = projectRows(set, project, 'local').filter(({ id }) => id.startsWith('autonomy.actions'));
  expect(local.map(({ id, value, origin }) => [id, value, origin])).toEqual([
    [
      'autonomy.actions',
      { merge: { upTo: 'high' }, ready: { upTo: 'low', block: [{ label: 'x' }] }, release: 'ask' },
      'local',
    ],
  ]);
  const inRepository = projectRows(set, project, 'project').filter(({ id }) => id.startsWith('autonomy.actions'));
  expect(inRepository.map(({ id, field }) => [id, field?.path])).toEqual([
    ['autonomy.actions', ['autonomy', 'actions']],
  ]);
});

it('the gates of a project count by its own rules over yours, and of an organization also where a repository sets the flow itself', () => {
  const rule = { when: { risk: ['critical'] }, template: 'builtin/implement-review' };
  const values = {
    ...read.values,
    user: { flow: { default: 'builtin/implement' } },
    project: { flow: { select: [rule] } },
  };
  expect(reviewedNow({ values }, [])).toEqual(['critical']);
  expect(reviewedNow({ values }, [{ key: 'flow.gates.review', by: ['acme/app'] }])).toEqual(['critical']);
  expect(reviewedNow({ values }, [{ key: 'flow.select', by: ['acme/app'] }])).toHaveLength(4);
});

it('without a work mode an entry follows its owner, and is off where nothing else has the watcher poll it', () => {
  const user = {
    owners: { Acme: { workMode: 'active' }, idle: { stacks: false } },
    repos: { 'acme/site': {}, 'idle/site': {}, 'idle/app': { path: '/work/app' } },
  };
  const without = (...path: string[]) =>
    appliesWithout({ ...read, values: { ...read.values, user } }, { path: [...path, 'workMode'], node: {} });
  expect(without('repos', 'acme/site')).toBe('active');
  expect(without('owners', 'idle')).toBe('off');
  expect(without('repos', 'idle/site')).toBe('off');
  expect(without('repos', 'idle/app')).toBeUndefined();
});
