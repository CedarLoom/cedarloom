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
import { isRated, warningsOf } from './setting-rank.ts';
import { onTriggersPage, titleOf } from './setting-rows.ts';
import { PLACED, schemaSettings, searchSettings, topicOf } from './settings-topics.ts';
import { initialDraft, isActions, isOfGuardRules } from './settings-form.tsx';

const schema = SchemaNode.parse(JSON.parse(recorded));

// A value with two entries, where two names fit, of each map whose entries have settings of their own, so those are listed too.
const sampleOf = (node: SchemaNode | undefined): Record<string, JsonValue> => {
  const entries = Object.entries(node?.patternProperties ?? {})
    .filter(([pattern, { properties }]) => pattern !== '^//' && properties !== undefined)
    .flatMap(([pattern, entry]) => {
      const fits = ['acme', 'globex', 'acme/site', 'acme/app', 'custom-acme', 'custom-globex'].filter((one) =>
        compiled(pattern)?.test(one),
      );
      if (fits.length === 0) throw new Error(`no sample key for ${pattern}`);
      return fits.slice(0, 2).map((key): [string, JsonValue] => [key, sampleOf(entry)]);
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

// Models have their role cards, triggers their page and guard rules, of which a place only shows how many it sets, their topic.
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
  ['user', 'repos.acme/site.autonomy.actions'],
  ['owner', 'stacks'],
  ['local', 'stacks'],
  ['project', 'autonomy.actions'],
  ['host', 'cpu.holdPct'],
] as const)('every setting of the scope %s has a control', (scope, one) => {
  expect(settingFields(read, scope).map(({ path }) => path.join('.'))).toContain(one);
  expect(without(scope)).toEqual([]);
});

// The Triggers page and the Guards topic ask about these themselves.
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

it.each([['user', 'host'], ['owner'], ['local'], ['project']] as const)(
  'no two rows of a topic share a name: %s',
  (...scopes) => {
    const names = scopes
      .flatMap((scope) => settingFields(read, scope))
      .filter((field) => !isElsewhere(field))
      .map((field) => `${topicOf(field.path.join('.'))?.topic ?? ''}: ${titleOf(field) ?? ''}`);
    expect(names).toContain('guards: globex: Command inputs');
    expect(names.filter((name, at) => names.indexOf(name) !== at)).toEqual([]);
  },
);

it('a harmless setting warns of nothing, and an entry only of what its own key affects', () => {
  const fields = settingFields(read, 'user');
  const warned = (key: string): string[] | undefined => {
    const field = fields.find(({ path }) => path.join('.') === key);
    return field && warningsOf(field);
  };
  expect(warned('maxWorkers')).toEqual([]);
  expect(warned('repos.acme/site.maxWorkers')).toEqual([]);
  expect(warned('workerPermissionMode')).toEqual(['security']);
  expect(warned('repos.acme/site.workMode')).toEqual(['security', 'merging']);
  expect(warned('repos.acme/site.path')).toEqual(['security']);
});

const found = schemaSettings(read);
// The keys as the schema itself names them, so none a list of settings leaves out is missed.
const named = [
  ...Object.keys(schema.properties ?? {}).filter((key) => key !== 'features'),
  ...Object.keys(schema.properties?.['features']?.properties ?? {}).map((name) => `features.${name}`),
  ...Object.keys(schema['x-host']?.properties ?? {}),
];

it('every key of the schema has a topic, and the search finds it by its key', () => {
  expect(found.length).toBeGreaterThan(100);
  expect(named).toEqual(expect.arrayContaining(['autonomy', 'features.judge', 'priority', 'repos', 'cpu']));
  expect(named.filter((name) => !found.some(({ key }) => key === name || key.startsWith(`${name}.`)))).toEqual([]);
  expect(found.filter(({ key }) => topicOf(key) === undefined).map(({ key }) => key)).toEqual([]);
  const lost = found.filter((one) => !searchSettings(found, one.key).includes(one));
  expect(lost.map(({ key }) => key)).toEqual([]);
});

it('no key is named by two topics', () => {
  const keys = PLACED.map(([key]) => key);
  expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([]);
});

it('a key no topic names has none, and a longer key of a topic wins over a shorter one', () => {
  expect(topicOf('notASetting')).toBeUndefined();
  expect(topicOf('watch.notASetting')).toBeUndefined();
  expect(topicOf('features.notASetting')).toBeUndefined();
  expect(topicOf('flow.points.merge')).toEqual({ topic: 'review', rare: true });
  expect(topicOf('flow.default')).toEqual({ topic: 'review', rare: false });
});

it('the search finds a setting by a common word', () => {
  expect(searchSettings(found, 'parallel').map(({ key }) => key)).toContain('maxWorkers');
});
