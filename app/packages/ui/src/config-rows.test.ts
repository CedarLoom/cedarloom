import { ConfigCompare, type SchemaNode } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { agentConfigTabs, configRowModel, needsConfigConfirm } from './config-rows.ts';

type Rows = ConfigCompare['rows'];

const schema: SchemaNode = {
  properties: {
    features: {
      type: 'object',
      properties: {
        rules: { type: 'boolean', 'x-effect': ['security'] },
        guard: { type: 'boolean', 'x-effect': ['security'] },
        judge: { type: 'boolean' },
        kaizen: { type: 'boolean', 'x-effect': ['security'] },
      },
    },
    mode: { enum: ['here', 'away'], 'x-scopes': ['user', 'local'] },
    daysKept: { type: 'integer', 'x-scopes': ['user', 'local'] },
    merge: { type: 'boolean', 'x-scopes': ['user', 'local', 'project'], 'x-effect': ['merging'] },
    workerPermissionMode: {
      enum: ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'],
      'x-scopes': ['user'],
      'x-effect': ['security'],
    },
    readyIssues: {
      type: 'object',
      'x-scopes': ['user', 'local', 'project'],
      properties: {
        label: { type: 'string' },
      },
    },
    models: {
      type: 'object',
      'x-scopes': ['user', 'local', 'project'],
      'x-effect': ['security'],
      properties: {
        build: { anyOf: [{ enum: ['fast', 'standard', 'frontier'] }, { type: 'array' }] },
      },
    },
  },
};

