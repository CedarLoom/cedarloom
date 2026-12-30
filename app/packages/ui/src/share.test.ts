import type { JsonValue, SchemaNode, SettingsRead } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { barOf, isForEveryone, share, type ShareConfig, type ShareRead, standingOf, takeBack } from './share.ts';

const list: SchemaNode = { type: 'array', items: { type: 'string' } };
const all: SchemaNode['x-scopes'] = ['user', 'owner', 'local', 'project'];
const entry: SchemaNode = { properties: { maxWorkers: { type: 'integer' }, whoseWork: { type: 'string' } } };
const schema: SchemaNode = {
  properties: {
    sensitivePaths: { ...list, 'x-scopes': all },
    flow: { properties: { gates: { properties: { fixRounds: { type: 'integer' } } } }, 'x-scopes': all },
    models: { properties: { build: {} }, 'x-scopes': all },
    limits: { properties: { maxWorkers: { type: 'integer' } }, 'x-scopes': ['project'] },
    repos: { patternProperties: { '.': entry }, 'x-scopes': ['user'] },
  },
};
type Values = SettingsRead['values'];
const SITE = ['repos', 'acme/site'];
const readOf = (values: Partial<Values>): ShareRead => ({
  entry: SITE,
  read: {
    schema,
    repo: 'acme/site',
    sources: {},
    resolved: {},
    inEffect: {},
    values: { user: {}, owner: {}, local: {}, project: {}, ...values },
    hidden: { user: [], owner: [], local: [], project: [] },
    host: { file: '/state/host.json', values: {}, error: null },
  },
});

const isMap = (value: JsonValue | undefined): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
// `from` with `value` at `path`, null for none, and no empty object left.
const withAt = (
  from: Record<string, JsonValue>,
  [key = '', ...rest]: string[],
  value: JsonValue,
): Record<string, JsonValue> => {
  const { [key]: held, ...others } = from;
  const next = rest.length === 0 ? value : withAt(isMap(held) ? held : {}, rest, value);
  return next === null || (rest.length > 0 && isMap(next) && Object.keys(next).length === 0)
    ? others
    : { ...others, [key]: next };
};

// The configs of a project in memory, as the server holds them.
const configOf = (values: Partial<Values>) => {
  const held = { ...readOf(values).read.values };
  const config: ShareConfig = {
    read: async () => ({ from: readOf(held) }),
    writeFile: async (path, value) => {
      held.project = withAt(held.project, path, value);
      return null;
    },
    writeOwn: async (key, value) => {
      held.local = withAt(held.local, key.split('.'), value);
      return null;
    },
  };
  return { held, config };
};

const shared = async (config: ShareConfig, key: string) => {
  const answer = await share(config, [{ key, inherited: undefined }]);
  if ('refused' in answer) throw new Error(answer.refused);
  return answer.made;
};

it('a shared value goes into the file beside what that holds and stays the user’s own, and Undo restores both places', async () => {
  const { held, config } = configOf({
    local: { sensitivePaths: ['billing/'] },
    project: { sensitivePaths: ['auth/'], merge: false },
  });
  const made = await shared(config, 'sensitivePaths');
  expect(held.project).toEqual({ sensitivePaths: ['auth/', 'billing/'], merge: false });
  expect(held.local).toEqual({ sensitivePaths: ['billing/'] });
  // As once the file held it for everyone.
  held.local = {};
  expect(await takeBack(config, made)).toBeNull();
  expect(held.project).toEqual({ sensitivePaths: ['auth/'], merge: false });
  expect(held.local).toEqual({ sensitivePaths: ['billing/'] });
});

it('a limit of the entry goes to its key of the file, which Undo takes out', async () => {
  const user = { repos: { 'acme/site': { maxWorkers: 1 } } };
  const { held, config } = configOf({ user });
  const made = await shared(config, 'maxWorkers');
  expect(held.project).toEqual({ limits: { maxWorkers: 1 } });
  expect(await takeBack(config, made)).toBeNull();
  expect(held.project).toEqual({});
  expect(held.user).toEqual(user);
});

