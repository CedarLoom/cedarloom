import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  addStep,
  deleteFlow,
  draftFromShown,
  duplicateDraft,
  type FlowShowResult,
  newBranch,
  newDraft,
  patchItem,
  previewFlow,
  removeStep,
  saveFlow,
  updateStep,
  variablesAt,
  whenPatch,
} from './flow-draft.ts';
import { FlowInspector } from './flow-inspector.tsx';
import { FlowPreviewBody } from './flow-preview-modal.tsx';
import type { paths } from './openapi.d.ts';
import { renderView } from './render-view.ts';
import { isObject } from './setting-rows.ts';

const HASH_1 = '1'.repeat(64);
const HASH_2 = '2'.repeat(64);
const HASH_3 = '3'.repeat(64);
const BUILTIN: FlowShowResult = {
  id: 'builtin/implement-review',
  layer: 'builtin',
  file: '/p/implement-review.flow.json',
  planHash: HASH_1,
  template: {
    schemaVersion: 1,
    id: 'builtin/implement-review',
    name: 'Implement with review',
    description: 'Build and stop.',
    entry: 'build',
    steps: [
      {
        id: 'build',
        kind: 'skill',
        skill: 'workflow',
        writeAccess: 'workspace',
        role: 'build',
        transitions: { ok: 'done' },
      },
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
    ],
  },
  usedBy: { chains: [], triggers: [], defaults: [], unread: [] },
  extensionChecks: [],
  resolvedSteps: [],
  resolvedInstructions: [],
  resolveError: null,
};
const USER_SHOWN: FlowShowResult = {
  ...BUILTIN,
  id: 'quick-check',
  layer: 'user',
  template: { ...BUILTIN.template, id: 'quick-check', name: 'Quick check' },
};
const CATALOG = {
  skills: [
    { name: 'workflow', layer: 'core' as const },
    { name: 'tdd', layer: 'user' as const },
  ],
  scripts: [{ id: 'stale-check', writeAccess: 'read-only' as const, watcherSafe: true }],
  modelRoles: ['build', 'review'],
  instructions: [],
  variables: [{ name: 'repo', class: 'safe' as const }],
};

const renderInspector = (shown: FlowShowResult) => {
  const draft = draftFromShown(shown);
  return renderView(
    '/flows',
    () =>
      createElement(FlowInspector, {
        draft,
        step: draft.template.steps[0],
        scope: '',
        shown,
        runs: [],
        catalog: CATALOG,
        knownModels: { claude: ['claude-opus-4-6'] },
        hasClone: true,
        error: undefined,
        onPick: () => {},
        onDuplicate: () => {},
        onPatchStep: () => {},
        onSetTransition: () => {},
        onRemoveStep: () => {},
        onPatchMeta: () => {},
        onScope: () => {},
        onGate: () => {},
      }),
    [],
  );
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const mockFlowClient = (sent: { url: string; expect?: string }[]) =>
  createClient<paths>({
    baseUrl: 'http://127.0.0.1:1',
    fetch: async (input) => {
      const req = new Request(input);
      const url = new URL(req.url).pathname;
      const body: unknown = await req.json();
      const expectVal =
        typeof body === 'object' && body !== null && 'expect' in body && typeof body.expect === 'string'
          ? body.expect
          : undefined;
      sent.push({ url, ...(expectVal === undefined ? {} : { expect: expectVal }) });
      if (url === '/api/flows/preview') {
        return jsonResponse({
          id: 'quick-check',
          file: '/u/quick-check.flow.json',
          previousPlanHash: HASH_1,
          nextPlanHash: HASH_2,
          changed: true,
          stepsAdded: ['verify'],
          stepsRemoved: ['old'],
          stepsChanged: ['build'],
        });
      }
      if (expectVal === HASH_1) {
        return jsonResponse(
          { code: 'flow.conflict', params: { id: 'quick-check', expected: HASH_1, actual: HASH_3 } },
          409,
        );
      }
      return jsonResponse({
        id: 'quick-check',
        file: '/u/quick-check.flow.json',
        previousPlanHash: HASH_3,
        planHash: HASH_2,
      });
    },
  });

describe('flows inspector', () => {
  it('updates draft steps, skill override, model assignment, transitions, meta, and gates while builtins stay read-only', async () => {
    const builtinHtml = await renderInspector(BUILTIN);
    expect(builtinHtml).not.toMatch(/<(input|select|textarea)/);
    expect(draftFromShown(BUILTIN).readOnly).toBe(true);

    const withUnknownSkill: FlowShowResult = {
      ...USER_SHOWN,
      template: {
        ...USER_SHOWN.template,
        steps: [
          {
            id: 'build',
            kind: 'skill',
            writeAccess: 'workspace',
            skill: 'custom-unlisted',
            transitions: { ok: 'done' },
          },
          { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
        ],
      },
    };
    const userHtml = await renderInspector(withUnknownSkill);
    expect(userHtml).toContain('custom-unlisted');
    expect(userHtml).toContain('id="flows-step-id"');
  });
});

it('flows step labels: a step takes the labels its ticket must have or lack, keeps them on a kind that takes them, and shows them', async () => {
  const flow = draftFromShown(USER_SHOWN).template;
  const patched = (template: typeof flow, key: 'has' | 'lacks', labels: string[]): typeof flow => {
    const step = template.steps.find((s) => s.id === 'build');
    return step === undefined ? template : updateStep(template, 'build', whenPatch(step, key, labels));
  };
  const both = patched(patched(flow, 'lacks', ['@risk', '@refine']), 'has', ['docs']);
  expect(both.steps[0]).toMatchObject({ when: { labels: { has: ['docs'], lacks: ['@risk', '@refine'] } } });
  expect(updateStep(both, 'build', { kind: 'script' }).steps[0]).toHaveProperty('when');
  expect(updateStep(both, 'build', { kind: 'gate' }).steps[0]).not.toHaveProperty('when');
  // A step left without a label always runs.
  expect(patched(patched(both, 'has', []), 'lacks', []).steps[0]).not.toHaveProperty('when');
  expect(await renderInspector({ ...BUILTIN, template: both })).toContain('@risk, @refine');
});

// A branch as id, first step and each step's id, kind, write access and transitions or outcome.
const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isObject) : []);
const branchShape = (b: Record<string, unknown>): unknown => [
  b['id'],
  b['entry'],
  records(b['steps']).map((st) => [st['id'], st['kind'], st['writeAccess'], st['transitions'] ?? st['outcome']]),
];
const RUN_THEN_DONE = [
  ['run', 'skill', 'read-only', { ok: 'done' }],
  ['done', 'end', 'read-only', 'done'],
];

