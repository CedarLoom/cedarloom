import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { JsonValue } from './canonical-json.ts';
import {
  type SettingsRead,
  SchemaNode,
  SettingSet,
  settingFields,
  settingRefusal,
  withoutSecrets,
  valueRefusal,
} from './settings.ts';

// cedarloom's config schema as `cedarloom config schema --json` prints it, the fixture the fake cedarloom answers with.
const schema = SchemaNode.parse(
  JSON.parse(readFileSync(new URL('../../use-cases/src/fixtures/config-schema.json', import.meta.url), 'utf8')),
);

const user = {
  '//': 'a comment',
  merge: false,
  workerPermissionMode: 'auto',
  watch: {
    owners: { acme: { priority: 'normal', repos: { 'acme/site.github.io': { priority: 'low' } } } },
    repos: { 'acme/app': { path: '/work/acme/app', areas: { ui: ['packages/ui/**'] } } },
  },
};
const { values: shownUser, hidden } = withoutSecrets({ ...user, notify: { ntfy: 'https://ntfy.example/t' } });

const read: SettingsRead = {
  schema,
  host: { file: '/state/host.json', values: {}, error: null },
  values: { user: shownUser, owner: {}, local: { daysKept: 14 }, project: { merge: true } },
  hidden: { user: hidden, owner: [], local: [], project: [] },
  sources: { merge: 'user', daysKept: 'local' },
  resolved: { 'autonomy.actions': { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } } },
  inEffect: {},
  repo: 'acme/app',
};

const paths = (scope: 'user' | 'local' | 'project') => settingFields(read, scope).map(({ path }) => path.join('.'));

describe('settings from schema', () => {
  it('lists each field of a scope in schema order, with the map entries the scope holds and no features or repos', () => {
    const shown = paths('user');
    expect(shown.slice(0, 3)).toEqual(['models.build', 'models.review', 'models.verify']);
    expect(shown).toContain('watch.owners.acme.priority');
    expect(shown).toContain('watch.owners.acme.repos.acme/site.github.io.priority');
    expect(shown).toContain('watch.repos.acme/app.areas');
    expect(shown.filter((key) => /^(features|repos)(\.|$)/.test(key))).toEqual([]);
    expect(shown.filter((key) => key.includes('//'))).toEqual([]);
  });

  it('lists a map as one field, empty where the scope holds no entry of it', () => {
    const maps = settingFields(read, 'user').filter(({ path }) =>
      ['modelServers', 'providers'].includes(path[0] ?? ''),
    );
    expect(maps.map(({ path, value }) => [path.join('.'), value])).toContainEqual(['modelServers', undefined]);
    expect(maps.map(({ path, value }) => [path.join('.'), value])).toContainEqual(['providers.issueMap', undefined]);
  });

  it('gives a field its value in the scope, the layer config show names and its key effects', () => {
    const merge = settingFields(read, 'project').find(({ path }) => path.join('.') === 'merge');
    expect(merge).toMatchObject({ value: true, effects: ['merging'], hidden: false });
    const areas = settingFields(read, 'user').find(({ path }) => path.join('.') === 'watch.repos.acme/app.areas');
    expect(areas?.value).toEqual({ ui: ['packages/ui/**'] });
  });

  it('gives a setting no layer sets the value in effect, and one another layer sets none', () => {
    const inEffect = { stacks: false, resumeOnReply: false };
    const shown = settingFields(
      { ...read, sources: { stacks: 'default', resumeOnReply: 'project' }, inEffect },
      'user',
    );
    const resolvedOf = (key: string) => shown.find(({ path }) => path.join('.') === key)?.resolved;
    expect(resolvedOf('stacks')).toBe(false);
    expect(resolvedOf('resumeOnReply')).toBeUndefined();
  });
});

describe('settings a scope may set', () => {
  it('reads the project scope in the project form and leaves out the keys a scope may not set', () => {
    expect(paths('project')).toContain('models.build');
    expect(paths('project')).not.toContain('models.judge');
    expect(paths('project')).not.toContain('daysKept');
    expect(paths('project')).not.toContain('workerPermissionMode');
    expect(paths('local')).toContain('daysKept');
    expect(paths('local')).not.toContain('workerPermissionMode');
  });

  it('never gives a secret, only that the scope sets it', () => {
    expect(JSON.stringify(read.values)).not.toContain('ntfy.example');
    const ntfy = settingFields(read, 'user').find(({ path }) => path.join('.') === 'notify.ntfy');
    expect(ntfy).toMatchObject({ value: undefined, hidden: true });
  });

  it('never gives a command that prints a credential, only that the scope sets it, and gives the path of a file', () => {
    const command = ['/usr/bin/printf', 'ghp_example'];
    const workers = {
      tokens: { github: { app: { client: 'Iv1.example', key: { command } } }, gitlab: { command } },
      signingKey: { file: '/keys/signing' },
    };
    const { values, hidden: held } = withoutSecrets({ workers });
    expect(values).toEqual({ workers: { tokens: {}, signingKey: { file: '/keys/signing' } } });
    expect(held).toEqual(['workers.tokens.github', 'workers.tokens.gitlab']);
  });

  it('lets every field it lists through', () => {
    for (const scope of ['user', 'local', 'project'] as const)
      for (const { path } of settingFields(read, scope)) expect(settingRefusal(read, { path, scope })).toBeNull();
  });
});