it('Undo leaves a file that changed since as it is', async () => {
  const { held, config } = configOf({ local: { flow: { gates: { fixRounds: 4 } } } });
  const made = await shared(config, 'flow.gates.fixRounds');
  held.project = { flow: { gates: { fixRounds: 5 } } };
  expect(await takeBack(config, made)).not.toBeNull();
  expect(held.project).toEqual({ flow: { gates: { fixRounds: 5 } } });
});

it('a share the second write refuses leaves the file as it was, or what of it stands for a later Undo', async () => {
  const own = { sensitivePaths: ['billing/'], flow: { gates: { fixRounds: 4 } } };
  const items = ['sensitivePaths', 'flow.gates.fixRounds'].map((key) => ({ key, inherited: undefined }));
  const { held, config } = configOf({ local: own });
  const failingFrom = (first: number, last: number): ShareConfig => {
    let writes = 0;
    return {
      ...config,
      writeFile: async (path, value) => {
        writes += 1;
        return writes >= first && writes <= last ? 'no' : config.writeFile(path, value);
      },
    };
  };
  expect(await share(failingFrom(2, 2), items)).toEqual({ refused: 'no', left: null });
  expect(held.project).toEqual({});
  const answer = await share(failingFrom(2, 3), items);
  expect(held.project).toEqual({ sensitivePaths: ['billing/'] });
  if (!('left' in answer) || answer.left === null) throw new Error('nothing left to take back');
  expect(await takeBack(config, answer.left)).toBeNull();
  expect(held).toMatchObject({ project: {}, local: own });
});

it('a value that turned looser since the question is not written', async () => {
  const { held, config } = configOf({ user: { repos: { 'acme/site': { maxWorkers: 3 } } } });
  expect(await share(config, [{ key: 'maxWorkers', inherited: 2 }])).toHaveProperty('refused');
  expect(held.project).toEqual({});
});

const barOfModel = (agent: string) =>
  barOf(readOf({ local: { models: { build: [{ agent, model: 'm' }] } } }), {
    key: 'models.build',
    inherited: undefined,
  });

it('the file takes a Claude model only', () => {
  expect(barOfModel('claude')).toBeNull();
  expect(barOfModel('codex')).toBe('never');
});

it('the file takes a stricter value only, and none of a setting it does not hold', () => {
  const user = { repos: { 'acme/site': { maxWorkers: 3, whoseWork: 'mine' } } };
  const from = readOf({ user });
  expect(barOf(from, { key: 'maxWorkers', inherited: 4 })).toBeNull();
  expect(barOf(from, { key: 'maxWorkers', inherited: 2 })).toBe('looser');
  expect(barOf(from, { key: 'whoseWork', inherited: 'all' })).toBe('never');
});

it('a value stands with the user until it is in the file, which is then committed and merged; only then it can go', () => {
  const paths = { sensitivePaths: ['auth/', 'billing/'] };
  const from = readOf({ local: { sensitivePaths: ['billing/'] }, project: paths });
  const at = (committed: typeof paths | null, merged: typeof paths | null) => [
    standingOf(from, ['sensitivePaths'], { committed, merged }),
    isForEveryone(from, 'sensitivePaths', { committed, merged }),
  ];
  const old = { sensitivePaths: ['auth/'] };
  expect(standingOf(readOf({ local: paths, project: old }), ['sensitivePaths'], null)).toBe('you');
  expect(at(old, old)).toEqual(['waits', false]);
  expect(at(paths, old)).toEqual(['unmerged', false]);
  expect(at(paths, paths)).toEqual(['file', true]);
  // Git tells of no main branch.
  expect(at(paths, null)).toEqual(['unknown', false]);
  // Nor of a commit.
  expect(at(null, null)).toEqual(['unknown', false]);
});
