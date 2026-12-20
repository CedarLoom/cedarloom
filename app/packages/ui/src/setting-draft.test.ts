import { type SchemaNode, type SettingsRead, settingFields } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import {
  booleanDraftOf,
  draftKind,
  draftValue,
  filterSettingFields,
  listDraftOf,
  listItemChoices,
  mapDraftOf,
  mapDraftValue,
  mapOf,
  roleDraftOf,
  roleDraftValue,
  settingActions,
  settingSections,
  stringDraftValue,
  stringSuggestions,
} from './setting-draft.ts';

const roleSchema: SchemaNode = { anyOf: [{ enum: ['fast', 'standard', 'frontier'] }, { type: 'array' }] };

const schema: SchemaNode = {
  type: 'object',
  properties: {
    models: {
      'x-scopes': ['user', 'local', 'project'],
      properties: { build: roleSchema, review: roleSchema, light: roleSchema },
    },
    merge: { type: 'boolean', default: false, 'x-scopes': ['user', 'local', 'project'] },
    mode: { enum: ['here', 'away'], 'x-scopes': ['user', 'local'] },
    workerPermissionMode: { enum: ['default', 'auto', 'dontAsk'], 'x-scopes': ['user'] },
    daysKept: { type: 'integer', minimum: 1, 'x-scopes': ['user', 'local'] },
    usage: {
      'x-scopes': ['user'],
      properties: { lines: { properties: { claude: { properties: { fiveHour: { type: 'number' } } } } } },
    },
    labels: {
      'x-scopes': ['user', 'local'],
      properties: { ready: { type: 'string', description: 'Issue label that starts workers.' } },
    },
    session: {
      'x-scopes': ['user'],
      anyOf: [{ enum: ['plain', 'terminal', 'orca'] }, { type: 'string' }],
    },
    sensitivePaths: { type: 'array', items: { type: 'string' }, 'x-scopes': ['user', 'local', 'project'] },
    agents: {
      type: 'array',
      items: { enum: ['claude', 'codex', 'antigravity', 'opencode'] },
      'x-scopes': ['user'],
    },
    schedules: {
      'x-scopes': ['user', 'local'],
      properties: { runs: { properties: { maintain: { properties: { models: { type: 'array' } } } } } },
    },
    watch: {
      'x-scopes': ['user'],
      properties: { logDays: { type: 'integer', description: 'Days to keep watcher logs.' } },
    },
    notify: {
      'x-scopes': ['user'],
      properties: { ntfy: { type: 'string', description: 'The https URL of an ntfy topic.' } },
    },
  },
};

const read: SettingsRead = {
  schema,
  values: {
    user: {
      merge: false,
      daysKept: 14,
      sensitivePaths: ['infra'],
      models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] },
    },
    owner: { daysKept: 21 },
    local: { mode: 'away' },
    project: { merge: true },
  },
  hidden: { user: ['notify.ntfy'], owner: [], local: [], project: [] },
  sources: { merge: 'user', daysKept: 'user' },
  resolved: { actions: { removals: { routine: 'notify', elevated: 'ask', critical: 'ask' } } },
  repo: 'acme/app',
};

describe('settings apply: the value a control sends', () => {
  it('sends text as a string, a choice and JSON as their value, and a number only of its kind', () => {
    expect(draftValue(draftKind({ type: 'string' }), 'true')).toBe('true');
    expect(draftValue(draftKind({ type: 'boolean' }), 'false')).toBe(false);
    expect(draftValue(draftKind({ enum: ['high', 'low'] }), '"low"')).toBe('low');
    expect(draftValue(draftKind({ type: 'integer' }), '3')).toBe(3);
    expect(draftValue(draftKind({ type: 'integer' }), '2.5')).toBeUndefined();
    expect(draftValue(draftKind({ type: 'number' }), '2.5')).toBe(2.5);
    expect(draftValue(draftKind({ anyOf: [] }), '{ "ui": ["src/**"] }')).toEqual({ ui: ['src/**'] });
  });

  it('sends nothing for empty text or text that is no JSON', () => {
    expect(draftValue('string', '')).toBeUndefined();
    expect(draftValue('integer', ' ')).toBeUndefined();
    expect(draftValue('json', '{ "ui": ')).toBeUndefined();
    expect(draftValue('enum', '')).toBeUndefined();
  });
});