it('flows kinds: a parallel, fanOut or merge step starts with the fields the format needs, and the panel offers its sources', async () => {
  const base = draftFromShown(USER_SHOWN).template;
  const t = addStep(addStep(addStep(base, 'fan', 'fanOut'), 'both', 'parallel'), 'pick', 'merge');
  const [fan, both, pick] = t.steps.slice(-3);
  expect(fan).toEqual({ id: 'fan', kind: 'fanOut', writeAccess: 'read-only', targets: [{}, {}], transitions: {} });
  expect(pick).toEqual({ id: 'pick', kind: 'merge', writeAccess: 'read-only', strategy: 'pick', transitions: {} });
  expect(both?.['writeAccess']).toBe('read-only');
  expect(records(both?.['branches']).map(branchShape)).toEqual([
    ['branch-1', 'run', RUN_THEN_DONE],
    ['branch-2', 'run', RUN_THEN_DONE],
  ]);
  expect(branchShape(newBranch([{ id: 'branch-1' }, { id: 'branch-3' }]))).toEqual(['branch-2', 'run', RUN_THEN_DONE]);
  expect(patchItem([{ agent: 'claude', model: 'opus' }, {}], 0, { agent: 'codex', model: '' })).toEqual([
    { agent: 'codex' },
    {},
  ]);
  const merge = t.steps.at(-1);
  if (merge === undefined) throw new Error('no merge step');
  const html = await renderInspector({ ...USER_SHOWN, template: { ...t, steps: [merge, ...t.steps] } });
  expect(html).toContain('<option value="fan">');
  const merged = updateStep(t, 'pick', { from: 'fan' });
  expect(removeStep(merged, 'fan').steps.at(-1)).toEqual({
    id: 'pick',
    kind: 'merge',
    writeAccess: 'read-only',
    strategy: 'pick',
    transitions: {},
  });
});

describe('flows duplicate', () => {
  it('duplicates a builtin starter into a new editable draft with expect none, and creates minimal new drafts', () => {
    const dup = duplicateDraft(BUILTIN, 'project', 'Default (copy)');
    expect({
      readOnly: dup.readOnly,
      expect: dup.expect,
      scope: dup.scope,
      dirty: dup.dirty,
      id: dup.template.id,
      steps: dup.template.steps.length,
    }).toEqual({
      readOnly: false,
      expect: 'none',
      scope: 'project',
      dirty: true,
      id: 'implement-review-copy',
      steps: 2,
    });
    expect(newDraft('user', 'Custom flow', 'A step.', ['custom-flow'])).toMatchObject({
      expect: 'none',
      readOnly: false,
      template: { id: 'custom-flow-2' },
    });
  });
});