const refusal = (key: string | string[], scope: 'user' | 'local' | 'project' = 'user', change = {}) =>
  settingRefusal({ ...read, ...change }, { path: typeof key === 'string' ? key.split('.') : key, scope });
const unknown = (key: string) => ({ code: 'setting.unknown', params: { key } });
const scoped = (key: string, scope: string, reason: string) => ({
  code: 'config.scope',
  params: { key, scope, reason, layer: null },
});
const set = (path: string[], value: unknown) => SettingSet.safeParse({ path, scope: 'user', value }).success;

describe('setting refusal', () => {
  it('refuses a key the schema does not name as a field of the scope', () => {
    for (const key of ['nothing', '__proto__', 'constructor', 'features.guard', 'repos.acme/app.merge', 'watch'])
      expect(refusal(key)).toEqual(unknown(key));
    expect(refusal(['watch', 'owners', 'acme', '//x'])).toEqual(unknown('watch.owners.acme.//x'));
    expect(refusal('scoring.sample', 'project')).toEqual(unknown('scoring.sample'));
  });

  it('refuses a key of a map entry the scope does not hold', () => {
    expect(refusal('watch.owners.constructor.priority')).toEqual(unknown('watch.owners.constructor.priority'));
    expect(refusal('watch.repos.acme/new.priority')).toEqual(unknown('watch.repos.acme/new.priority'));
    expect(refusal(['watch', 'owners', 'acme', 'repos', 'acme/site.github.io', 'priority'])).toBeNull();
  });

  it('refuses a dot in a segment except an entry name right before its key', () => {
    expect(refusal(['watch', 'logLevel.x'])).toEqual(unknown('watch.logLevel.x'));
    expect(refusal(['watch', 'repos', 'acme/app', 'areas'])).toBeNull();
  });

  it('refuses a scope the schema does not allow, and local and project without a repository', () => {
    expect(refusal('workerPermissionMode', 'project')).toEqual(scoped('workerPermissionMode', 'project', 'schema'));
    expect(refusal('daysKept', 'local', { repo: null })).toEqual(scoped('daysKept', 'local', 'no_repo'));
    expect(refusal('merge', 'project', { repo: null })).toEqual(scoped('merge', 'project', 'no_repo'));
  });

  it('config set null and scope: takes a grade entry whole and null for it, a model role and a scoped feature, and refuses any other value and sections', () => {
    const whole = { path: ['grades', 'claude', 'frontier'], scope: 'user' as const };
    expect(settingRefusal(read, { ...whole, value: null })).toBeNull();
    expect(settingRefusal(read, { ...whole, value: 'bad' })).toEqual(unknown('grades.claude.frontier'));
    expect(settingRefusal(read, { ...whole, value: { model: 'opus' } })).toBeNull();
    expect(settingRefusal(read, { path: ['grades', 'claude'], scope: 'user', value: null })).toEqual(
      unknown('grades.claude'),
    );
    expect(settingRefusal(read, { path: ['models', 'review'], scope: 'project', value: null })).toBeNull();
    expect(settingRefusal(read, { path: ['models', 'light'], scope: 'local', value: null })).toBeNull();
    expect(settingRefusal(read, { path: ['features', 'guard'], scope: 'project', value: null })).toBeNull();
    expect(settingRefusal(read, { path: ['features', 'guard'], scope: 'local', value: null })).toBeNull();
    expect(settingRefusal(read, { path: ['features', 'kaizen'], scope: 'project', value: null })).toEqual(
      scoped('features.kaizen', 'project', 'schema'),
    );
    expect(settingRefusal(read, { path: ['features', 'guard'], scope: 'user', value: false })).toEqual(
      unknown('features.guard'),
    );
  });
});

const writes = (path: string[], value: JsonValue) => settingRefusal(read, { path, scope: 'user', value });