const sample: Rows = [
  { agent: 'claude-code', key: 'version', suggested: '0.41.0', actual: '0.41.0', state: 'match' },
  { agent: 'claude-code', key: 'features.guard', suggested: true, actual: true, state: 'match' },
  {
    agent: 'claude-code',
    key: 'features.judge',
    suggested: false,
    actual: true,
    state: 'differs',
    fix: 'cedarloom config set features.judge false',
  },
  {
    agent: 'claude-code',
    key: 'features.kaizen',
    suggested: false,
    actual: true,
    state: 'differs',
    fix: 'cedarloom config set features.kaizen false',
  },
  { agent: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust hooks in Codex' },
  {
    agent: 'codex',
    key: 'mode',
    suggested: 'here',
    actual: 'away',
    state: 'differs',
    fix: 'cedarloom config set mode "here"',
  },
  { agent: 'antigravity', key: 'version', suggested: '0.41.0', actual: '0.41.0', state: 'match' },
  {
    agent: 'opencode',
    key: 'installed',
    suggested: true,
    actual: false,
    state: 'missing',
    fix: 'opencode plugin add cedarloom',
  },
];

describe('config agent tabs', () => {
  it('groups rows into one sub-tab per agent in order with the count of differing settings', () => {
    const tabs = agentConfigTabs(sample, schema);
    expect(tabs.map(({ agent, differs, rows }) => ({ agent, differs, count: rows.length }))).toEqual([
      { agent: 'claude-code', differs: 2, count: 4 },
      { agent: 'codex', differs: 2, count: 2 },
      { agent: 'antigravity', differs: 0, count: 1 },
      { agent: 'opencode', differs: 1, count: 1 },
    ]);
  });
});

const modelOf = (
  key: string,
  suggested: Rows[number]['suggested'],
  actual: Rows[number]['actual'],
  state: Rows[number]['state'] = 'differs',
) => configRowModel({ agent: 'claude-code', key, suggested, actual, state }, schema);

describe('config inputs', () => {
  it('picks toggle, choice, or text for writable settings and leaves non-config rows read-only', () => {
    expect(modelOf('features.guard', true, true, 'match')).toMatchObject({
      target: { kind: 'feature', feature: 'guard', scope: 'user' },
      input: { kind: 'toggle' },
      security: true,
    });
    expect(modelOf('mode', 'here', 'away')).toMatchObject({
      target: { kind: 'setting', path: ['mode'], scope: 'user' },
      input: { kind: 'choice', options: ['here', 'away'] },
    });
    expect(modelOf('daysKept', 7, 14)).toMatchObject({
      target: { kind: 'setting', path: ['daysKept'], scope: 'user' },
      input: { kind: 'text', draftKind: 'integer' },
    });
    expect(modelOf('readyIssues.label', 'ready', 'go')).toMatchObject({
      target: { kind: 'setting', path: ['readyIssues', 'label'], scope: 'user' },
      input: { kind: 'text', draftKind: 'string' },
    });
    expect(modelOf('version', '0.41.0', '0.40.0')).toMatchObject({ target: null, input: null, security: false });
    expect(modelOf('models.build', 'opus high', 'sonnet')).toMatchObject({
      target: null,
      input: null,
      security: false,
    });
  });

  it('asks for confirmation on security-affecting writes and skips it for safe changes', () => {
    const guard = modelOf('features.guard', true, true, 'match');
    const mode = modelOf('mode', 'here', 'away');
    const permission = modelOf('workerPermissionMode', 'auto', 'dontAsk');
    expect(needsConfigConfirm(guard, false)).toBe(true);
    expect(needsConfigConfirm(guard, true)).toBe(false);
    expect(needsConfigConfirm(mode, 'here')).toBe(false);
    expect(needsConfigConfirm(permission, 'auto')).toBe(true);
  });
});

describe('config set suggested', () => {
  it('offers a suggested-value action only on differing writable rows, with command and security flag', () => {
    const match = configRowModel(
      { agent: 'claude-code', key: 'features.guard', suggested: true, actual: true, state: 'match' },
      schema,
    );
    const judge = configRowModel(
      { agent: 'claude-code', key: 'features.judge', suggested: false, actual: true, state: 'differs' },
      schema,
    );
    const kaizen = configRowModel(
      { agent: 'claude-code', key: 'features.kaizen', suggested: false, actual: true, state: 'differs' },
      schema,
    );
    const hooks = configRowModel(
      { agent: 'codex', key: 'hooks', suggested: true, actual: false, state: 'differs', fix: 'trust hooks' },
      schema,
    );

    expect(match.recommended).toBeNull();
    expect(hooks.recommended).toBeNull();
    expect(judge.recommended).toEqual({
      key: 'features.judge',
      target: { kind: 'feature', feature: 'judge', scope: 'user' },
      actual: true,
      suggested: false,
      value: false,
      security: false,
      command: 'cedarloom config set --scope user features.judge false',
    });
    expect(kaizen.recommended).toEqual({
      key: 'features.kaizen',
      target: { kind: 'feature', feature: 'kaizen', scope: 'user' },
      actual: true,
      suggested: false,
      value: false,
      security: true,
      command: 'cedarloom config set --scope user features.kaizen false',
    });
  });
});

describe('config set all', () => {
  it('lists every writable differing setting of an agent for batch confirmation and excludes read-only or matching rows', () => {
    const tabs = agentConfigTabs(sample, schema);
    expect(tabs[0]?.recommended).toEqual([
      {
        key: 'features.judge',
        target: { kind: 'feature', feature: 'judge', scope: 'user' },
        actual: true,
        suggested: false,
        value: false,
        security: false,
        command: 'cedarloom config set --scope user features.judge false',
      },
      {
        key: 'features.kaizen',
        target: { kind: 'feature', feature: 'kaizen', scope: 'user' },
        actual: true,
        suggested: false,
        value: false,
        security: true,
        command: 'cedarloom config set --scope user features.kaizen false',
      },
    ]);
    expect(tabs[1]?.recommended).toEqual([
      {
        key: 'mode',
        target: { kind: 'setting', path: ['mode'], scope: 'user' },
        actual: 'away',
        suggested: 'here',
        value: 'here',
        security: false,
        command: 'cedarloom config set --scope user mode "here"',
      },
    ]);
    expect(tabs[2]?.recommended).toEqual([]);
    expect(tabs[3]?.recommended).toEqual([]);
  });
});

const structuredSample = {
  rows: [
    {
      agent: 'claude-code',
      key: 'models.build',
      suggested: 'opus high',
      actual: 'fable high',
      state: 'differs',
      fix: 'cedarloom config set grades.claude.frontier null',
      set: { scope: 'user', key: 'grades.claude.frontier', value: null },
    },
    {
      agent: 'claude-code',
      key: 'models.light',
      suggested: 'sonnet medium',
      actual: 'opus high',
      state: 'differs',
      fix: 'cedarloom config set --scope local models.light null',
      set: { scope: 'local', key: 'models.light', value: null },
    },
    {
      agent: 'claude-code',
      key: 'models.review',
      suggested: 'frontier opus high',
      actual: 'claude opus max',
      state: 'differs',
      fix: 'cedarloom config set --scope project models.review null',
      set: { scope: 'project', key: 'models.review', value: null },
    },
    {
      agent: 'claude-code',
      key: 'features.guard',
      suggested: true,
      actual: false,
      state: 'differs',
      fix: 'cedarloom config set --scope local features.guard true',
      set: { scope: 'local', key: 'features.guard', value: true },
    },
    {
      agent: 'claude-code',
      key: 'features.guard',
      suggested: false,
      actual: true,
      state: 'differs',
      fix: 'cedarloom config set --scope project features.guard null',
      set: { scope: 'project', key: 'features.guard', value: null },
    },
    {
      agent: 'claude-code',
      key: 'hooks',
      suggested: true,
      actual: false,
      state: 'differs',
      fix: 'enable hooks in Claude Code',
      set: { scope: 'user', key: 'hooks', value: true },
    },
    {
      agent: 'claude-code',
      key: 'version',
      suggested: '0.43.0',
      actual: '0.42.0',
      state: 'differs',
      fix: 'cedarloom update',
    },
  ],
};

describe('config structured set target', () => {
  it('parses set targets for models and scoped features with null resets and security confirmations', () => {
    const parsed = ConfigCompare.parse(structuredSample);
    const models = parsed.rows.map((row) => configRowModel(row, schema));
    expect(models[0]?.input).toBeNull();
    expect(models[0]?.recommended).toEqual({
      key: 'models.build',
      target: { kind: 'setting', path: ['grades', 'claude', 'frontier'], scope: 'user' },
      actual: 'fable high',
      suggested: 'opus high',
      value: null,
      security: true,
      command: 'cedarloom config set --scope user grades.claude.frontier null',
    });
    expect(models[1]?.recommended?.target).toEqual({ kind: 'setting', path: ['models', 'light'], scope: 'local' });
    expect(models[2]?.recommended?.target).toEqual({ kind: 'setting', path: ['models', 'review'], scope: 'project' });
    expect(models[3]?.recommended).toMatchObject({
      target: { kind: 'feature', feature: 'guard', scope: 'local' },
      value: true,
      security: false,
    });
    expect(models[4]?.recommended).toMatchObject({
      target: { kind: 'setting', path: ['features', 'guard'], scope: 'project' },
      value: null,
      security: true,
    });
  });

  it('includes structured targets in Set all recommended and keeps vendor rows read-only', () => {
    const parsed = ConfigCompare.parse(structuredSample);
    const models = parsed.rows.map((row) => configRowModel(row, schema));
    expect(models[5]).toMatchObject({ target: null, recommended: null });
    expect(models[6]).toMatchObject({ target: null, recommended: null });
    const [tab] = agentConfigTabs(parsed.rows, schema);
    expect(tab?.recommended.map((item) => item.command)).toEqual([
      'cedarloom config set --scope user grades.claude.frontier null',
      'cedarloom config set --scope local models.light null',
      'cedarloom config set --scope project models.review null',
      'cedarloom config set --scope local features.guard true',
      'cedarloom config set --scope project features.guard null',
    ]);
  });
});

describe('config structured set target edge cases', () => {
  it('returns no recommendation when an explicit set target is rejected instead of falling back to a legacy write', () => {
    const malformed = configRowModel(
      {
        agent: 'claude-code',
        key: 'features.judge',
        suggested: false,
        actual: true,
        state: 'differs',
        set: { scope: 'local', key: 'features..judge', value: true },
      },
      schema,
    );
    expect(malformed.target).toEqual({ kind: 'feature', feature: 'judge', scope: 'user' });
    expect(malformed.recommended).toBeNull();
  });

  it('keeps manual controls at user scope when a row carries a scoped structured set target', () => {
    const scopedGuard = configRowModel(
      {
        agent: 'claude-code',
        key: 'features.guard',
        suggested: true,
        actual: false,
        state: 'differs',
        set: { scope: 'local', key: 'features.guard', value: true },
      },
      schema,
    );
    const scopedMode = configRowModel(
      {
        agent: 'claude-code',
        key: 'mode',
        suggested: 'here',
        actual: 'away',
        state: 'differs',
        set: { scope: 'local', key: 'mode', value: null },
      },
      schema,
    );
    expect(scopedGuard.target).toEqual({ kind: 'feature', feature: 'guard', scope: 'user' });
    expect(scopedGuard.recommended?.target).toEqual({ kind: 'feature', feature: 'guard', scope: 'local' });
    expect(scopedMode.target).toEqual({ kind: 'setting', path: ['mode'], scope: 'user' });
    expect(scopedMode.recommended?.target).toEqual({ kind: 'setting', path: ['mode'], scope: 'local' });
  });
});

describe('config structured set target without schema', () => {
  it('requires conservative confirmation on non-feature targets while preserving feature fallback', () => {
    const [, light] = ConfigCompare.parse(structuredSample).rows;
    expect(light).toBeDefined();
    if (light !== undefined) expect(configRowModel(light, undefined).recommended?.security).toBe(true);
    const judgeRow = {
      agent: 'claude-code',
      key: 'features.judge',
      suggested: false,
      actual: true,
      state: 'differs' as const,
      set: { scope: 'user' as const, key: 'features.judge', value: false },
    };
    const kaizenRow = {
      ...judgeRow,
      key: 'features.kaizen',
      set: { scope: 'user' as const, key: 'features.kaizen', value: false },
    };
    expect(configRowModel(judgeRow, undefined).recommended?.security).toBe(false);
    expect(configRowModel(kaizenRow, undefined).recommended?.security).toBe(true);
  });
});