describe('flows save', () => {
  it('previews step diffs, sends expect planHash on save, and surfaces stale-hash refusals', async () => {
    const sent: { url: string; expect?: string }[] = [];
    const client = mockFlowClient(sent);
    const draft = draftFromShown(USER_SHOWN);
    const preview = await previewFlow(client, 'acme/app', draft);
    expect(
      preview.ok && { a: preview.data.stepsAdded, r: preview.data.stepsRemoved, c: preview.data.stepsChanged },
    ).toEqual({
      a: ['verify'],
      r: ['old'],
      c: ['build'],
    });
    const conflict = await saveFlow(client, 'acme/app', draft);
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe('flow.conflict');
    expect(sent[1]).toEqual({ url: '/api/flows/save', expect: HASH_1 });
    const saved = await saveFlow(client, 'acme/app', { ...draft, expect: HASH_3 });
    expect(saved.ok && saved.data.planHash).toBe(HASH_2);
    const bodyHtml = await renderView(
      '/flows',
      () =>
        createElement(FlowPreviewBody, {
          preview: preview.ok ? preview.data : null,
          error: conflict.ok ? null : conflict.error,
          busy: false,
          onClose: () => {},
          onRetry: () => {},
          onSave: () => {},
        }),
      [],
    );
    expect(bodyHtml).toContain('verify');
    expect(bodyHtml).toContain('old');
    expect(bodyHtml).toContain('build');
    expect(bodyHtml).toContain('role="alert"');
  });
});

it('flows delete: asks to delete a shown user template at the planHash it was shown with', async () => {
  const sent: { url: string; expect?: string }[] = [];
  const client = mockFlowClient(sent);
  const shown = { id: 'quick-check', layer: 'user', planHash: HASH_1 } as const;
  await deleteFlow(client, 'acme/app', shown);
  expect(sent).toEqual([{ url: '/api/flows/delete', expect: HASH_1 }]);
});

it('flows step kind forms: project scope offers no Command, and argument menus list no untrusted variable', async () => {
  const look = { id: 'look', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'lint' } };
  const lint = {
    id: 'lint',
    kind: 'script',
    writeAccess: 'read-only',
    run: ['make', 'lint'],
    transitions: { ok: 'report' },
  };
  const report = {
    id: 'report',
    kind: 'instruction',
    writeAccess: 'read-only',
    text: 'Report.',
    transitions: { ok: 'done' },
  };
  const done = { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' };
  const steps = [look, lint, report, done];
  const template = { ...USER_SHOWN.template, entry: 'look', steps };
  const catalog = {
    ...CATALOG,
    variables: [
      { name: 'issue', class: 'safe' as const },
      { name: 'steps.<id>.outcome', class: 'safe' as const },
      { name: 'steps.<id>.summary', class: 'untrusted' as const },
    ],
  };
  // An argument takes safe variables alone: the run's and earlier steps' outcomes, no worker's summary.
  expect(variablesAt(template, 'lint', catalog, 'run')).toEqual([
    { name: 'issue', untrusted: false },
    { name: 'steps.look.outcome', untrusted: false },
  ]);
  // A worker's text takes the summary too, marked untrusted, and an earlier command's output file.
  expect(variablesAt(template, 'report', catalog, 'text')).toEqual([
    { name: 'issue', untrusted: false },
    { name: 'steps.look.outcome', untrusted: false },
    { name: 'steps.look.summary', untrusted: true },
    { name: 'steps.lint.outcome', untrusted: false },
    { name: 'steps.lint.output', untrusted: false },
  ]);
  const command = { ...template, steps: [lint, look, report, done] };
  const user = await renderInspector({ ...USER_SHOWN, template: command });
  expect(user).toMatch(/<input(?=[^>]*value="command")(?=[^>]*checked="")[^>]*>/);
  expect(user).not.toMatch(/<input(?=[^>]*value="command")(?=[^>]*disabled="")[^>]*>/);
  const project = await renderInspector({ ...USER_SHOWN, layer: 'project', template: command });
  expect(project).toMatch(/<input(?=[^>]*value="command")(?=[^>]*disabled="")[^>]*>/);
});
