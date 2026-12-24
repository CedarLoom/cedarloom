import { type ProjectSettings, type SchemaNode, type SettingsRead } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { ownerRows, projectRows, type SettingRow } from './setting-rows.ts';

const count: SchemaNode = { type: 'integer' };
const risk: SchemaNode = { enum: ['critical', 'elevated'] };
const entry: SchemaNode = {
  properties: {
    workMode: { enum: ['watch', 'build'] },
    needsHuman: risk,
    maxWorkers: count,
    maxOpenPullRequests: count,
  },
};
const repos: SchemaNode = { patternProperties: { '.': entry } };
const schema: SchemaNode = {
  properties: {
    needsHuman: { ...risk, 'x-scopes': ['user', 'project'] },
    merge: { type: 'boolean', 'x-scopes': ['user', 'owner', 'local', 'project'] },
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
    needsHuman: { value: 'critical', ...by('default', 'needsHuman') },
    session: { value: 'plain', ...by('default', 'session') },
    maxWorkers: { value: 2, ...by('user', 'maxWorkers') },
    maxOpenPullRequests: { value: 8, ...by('user', 'maxOpenPullRequests') },
    areas: { value: {}, ...by('default', 'areas') },
    'flow.default': { value: 'builtin/implement', layer: 'default', key: ['flow', 'default'] },
    'flow.select': { value: [], layer: 'default', key: ['flow', 'select'] },
  },
};

// The value in effect, its layer and what the place holds, which a Reset removes.
const shown = (rows: SettingRow[], id: string): unknown => {
  const row = rows.find((one) => one.id === id);
  return row && [row.value, row.origin, row.field?.value];
};

it('a row names where its value comes from and what a Reset removes', () => {
  const local = projectRows(read, project, 'local');
  expect(shown(local, 'maxWorkers')).toEqual([2, 'local', 2]);
  expect(shown(local, 'maxOpenPullRequests')).toEqual([8, 'owner', undefined]);
  expect(shown(local, 'workMode')).toEqual(['build', 'default', undefined]);
  expect(shown(local, 'merge')).toEqual([true, 'user', undefined]);
  expect(shown(local, 'daysKept')).toEqual([21, 'owner', undefined]);
  expect(shown(ownerRows(read, 'Acme'), 'maxOpenPullRequests')).toEqual([8, 'owner', 8]);
});

it('a limit in the repository is written to its key of cedarloom.json', () => {
  const rows = projectRows(read, project, 'project');
  expect(rows.find(({ id }) => id === 'maxWorkers')?.field?.path).toEqual(['limits', 'maxWorkers']);
  expect(rows.find(({ id }) => id === 'daysKept')?.field).toBeNull();
});

it('needsHuman of the user config decides for every project, so no entry offers a change', () => {
  const own = { ...read, values: { ...read.values, user: { ...read.values.user, needsHuman: 'elevated' } } };
  expect(projectRows(own, project, 'local').find(({ id }) => id === 'needsHuman')?.field).toBeNull();
  expect(shown(ownerRows(own, 'acme'), 'needsHuman')).toEqual(['elevated', 'user', undefined]);
});
