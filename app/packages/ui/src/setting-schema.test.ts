import {
  type JsonValue,
  SchemaNode,
  type SettingField,
  type SettingScope,
  settingFields,
  type SettingsRead,
} from '@cedarloom/core';
import { expect, it } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- what cedarloom prints, no code of another package
import { configSchemaText } from '../../use-cases/src/fixtures/config-schema.js';
import { compiled } from './setting-draft.ts';
import { germanOf, inGerman } from './schema-text.ts';
import { isRated, warningsOf } from './setting-rank.ts';
import { appliesWithout, onTriggersPage, titleOf } from './setting-rows.ts';
import { isOfProjects, PLACED, schemaSettings, searchSettings, topicOf } from './settings-topics.ts';
import { initialDraft, isActions, isOfGuardRules } from './settings-form.tsx';

const schema = SchemaNode.parse(JSON.parse(configSchemaText()));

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
      scope === 'user' && BLOCK.has(field.path.join('.'))
        ? false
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

// Taken as never, a looser class of a project would be saved without a question.
it.each([
  ['the top level', { autonomy: { approvePlans: 'critical' } }, 'critical'],
  ['its organization', { owners: { acme: { autonomy: { approvePlans: 'medium' } } } }, 'medium'],
  ['the default', {}, 'never'],
] as const)('a project that sets no class of approved plans takes the one of %s', (_, set, expected) => {
  const user = { ...set, repos: { 'acme/site': { autonomy: {} } } };
  const at = { ...read, values: { ...read.values, user } };
  const field = settingFields(at, 'user').find(
    ({ path }) => path.join('.') === 'repos.acme/site.autonomy.approvePlans',
  );
  expect(field && appliesWithout(at, field)).toBe(expected);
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
    const german = scopes
      .flatMap((scope) => settingFields({ ...read, schema: inGerman(schema) }, scope))
      .filter((field) => !isElsewhere(field))
      .map((field) => `${topicOf(field.path.join('.'))?.topic ?? ''}: ${titleOf(field) ?? ''}`);
    expect(german.filter((name, at) => german.indexOf(name) !== at)).toEqual([]);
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

// The texts Settings shows of a setting: of its node and of every input under it, but what is rarely needed.
const textsOf = (root: SchemaNode, node: SchemaNode, key: string): [string, string][] => {
  if (topicOf(key)?.rare === true) return [];
  if (node.$ref !== undefined) {
    const { $ref, ...beside } = node;
    const target = root.$defs?.[$ref.replace('#/$defs/', '')];
    return textsOf(root, { ...target, ...beside }, key);
  }
  const forms = [...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.prefixItems ?? [])];
  const unnamed = [node.items, node.additionalProperties, ...Object.values(node.patternProperties ?? {}), ...forms];
  return [
    // A title that only spells the form of a value, such as `{ agent, model }`, has no words to translate.
    ...[node.title, node.description].flatMap((one): [string, string][] =>
      one === undefined || /^(?:[[({]|array of|object of)/.test(one) ? [] : [[key, one]],
    ),
    ...unnamed.flatMap((one) => (typeof one === 'object' ? textsOf(root, one, key) : [])),
    ...Object.entries(node.properties ?? {}).flatMap(([name, one]) => textsOf(root, one, `${key}.${name}`)),
  ];
};

it('every open setting has a German name, sentence and unit', () => {
  const host = schema['x-host'] ?? {};
  const fields = (['user', 'owner', 'local', 'project', 'host'] as const).flatMap((scope) =>
    settingFields(read, scope)
      .filter((field) => !onTriggersPage(field) && !field.path.join('.').startsWith('guard.rules.'))
      .flatMap(({ path, node }) => {
        const entry = (path[0] === 'owners' || path[0] === 'repos') && path.length > 2;
        const key = path.slice(entry ? 2 : 0).join('.');
        const shallow = key === 'guard.rules' ? { title: node.title, description: node.description } : node;
        return textsOf(scope === 'host' ? host : schema, shallow, key);
      }),
  );
  const { features, ...top } = schema.properties ?? {};
  const sections = [
    ...Object.entries(features?.properties ?? {}).map(([name, node]) => [`features.${name}`, node] as const),
    ...Object.entries(top).filter(([key]) => isOfProjects(key)),
  ].flatMap(([key, node]) => textsOf(schema, node, key));
  // Shows with the autonomy block, outside the fold its topic has for it.
  const { title, description } = schema.properties?.['autonomy']?.properties?.['levels'] ?? {};
  const levels = textsOf(schema, { title, description }, 'autonomy');
  const missing = new Map(
    [...levels, ...fields, ...sections, ...textsOf(host, { description: host.description }, 'x-host')]
      .filter(([, english]) => !germanOf.has(english))
      .map(([key, english]) => [english, key]),
  );
  expect([...missing].map(([english, key]) => `${key}: ${english}`)).toEqual([]);
});

it('the search finds a setting by its name in either language', () => {
  const name = 'Most workers at once';
  const german = germanOf.get(name) ?? '';
  expect(searchSettings(found, german).map(({ key }) => key)).toContain('maxWorkers');
  const translated = schemaSettings({ ...read, schema: inGerman(schema) });
  expect(searchSettings(translated, name).map(({ key }) => key)).toContain('maxWorkers');
  expect(translated.find(({ key }) => key === 'maxWorkers')?.title).toBe(german);
});

it('the search finds a setting by a common word', () => {
  expect(searchSettings(found, 'parallel').map(({ key }) => key)).toContain('maxWorkers');
});
