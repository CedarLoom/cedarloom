import { describe, expect, it } from 'vitest';
// oxlint-disable-next-line no-restricted-imports -- what cedarloom prints, no code of another package
import { configSchemaText } from '../../use-cases/src/fixtures/config-schema.js';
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

// cedarloom's config schema, which the fake cedarloom answers with too.
const schema = SchemaNode.parse(JSON.parse(configSchemaText()));

const user = {
  '//': 'a comment',
  stacks: false,
  workerPermissionMode: 'auto',
  owners: { acme: { workMode: 'maintain', priority: 'normal' } },
  repos: {
    'acme/site.github.io': { priority: 'low' },
    'acme/app': { path: '/work/acme/app', areas: { ui: ['packages/ui/**'] } },
  },
};
const { values: shownUser, hidden } = withoutSecrets({
  ...user,
  notify: {
    ntfy: { command: ['/usr/bin/printf', 'https://ntfy.example/t'] },
    heartbeat: { file: '/keys/ping-url' },
    command: ['/usr/bin/curl', 'https://ntfy.example/hook'],
  },
});

const read: SettingsRead = {
  schema,
  host: { file: '/state/host.json', values: {}, error: null },
  values: { user: shownUser, owner: {}, local: { daysKept: 14 }, project: { stacks: false } },
  hidden: { user: hidden, owner: [], local: [], project: [] },
  sources: { stacks: 'project', daysKept: 'local' },
  resolved: { 'autonomy.actions': { removals: { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' } } },
  inEffect: {},
  repo: 'acme/app',
};

const paths = (scope: 'user' | 'local' | 'project') => settingFields(read, scope).map(({ path }) => path.join('.'));

describe('settings a scope may set', () => {
  it('reads the project scope in the project form and leaves out the keys a scope may not set', () => {
    expect(paths('project')).toContain('models.build');
    expect(paths('project')).not.toContain('models.judge');
    expect(paths('project')).not.toContain('daysKept');
    expect(paths('project')).not.toContain('workerPermissionMode');
    expect(paths('local')).toContain('daysKept');
    expect(paths('local')).not.toContain('workerPermissionMode');
  });

  it('never gives a secret, only that the scope sets it, and gives the path of the file that holds one', () => {
    expect(JSON.stringify(read.values)).not.toContain('ntfy.example');
    const field = (key: string) => settingFields(read, 'user').find(({ path }) => path.join('.') === key);
    for (const key of ['notify.ntfy', 'notify.command'])
      expect(field(key)).toMatchObject({ value: undefined, hidden: true });
    expect(field('notify.heartbeat')).toMatchObject({ value: { file: '/keys/ping-url' }, hidden: false });
    // An address in place of its source, which cedarloom refuses.
    for (const ntfy of ['https://ntfy.example/t', { file: 'https://ntfy.example/t' }])
      expect(withoutSecrets({ notify: { ntfy } })).toEqual({ values: { notify: {} }, hidden: ['notify.ntfy'] });
    const team = { service: 'slack', file: '/keys/team-chat' };
    expect(withoutSecrets({ notify: { chat: [team] } })).toEqual({ values: { notify: { chat: [team] } }, hidden: [] });
    // One chat by a command, or with an address in place of its service, hides the list.
    for (const one of [
      { service: 'discord', command: ['/usr/bin/printf', 'https://chat.example/t'] },
      { service: 'https://chat.example/t', file: '/keys/team-chat' },
    ])
      expect(withoutSecrets({ notify: { chat: [team, one] } })).toEqual({
        values: { notify: {} },
        hidden: ['notify.chat'],
      });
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
    const hooks = { sources: { sentry: { title: 'data.event.title', secret: { command } } } };
    expect(withoutSecrets({ hooks }).values).toEqual({ hooks: { sources: { sentry: { title: 'data.event.title' } } } });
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
    for (const key of ['nothing', '__proto__', 'constructor', 'features.guard', 'repos.acme/app.stacks', 'watch'])
      expect(refusal(key)).toEqual(unknown(key));
    expect(refusal(['owners', 'acme', '//x'])).toEqual(unknown('owners.acme.//x'));
    expect(refusal('scoring.sample', 'project')).toEqual(unknown('scoring.sample'));
  });

  it('refuses a key of a map entry the scope does not hold', () => {
    expect(refusal('owners.constructor.priority')).toEqual(unknown('owners.constructor.priority'));
    expect(refusal('repos.acme/new.priority')).toEqual(unknown('repos.acme/new.priority'));
    expect(refusal(['repos', 'acme/site.github.io', 'priority'])).toBeNull();
  });

  it('refuses a dot in a segment except an entry name right before its key', () => {
    expect(refusal(['watch', 'logLevel.x'])).toEqual(unknown('watch.logLevel.x'));
    expect(refusal(['repos', 'acme/app', 'areas'])).toBeNull();
  });

  it('refuses a scope the schema does not allow, and local and project without a repository', () => {
    expect(refusal('workerPermissionMode', 'project')).toEqual(scoped('workerPermissionMode', 'project', 'schema'));
    expect(refusal('daysKept', 'local', { repo: null })).toEqual(scoped('daysKept', 'local', 'no_repo'));
    expect(refusal('stacks', 'project', { repo: null })).toEqual(scoped('stacks', 'project', 'no_repo'));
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

  it('takes one key of the row of an action, and refuses an unknown action or key', () => {
    expect(writes(['autonomy', 'actions', 'merge', 'upTo'], 'high')).toBeNull();
    expect(writes(['autonomy', 'levels', 'mine', 'merge', 'upTo'], 'high')).toBeNull();
    expect(writes(['autonomy', 'actions', 'nonsense', 'upTo'], 'high')).toEqual(
      unknown('autonomy.actions.nonsense.upTo'),
    );
    expect(writes(['autonomy', 'actions', 'merge', 'low'], 'ask')).toEqual(unknown('autonomy.actions.merge.low'));
  });

  it('takes a new entry of fixed keys only whole, and no key that config set would split into another one', () => {
    expect(writes(['repos', 'acme/new.io'], { path: '/work/new' })).toBeNull();
    expect(writes(['repos', 'acme/new', 'path'], '/work/new')).toEqual(unknown('repos.acme/new.path'));
    expect(writes(['repos', 'acme/new.areas'], {})).toEqual(unknown('repos.acme/new.areas'));
    expect(writes(['repos', 'acme/app', 'autonomy', 'level'], 'low')).toBeNull();
    expect(writes(['repos', 'acme/app', 'areas', 'web'], { paths: ['web/**'] })).toBeNull();
    expect(writes(['repos', 'my.org/new'], { path: '/work/new' })).toBeNull();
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
    expect(writes(['owners', 'acme'], null)).toBeNull();
    expect(writes(['owners', 'other'], null)).toEqual(unknown('owners.other'));
    expect(writes(['repos'], null)).toEqual(unknown('repos'));
    expect(writes(['owners'], null)).toEqual(unknown('owners'));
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
    expect(writes(['repos', 'acme/app'], { path: '/work/other' })).toEqual(unknown('repos.acme/app'));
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