describe('an emptied string setting', () => {
  it('sends "" where the schema takes it, nothing where minLength or pattern refuses it, and nothing while untouched', () => {
    expect(stringDraftValue({ type: 'string' }, '')).toBe('');
    expect(stringDraftValue({ anyOf: [{ enum: ['plain'] }, { type: 'string' }] }, '')).toBe('');
    expect(stringDraftValue({ anyOf: [{ enum: ['plain'] }, { type: 'string' }], minLength: 1 }, '')).toBeUndefined();
    expect(
      stringDraftValue({ type: 'string', anyOf: [{ enum: ['x'], anyOf: [{ type: 'string' }] }] }, ''),
    ).toBeUndefined();
    expect(stringDraftValue({ type: 'string', oneOf: [{ type: 'string', minLength: 1 }] }, '')).toBeUndefined();
    expect(stringDraftValue({ type: 'string', oneOf: [{ enum: [''] }, { type: 'string', minLength: 1 }] }, '')).toBe(
      '',
    );
    expect(stringDraftValue({ type: 'string', oneOf: [{ type: 'string' }, { enum: [''] }] }, '')).toBeUndefined();
    expect(stringDraftValue({ type: 'string', minLength: 1 }, '')).toBeUndefined();
    expect(stringDraftValue({ type: 'string', pattern: '^https://' }, '')).toBeUndefined();
    expect(stringDraftValue({ type: 'string', pattern: '[' }, '')).toBeUndefined();
    expect(stringDraftValue({ type: 'string', pattern: '^[a-z]*$' }, '')).toBe('');
    expect(stringDraftValue({ type: 'string' }, undefined)).toBeUndefined();
    expect(stringDraftValue({ type: 'string', minLength: 1 }, 'label')).toBe('label');
  });
});

describe('map setting', () => {
  const limits: SchemaNode = {
    type: 'object',
    patternProperties: { '^[1-9][0-9]*$': { type: 'number', minimum: 0, maximum: 100 } },
  };
  const map = mapOf(limits);
  if (map === null) throw new Error('the per-account limits are a map');

  it('takes an object of one key pattern to numbers, integers or strings, and nothing else', () => {
    expect(mapOf({ type: 'object', patternProperties: { '^x$': { type: 'integer' } } })?.value).toBe('integer');
    expect(mapOf({ type: 'object', patternProperties: { '^x$': { type: 'object' } } })).toBeNull();
    expect(mapOf({ type: 'object', patternProperties: { '^x$': { enum: ['a'] } } })).toBeNull();
    expect(mapOf({ type: 'object', enum: [{ x: 1 }], patternProperties: { '^x$': { type: 'number' } } })).toBeNull();
    expect(mapOf({ type: 'object', patternProperties: { '[': { type: 'number' } } })).toBeNull();
    expect(
      mapOf({ type: 'object', patternProperties: { '^x$': { type: 'number' }, '^y$': { type: 'number' } } }),
    ).toBeNull();
    expect(mapOf({ type: 'object', properties: {}, patternProperties: { '^x$': { type: 'number' } } })).toBeNull();
    expect(
      mapOf({ type: 'object', required: ['account'], patternProperties: { '^x': { type: 'string' } } }),
    ).toBeNull();
    expect(mapOf({ type: 'object', required: ['xa'], patternProperties: { '^x': { type: 'string' } } })?.value).toBe(
      'string',
    );
  });

  it('gives the object its rows hold, and none for a key the pattern refuses, a repeated key or a wrong value', () => {
    const rows = mapDraftOf(map, { '2': 85 });
    expect(rows).toEqual([{ key: '2', text: '85' }]);
    expect(mapDraftValue(map, [...(rows ?? []), { key: '4', text: '75' }])).toEqual({ '2': 85, '4': 75 });
    expect(mapDraftValue(map, [])).toEqual({});
    expect(mapDraftValue(map, [{ key: '0', text: '75' }])).toBeUndefined();
    expect(
      mapDraftValue(map, [
        { key: '2', text: '85' },
        { key: '2', text: '75' },
      ]),
    ).toBeUndefined();
    expect(mapDraftValue(map, [{ key: '2', text: 'high' }])).toBeUndefined();
    expect(mapDraftValue(map, [{ key: '2', text: '' }])).toBeUndefined();
    expect(mapDraftOf(map, undefined)).toBeUndefined();
    expect(mapDraftValue(map, undefined)).toBeUndefined();
    const strings = mapOf({ type: 'object', patternProperties: { '^.*$': { type: 'string', minLength: 1 } } });
    if (strings === null) throw new Error('the string map should be recognized');
    expect(mapDraftValue(strings, [{ key: '__proto__', text: 'x' }])).toBeUndefined();
    expect(mapDraftValue(strings, [{ key: 'a', text: '' }])).toBeUndefined();
    expect(mapDraftValue(strings, [{ key: 'a', text: 'x' }])).toEqual({ a: 'x' });
  });
});

