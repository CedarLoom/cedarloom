import { type JsonValue, type SchemaNode, type SettingsRead, settingFields } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { mapDraftOf, mapDraftValue, mapOf, settingWrite, settingWrites } from './setting-map.ts';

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

// The settings of a user config that holds `user`.
const readOf = (user: Record<string, JsonValue>): SettingsRead => ({
  schema: {
    type: 'object',
    properties: {
      modelServers: {
        type: 'object',
        'x-scopes': ['user'],
        patternProperties: { '^//': {}, '^[a-z]+$': { type: 'string' } },
      },
      providers: {
        type: 'object',
        'x-scopes': ['user'],
        properties: {
          issueMap: {
            type: 'object',
            patternProperties: {
              '^//': {},
              '^[A-Za-z./]+$': { type: 'object', required: ['repo'], properties: { repo: { type: 'string' } } },
            },
          },
        },
      },
    },
  },
  values: { user, owner: {}, local: {}, project: {} },
  hidden: { user: [], owner: [], local: [], project: [] },
  sources: {},
  resolved: {},
  inEffect: {},
  repo: null,
  host: { file: '/state/host.json', values: {}, error: null },
});
const writeOf = (user: Record<string, JsonValue>, key: string, value: JsonValue) => {
  const read = readOf(user);
  const field = settingFields(read, 'user').find(({ path }) => path.join('.') === key);
  if (field === undefined) throw new Error(`missing field ${key}`);
  return settingWrite(read, 'user', field, value);
};

describe('the write of a map', () => {
  it('is the one entry that is added or removed, also of a map the config does not hold', () => {
    const entry = ['modelServers', 'local'];
    expect(writeOf({}, 'modelServers', { local: 'llama/server' })).toEqual({ path: entry, value: 'llama/server' });
    expect(writeOf({ modelServers: { local: 'llama/server' } }, 'modelServers', null)).toEqual({
      path: entry,
      value: null,
    });
  });

  it('takes a map out after its entries, and leaves an emptied one', () => {
    const read = readOf({ modelServers: { local: 'llama/server' } });
    const field = settingFields(read, 'user').find(({ path }) => path[0] === 'modelServers');
    if (field === undefined) throw new Error('missing field modelServers');
    const entry = { path: ['modelServers', 'local'], value: null };
    expect(settingWrites(read, 'user', field, null)).toEqual([entry, { path: ['modelServers'], value: null }]);
    expect(settingWrites(read, 'user', field, {})).toEqual([entry]);
  });

  it('is the whole map with its comments where the key holds a dot, which would be read as a path', () => {
    const held = { '//': 'trackers', ENG: { repo: 'acme/app' } };
    const next = { ENG: { repo: 'acme/app' }, 'acme/site.io': { repo: 'acme/site' } };
    expect(writeOf({ providers: { issueMap: held } }, 'providers.issueMap', next)).toEqual({
      path: ['providers', 'issueMap'],
      value: { '//': 'trackers', ...next },
    });
  });
});
