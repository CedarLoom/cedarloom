import {
  type JsonValue,
  SchemaNode,
  type SettingField,
  type SettingScope,
  settingFields,
  type SettingsRead,
} from '@cedarloom/core';
import { expect, it } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- the text of a recorded answer of cedarloom, no code of another package
import recorded from '../../use-cases/src/fixtures/config-schema.json?raw';
import { compiled } from './setting-draft.ts';
import { isRated } from './setting-rank.ts';
import { onTriggersPage } from './setting-rows.ts';
import { initialDraft, isActions, isOfGuardRules } from './settings-form.tsx';

const schema = SchemaNode.parse(JSON.parse(recorded));

// A value with one entry of each map whose entries have settings of their own, so those are listed too.
const sampleOf = (node: SchemaNode | undefined): Record<string, JsonValue> => {
  const entries = Object.entries(node?.patternProperties ?? {})
    .filter(([pattern, { properties }]) => pattern !== '^//' && properties !== undefined)
    .map(([pattern, entry]): [string, JsonValue] => {
      const key = ['acme', 'acme/site', 'custom-acme'].find((one) => compiled(pattern)?.test(one));
      if (key === undefined) throw new Error(`no sample key for ${pattern}`);
      return [key, sampleOf(entry)];
    });
  const held = Object.entries(node?.properties ?? {}).map(([key, one]): [string, JsonValue] => [key, sampleOf(one)]);
  return Object.fromEntries([...held, ...entries]);
};

const all = sampleOf(schema);
const read: SettingsRead = {
  schema,
  values: { user: all, owner: all, local: all, project: all },
  hidden: { user: [], owner: [], local: [], project: [] },
  sources: {},
  resolved: {},
  inEffect: {},
  repo: 'acme/site',
  host: { file: '/state/host.json', values: sampleOf(schema['x-host']), error: null },
};

// The settings of the user config's own actions table and levels, which the autonomy block edits.
const BLOCK = new Set(['autonomy.level', 'autonomy.actions', 'autonomy.levels']);

// Models have their cards in the Agents tab, triggers their page and guard rules, of which a place only shows how many it sets, their tab.
const isElsewhere = (field: SettingField): boolean =>
  field.path[0] === 'models' || onTriggersPage(field) || isOfGuardRules(field);

// The settings no control edits.
const without = (scope: SettingScope): string[] =>
  settingFields(read, scope)
    .filter((field) => !isElsewhere(field))
    .filter((field) =>
      scope === 'user' && field.path[0] === 'autonomy'
        ? !BLOCK.has(field.path.join('.'))
        : !isActions(field) && initialDraft(field).kind === 'none',
    )
    .map(({ path }) => path.join('.'));

it.each([
  ['user', 'watch.owners.acme.repos.acme/site.autonomy.actions'],
  ['owner', 'stacks'],
  ['local', 'stacks'],
  ['project', 'autonomy.actions'],
  ['host', 'maxWorkers'],
] as const)('every setting of the scope %s has a control', (scope, one) => {
  expect(settingFields(read, scope).map(({ path }) => path.join('.'))).toContain(one);
  expect(without(scope)).toEqual([]);
});

// The Triggers page and the Guards tab ask about these themselves.
const isAskedElsewhere = (field: SettingField): boolean =>
  onTriggersPage(field) || field.path.join('.').startsWith('guard.rules.custom-');

it.each(['user', 'owner', 'local', 'project', 'host'] as const)(
  'every setting of the scope %s says which direction is looser, or that none is',
  (scope) => {
    const unrated = settingFields(read, scope).filter((field) => !isAskedElsewhere(field) && !isRated(field.path));
    expect(unrated.map(({ path }) => path.join('.'))).toEqual([]);
  },
);

it('every feature says so too', () => {
  const features = Object.keys(schema.properties?.['features']?.properties ?? {});
  expect(features).toContain('guard');
  expect(features.filter((feature) => !isRated(['features', feature]))).toEqual([]);
});