describe('all settings typed inputs', () => {
  it('picks toggle, enum choice, number, text, list, model role or json from the config schema', () => {
    const fields = new Map(settingFields(read, 'user').map((field) => [field.path.join('.'), field]));
    const kindOf = (key: string) => {
      const field = fields.get(key);
      if (field === undefined) throw new Error(`missing field ${key}`);
      return draftKind(field.node, field.path);
    };
    expect(kindOf('merge')).toBe('boolean');
    expect(kindOf('workerPermissionMode')).toBe('enum');
    expect(kindOf('daysKept')).toBe('integer');
    expect(kindOf('usage.lines.claude.fiveHour')).toBe('number');
    expect(kindOf('labels.ready')).toBe('string');
    expect(kindOf('session')).toBe('string');
    expect(kindOf('sensitivePaths')).toBe('list');
    expect(kindOf('agents')).toBe('list');
    expect(kindOf('models.build')).toBe('role');
    expect(kindOf('models.review')).toBe('role');
    expect(kindOf('schedules.runs.maintain.models')).toBe('role');
    const nodeOf = (key: string) => fields.get(key)?.node ?? {};
    expect(stringSuggestions(nodeOf('session'))).toEqual(['plain', 'terminal', 'orca']);
    expect(listItemChoices(nodeOf('agents'))).toEqual(['claude', 'codex', 'antigravity', 'opencode']);
    expect(booleanDraftOf(false)).toBe(false);
    expect(booleanDraftOf(undefined)).toBeUndefined();
    expect(listDraftOf(['a', 'b'])).toEqual(['a', 'b']);
  });

  it('round-trips model role grades and ordered candidates, including single-reviewer models.review', () => {
    expect(roleDraftOf(['models', 'build'], 'frontier')).toEqual({ mode: 'grade', grade: 'frontier' });
    expect(roleDraftValue(['models', 'build'], { mode: 'grade', grade: 'standard' })).toBe('standard');
    const buildDraft = roleDraftOf(['models', 'build'], [{ agent: 'claude', model: 'opus', effort: 'high' }]);
    expect(buildDraft).toEqual({
      mode: 'candidates',
      candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }],
    });
    expect(
      roleDraftValue(['models', 'build'], {
        mode: 'candidates',
        candidates: [{ agent: 'antigravity', model: 'gemini-4-neon-high', effort: null }],
      }),
    ).toEqual([{ agent: 'antigravity', model: 'gemini-4-neon-high' }]);
    const reviewDraft = roleDraftOf(['models', 'review'], [[{ agent: 'codex', model: 'gpt-6', effort: 'high' }]]);
    expect(reviewDraft).toEqual({
      mode: 'candidates',
      candidates: [{ agent: 'codex', model: 'gpt-6', effort: 'high' }],
    });
    expect(roleDraftValue(['models', 'review'], reviewDraft)).toEqual([
      [{ agent: 'codex', model: 'gpt-6', effort: 'high' }],
    ]);
  });
});

describe('all settings search', () => {
  it('filters settings by key and description and groups matching fields into collapsible sections', () => {
    const fields = settingFields(read, 'user');
    const byKey = filterSettingFields(fields, { query: 'logDays', setOnly: false });
    expect(byKey.map(({ path }) => path.join('.'))).toEqual(['watch.logDays']);
    const byDesc = filterSettingFields(fields, { query: 'ntfy', setOnly: false });
    expect(byDesc.map(({ path }) => path.join('.'))).toEqual(['notify.ntfy']);
    const sections = settingSections(filterSettingFields(fields, { query: 'models.', setOnly: false }));
    expect(sections.map(({ name, fields: group, setCount }) => [name, group.length, setCount])).toEqual([
      ['models', 3, 1],
    ]);
  });
});

describe('all settings set only', () => {
  it('keeps only settings set in the picked scope, including hidden secrets', () => {
    const userOnly = filterSettingFields(settingFields(read, 'user'), { query: '', setOnly: true });
    expect(userOnly.map(({ path }) => path.join('.'))).toEqual([
      'models.build',
      'merge',
      'daysKept',
      'sensitivePaths',
      'notify.ntfy',
    ]);
    const localOnly = filterSettingFields(settingFields(read, 'local'), { query: '', setOnly: true });
    expect(localOnly.map(({ path }) => path.join('.'))).toEqual(['mode']);
  });
});

describe('all settings save', () => {
  it('shows Save only when a setting value changed and Remove only when set in this config', () => {
    expect(settingActions({ value: undefined, hidden: false }, undefined)).toEqual({
      showSave: false,
      showRemove: false,
    });
    expect(settingActions({ value: 30, hidden: false }, 30)).toEqual({ showSave: false, showRemove: true });
    expect(settingActions({ value: 30, hidden: false }, 14)).toEqual({ showSave: true, showRemove: true });
    expect(settingActions({ value: undefined, hidden: false }, true)).toEqual({ showSave: true, showRemove: false });
    expect(settingActions({ value: undefined, hidden: true }, 'https://ntfy.example/t')).toEqual({
      showSave: true,
      showRemove: true,
    });
  });
});
