import type { ConfigCompare, SchemaNode } from '@cedarloom/core';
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
      target: { kind: 'feature', feature: 'guard' },
      input: { kind: 'toggle' },
      security: true,
    });
    expect(modelOf('mode', 'here', 'away')).toMatchObject({
      target: { kind: 'setting', path: ['mode'] },
      input: { kind: 'choice', options: ['here', 'away'] },
    });
    expect(modelOf('daysKept', 7, 14)).toMatchObject({
      target: { kind: 'setting', path: ['daysKept'] },
      input: { kind: 'text', draftKind: 'integer' },
    });
    expect(modelOf('readyIssues.label', 'ready', 'go')).toMatchObject({
      target: { kind: 'setting', path: ['readyIssues', 'label'] },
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
      target: { kind: 'feature', feature: 'judge' },
      actual: true,
      suggested: false,
      security: false,
      command: 'cedarloom config set --scope user features.judge false',
    });
    expect(kaizen.recommended).toEqual({
      key: 'features.kaizen',
      target: { kind: 'feature', feature: 'kaizen' },
      actual: true,
      suggested: false,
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
        target: { kind: 'feature', feature: 'judge' },
        actual: true,
        suggested: false,
        security: false,
        command: 'cedarloom config set --scope user features.judge false',
      },
      {
        key: 'features.kaizen',
        target: { kind: 'feature', feature: 'kaizen' },
        actual: true,
        suggested: false,
        security: true,
        command: 'cedarloom config set --scope user features.kaizen false',
      },
    ]);
    expect(tabs[1]?.recommended).toEqual([
      {
        key: 'mode',
        target: { kind: 'setting', path: ['mode'] },
        actual: 'away',
        suggested: 'here',
        security: false,
        command: 'cedarloom config set --scope user mode "here"',
      },
    ]);
    expect(tabs[2]?.recommended).toEqual([]);
    expect(tabs[3]?.recommended).toEqual([]);
  });
});
