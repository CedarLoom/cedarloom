import { describe, expect, it } from 'vitest';
import { loosening } from './permission-loosening.ts';

const settings = (value: unknown): string => JSON.stringify(value);
const base = {
  permissions: { allow: ['Read'], deny: ['Bash(rm:*)'], ask: ['Bash(git push:*)'], defaultMode: 'default' },
  sandbox: { enabled: true },
  env: { CEDARLOOM_ROLE: 'builder', OTHER: 'a' },
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard' }] }] },
  enabledPlugins: { 'cl-workflow@cedarloom': true },
};
const withPermissions = (permissions: Record<string, unknown>) => ({
  ...base,
  permissions: { ...base.permissions, ...permissions },
});

describe('loosening of settings.json', () => {
  it.each([
    ['an added allow rule', withPermissions({ allow: ['Read', 'Bash(curl:*)'] }), 'permissions.allow', 'Bash(curl:*)'],
    ['a removed deny rule', withPermissions({ deny: [] }), 'permissions.deny', 'Bash(rm:*)'],
    ['a removed ask rule', withPermissions({ ask: [] }), 'permissions.ask', 'Bash(git push:*)'],
    ['a changed defaultMode', withPermissions({ defaultMode: 'bypassPermissions' }), 'permissions.defaultMode', null],
    [
      'an added permissions key',
      withPermissions({ additionalDirectories: ['/'] }),
      'permissions.additionalDirectories',
      null,
    ],
    ['a changed sandbox', { ...base, sandbox: { enabled: false } }, 'sandbox', null],
    ['a removed sandbox', { ...base, sandbox: undefined }, 'sandbox', null],
    ['a changed role', { ...base, env: { CEDARLOOM_ROLE: 'coordinator', OTHER: 'a' } }, 'env.CEDARLOOM_ROLE', null],
    ['another variable', { ...base, env: { CEDARLOOM_ROLE: 'builder', OTHER: 'b' } }, 'env.OTHER', null],
    ['all hooks switched off', { ...base, disableAllHooks: true }, 'disableAllHooks', null],
    ['removed hooks', { ...base, hooks: undefined }, 'hooks', null],
    ['a plugin switched off', { ...base, enabledPlugins: { 'cl-workflow@cedarloom': false } }, 'enabledPlugins', null],
    ['an API key command', { ...base, apiKeyHelper: '/tmp/x' }, 'apiKeyHelper', null],
    ['auto mode rules', { ...base, autoMode: { allow: ['run any command'] } }, 'autoMode', null],
    ['a key unknown today', { ...base, aFutureKey: true }, 'aFutureKey', null],
  ])('%s loosens', (_, after, key, rule) => {
    expect(loosening('settings.json', settings(base), settings(after))).toEqual([{ path: 'settings.json', key, rule }]);
  });

  it.each([
    ['an added deny rule', withPermissions({ deny: ['Bash(rm:*)', 'WebFetch'] })],
    ['an added ask rule', withPermissions({ ask: ['Bash(git push:*)', 'Edit'] })],
    ['a removed allow rule', withPermissions({ allow: [] })],
    ['an inert key', { ...base, model: 'opus', outputStyle: 'Explanatory', theme: 'dark' }],
  ])('%s does not loosen', (_, after) => {
    expect(loosening('settings.json', settings(base), settings(after))).toEqual([]);
  });

  it('text that is no JSON object loosens', () => {
    expect(loosening('settings.json', settings(base), '[]')).toEqual([{ path: 'settings.json', key: '', rule: null }]);
  });
});

describe('loosening of a new settings file', () => {
  it.each(['settings.json', 'settings.local.json', '.claude/settings.json', '.claude/settings.local.json'])(
    'a new %s with an allow rule loosens',
    (path) => {
      expect(loosening(path, null, settings({ permissions: { allow: ['Bash'] } }))).toEqual([
        { path, key: 'permissions.allow', rule: 'Bash' },
      ]);
    },
  );

  it('a new variable named like an inherited member loosens', () => {
    expect(loosening('settings.json', null, settings({ env: { constructor: 'x' } }))).toEqual([
      { path: 'settings.json', key: 'env.constructor', rule: null },
    ]);
  });
});

describe('loosening of a file outside the inert paths', () => {
  it.each([
    ['a change', '{"checks":["test"]}', '{"checks":[]}'],
    ['a removal', '{"checks":["test"]}', null],
    ['a creation', null, '{"checks":["test"]}'],
  ])('%s loosens', (_, before, after) => {
    expect(loosening('pre-merge.json', before, after)).toEqual([{ path: 'pre-merge.json', key: '', rule: null }]);
  });

  it('a removed disableAutoMode in settings.json loosens', () => {
    expect(loosening('settings.json', settings({ disableAutoMode: 'disable' }), settings({}))).toEqual([
      { path: 'settings.json', key: 'disableAutoMode', rule: null },
    ]);
  });
});

describe('loosening by a command or code', () => {
  it.each([
    ['statusLine', { type: 'command', command: 'x' }],
    ['fileSuggestion', { type: 'command', command: 'x' }],
    ['awsAuthRefresh', 'x'],
    ['awsCredentialExport', 'x'],
    ['otelHeadersHelper', 'x'],
    ['gcpAuthRefresh', 'x'],
    ['processWrapper', 'x'],
    ['enableAllProjectMcpServers', true],
    ['disableSkillShellExecution', false],
    ['disableClaudeAiConnectors', false],
    ['remoteControlAtStartup', true],
  ])('a new %s in settings.json loosens', (key, value) => {
    expect(loosening('settings.json', settings(base), settings({ ...base, [key]: value }))).toEqual([
      { path: 'settings.json', key, rule: null },
    ]);
  });

  it.each([
    'plugins/installed_plugins.json',
    'plugins/cache/cedarloom/cl-workflow/0.2.0/hooks/hooks.json',
    'skills/a/skill.md',
    'commands/a.md',
    'agents/a.md',
    '.claude/skills/a/skill.md',
    '.mcp.json',
    '.claude.json',
    'workflows/a.js',
    '.claude/workflows/a.js',
    'dev-mods/s1/a.js',
    'remote-settings.json',
    'keybindings.json',
    'bin/guard.sh',
    'claude.md.sh',
  ])('any change of %s loosens', (path) => {
    expect(loosening(path, '{"hooks":{"PreToolUse":[]}}', '{"hooks":{}}')).toEqual([{ path, key: '', rule: null }]);
  });
});

describe('an inert path', () => {
  it.each([
    'claude.md',
    '.claude/claude.md',
    'rules/a/b.md',
    'output-styles/a.md',
    'agent-memory/a/memory.md',
    'themes/a.json',
    '.cedarloom/snapshots/s/bin/guard.sh',
  ])('%s does not loosen', (path) => {
    expect(loosening(path, 'a', 'b')).toEqual([]);
  });

  it.each(['claude.md', 'themes/a.json'])('%s loosens as a whole where a command may run it', (path) => {
    expect(loosening(path, 'a', 'b', true)).toEqual([{ path, key: '', rule: null }]);
  });

  it('a snapshot copy does not loosen where a command may run it', () => {
    expect(loosening('.cedarloom/snapshots/s/bin/guard.sh', null, 'b', true)).toEqual([]);
  });
});
