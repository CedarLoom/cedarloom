import { type SchemaNode, type SettingField, type SettingsRead, settingFields } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import {
  booleanDraftOf,
  draftKind,
  draftValue,
  filterSettingFields,
  listDraftOf,
  listItemChoices,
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
      items: { enum: ['claude', 'codex', 'antigravity', 'opencode', 'copilot'] },
      'x-scopes': ['user'],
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
  resolved: { 'autonomy.actions': { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } } },
  inEffect: {},
  repo: 'acme/app',
  host: { file: '/state/host.json', values: {}, error: null },
};

describe('settings apply: the value a control sends', () => {
  it('sends text as a string, a choice as its value, and a number only of its kind', () => {
    expect(draftValue(draftKind({ type: 'string' }), 'true')).toBe('true');
    expect(draftValue(draftKind({ type: 'boolean' }), 'false')).toBe(false);
    expect(draftValue(draftKind({ enum: ['high', 'low'] }), '"low"')).toBe('low');
    expect(draftValue(draftKind({ type: 'integer' }), '3')).toBe(3);
    expect(draftValue(draftKind({ type: 'integer' }), '2.5')).toBeUndefined();
    expect(draftValue(draftKind({ type: 'number' }), '2.5')).toBe(2.5);
  });

  it('sends nothing for empty text', () => {
    expect(draftValue('string', '')).toBeUndefined();
    expect(draftValue('integer', ' ')).toBeUndefined();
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

describe('all settings typed inputs', () => {
  it('picks toggle, enum choice, number, text or list from the config schema', () => {
    const fields = new Map(settingFields(read, 'user').map((field) => [field.path.join('.'), field]));
    const kindOf = (key: string) => {
      const field = fields.get(key);
      if (field === undefined) throw new Error(`missing field ${key}`);
      return draftKind(field.node);
    };
    expect(kindOf('merge')).toBe('boolean');
    expect(kindOf('workerPermissionMode')).toBe('enum');
    expect(kindOf('daysKept')).toBe('integer');
    expect(kindOf('usage.lines.claude.fiveHour')).toBe('number');
    expect(kindOf('labels.ready')).toBe('string');
    expect(kindOf('session')).toBe('string');
    expect(kindOf('sensitivePaths')).toBe('list');
    expect(kindOf('agents')).toBe('list');
    const nodeOf = (key: string) => fields.get(key)?.node ?? {};
    expect(stringSuggestions(nodeOf('session'))).toEqual(['plain', 'terminal', 'orca']);
    expect(listItemChoices(nodeOf('agents'))).toEqual(['claude', 'codex', 'antigravity', 'opencode', 'copilot']);
    expect(booleanDraftOf(false)).toBe(false);
    expect(booleanDraftOf(undefined)).toBeUndefined();
    expect(listDraftOf(['a', 'b'])).toEqual(['a', 'b']);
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

const named = (key: string, title: string, description: string): SettingField => ({
  path: [key],
  scope: 'user',
  node: { title, description },
  value: undefined,
  hidden: false,
  effects: [],
  resolved: undefined,
});

describe('all settings search order', () => {
  it('puts the setting named by the query before those whose key or description only mention it', () => {
    const fields = [
      named('usage', 'Weekly window', 'New workers wait above it.'),
      named('workersKey', 'Signing key', ''),
      named('progress', 'Stop stalled workers', ''),
      named('maxWorkers', 'Most workers at once', ''),
      named('daysKept', 'Days kept', ''),
    ];
    const found = filterSettingFields(fields, { query: 'workers', setOnly: false });
    expect(found.map(({ path }) => path[0])).toEqual(['maxWorkers', 'progress', 'workersKey', 'usage']);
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