describe('a write into a map', () => {
  it('takes a new entry whose key fits its map, and refuses one that does not', () => {
    expect(writes(['modelServers', 'home'], 'ollama/local')).toBeNull();
    expect(writes(['modelServers', 'My Server'], 'ollama/local')).toEqual(unknown('modelServers.My Server'));
    expect(writes(['autonomy', 'levels', '__proto__', 'merge'], 'ask')).toEqual(
      unknown('autonomy.levels.__proto__.merge'),
    );
    expect(writes(['modelServers', 'home'], null)).toEqual(unknown('modelServers.home'));
  });

  it('takes one cell of the actions, and refuses an unknown action or risk', () => {
    expect(writes(['autonomy', 'actions', 'merge', 'high'], 'ask')).toBeNull();
    expect(writes(['autonomy', 'levels', 'mine', 'merge', 'high'], 'ask')).toBeNull();
    expect(writes(['autonomy', 'actions', 'nonsense', 'high'], 'ask')).toEqual(
      unknown('autonomy.actions.nonsense.high'),
    );
    expect(writes(['autonomy', 'actions', 'merge', 'nonsense'], 'ask')).toEqual(
      unknown('autonomy.actions.merge.nonsense'),
    );
  });

  it('takes a new entry of fixed keys only whole, and no key that config set would split into another one', () => {
    expect(writes(['watch', 'repos', 'acme/new.io'], { path: '/work/new' })).toBeNull();
    expect(writes(['watch', 'repos', 'acme/new', 'path'], '/work/new')).toEqual(unknown('watch.repos.acme/new.path'));
    expect(writes(['watch', 'repos', 'acme/new.areas'], {})).toEqual(unknown('watch.repos.acme/new.areas'));
    expect(writes(['watch', 'repos', 'acme/app', 'autonomy', 'level'], 'low')).toBeNull();
    expect(writes(['watch', 'repos', 'acme/app', 'areas', 'web'], {})).toEqual(
      unknown('watch.repos.acme/app.areas.web'),
    );
    expect(writes(['watch', 'repos', 'my.org/new'], { path: '/work/new' })).toEqual(unknown('watch.repos.my.org/new'));
    const issues = { issues: 'jira', repo: 'acme/app' };
    expect(writes(['providers', 'issueMap', 'WEB'], issues)).toBeNull();
    expect(writes(['providers', 'issueMap', 'acme/site.io'], issues)).toEqual(
      unknown('providers.issueMap.acme/site.io'),
    );
    expect(writes(['autonomy', 'levels', 'my.level', 'merge'], 'ask')).toEqual(
      unknown('autonomy.levels.my.level.merge'),
    );
    expect(writes(['providers', 'issueMap'], { 'acme/site.io': issues })).toBeNull();
  });

  it('removes an entry the scope holds, also one with entries of its own, and refuses to remove a map that holds entries', () => {
    expect(writes(['watch', 'owners', 'acme'], null)).toBeNull();
    expect(writes(['watch', 'owners', 'other'], null)).toEqual(unknown('watch.owners.other'));
    expect(writes(['watch', 'repos'], null)).toEqual(unknown('watch.repos'));
    expect(writes(['watch', 'owners'], null)).toEqual(unknown('watch.owners'));
  });
});

describe('setting change', () => {
  it('replaces an own rule of the guard as a whole, and no other entry the scope holds', () => {
    const rule = {
      description: 'a',
      match: [{ command: 'x' }],
      reason: 'b',
      examples: { refused: ['x'], passes: ['y'] },
    };
    const held = {
      ...read,
      values: { ...read.values, user: { ...shownUser, guard: { rules: { 'custom-a': rule } } } },
    };
    const change = { path: ['guard', 'rules', 'custom-a'], scope: 'user' as const, value: { ...rule, reason: 'c' } };
    expect(settingRefusal(held, change)).toBeNull();
    expect(writes(['watch', 'repos', 'acme/app'], { path: '/work/other' })).toEqual(unknown('watch.repos.acme/app'));
  });

  it('takes a path of at most 12 segments', () => {
    expect(
      set(
        Array.from({ length: 12 }, () => 'a'),
        null,
      ),
    ).toBe(true);
    expect(
      set(
        Array.from({ length: 13 }, () => 'a'),
        null,
      ),
    ).toBe(false);
  });

  it('refuses a value of more than 8192 characters as JSON', () => {
    expect(valueRefusal({ path: ['rules', 'extra'], value: 'x'.repeat(8190) })).toBeNull();
    expect(valueRefusal({ path: ['rules', 'extra'], value: 'x'.repeat(8191) })).toEqual({
      code: 'setting.size',
      params: { key: 'rules.extra', max: 8192 },
    });
  });
});
