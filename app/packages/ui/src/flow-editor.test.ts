import createClient from 'openapi-fetch';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  addStep,
  draftFromShown,
  duplicateDraft,
  type FlowShowResult,
  newDraft,
  parseDefinitionJson,
  previewFlow,
  removeStep,
  saveFlow,
  setTransition,
  updateGate,
  updateMeta,
  updateStep,
} from './flow-draft.ts';
import { FlowInspector } from './flow-inspector.tsx';
import type { paths } from './openapi.d.ts';
import { renderView } from './render-view.ts';

const HASH_1 = '1'.repeat(64);
const HASH_2 = '2'.repeat(64);
const HASH_3 = '3'.repeat(64);
const BUILTIN: FlowShowResult = {
  id: 'builtin/default',
  layer: 'builtin',
  file: '/p/default.flow.json',
  planHash: HASH_1,
  template: {
    schemaVersion: 1,
    id: 'builtin/default',
    name: 'Default delivery',
    description: 'Build and stop.',
    entry: 'build',
    steps: [
      { id: 'build', kind: 'agent', writeAccess: 'workspace', role: 'build', transitions: { ok: 'done' } },
      { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' },
    ],
  },
  extensionChecks: [],
  resolvedSteps: [],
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
};

const renderInspector = (shown: FlowShowResult) => {
  const draft = draftFromShown(shown);
  return renderView(
    '/flows',
    () =>
      createElement(FlowInspector, {
        draft,
        step: draft.template.steps[0],
        catalog: CATALOG,
        knownModels: { claude: ['claude-opus-4-6'] },
        hasClone: true,
        onPatchStep: () => {},
        onSetTransition: () => {},
        onAddStep: () => {},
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
    expect(builtinHtml).toContain('Built-in templates are read-only');
    expect(builtinHtml).toContain('disabled=""');
    expect(draftFromShown(BUILTIN).readOnly).toBe(true);

    let t = updateStep(draftFromShown(USER_SHOWN).template, 'build', {
      skill: 'tdd',
      modelRole: 'build',
      agent: 'claude',
      model: 'claude-opus-4-6',
      effort: 'high',
    });
    expect(t.steps[0]).toMatchObject({
      skill: 'tdd',
      modelRole: 'build',
      agent: 'claude',
      model: 'claude-opus-4-6',
      effort: 'high',
    });

    t = updateStep(
      setTransition(setTransition(addStep(t, 'verify'), 'build', 'ok', 'verify'), 'verify', 'ok', 'done'),
      'verify',
      { id: 'check' },
    );
    expect(t.steps[0]).toMatchObject({ transitions: { ok: 'check' } });
    t = removeStep(t, 'check');
    expect(t.steps.map((s) => s.id)).toEqual(['build', 'done']);
    expect(t.steps[0]).toMatchObject({ transitions: {} });

    t = updateGate(updateMeta(t, { name: 'Updated', description: 'New desc' }), 'critical', 'fixRounds', 3);
    expect(t.name).toBe('Updated');
    expect(t['gates']).toEqual({ critical: { fixRounds: 3 } });
    expect(parseDefinitionJson('not json').ok).toBe(false);
    expect(parseDefinitionJson(JSON.stringify(t)).ok).toBe(true);
  });
});

describe('flows duplicate', () => {
  it('duplicates a builtin starter into a new editable draft with expect none, and creates minimal new drafts', () => {
    const dup = duplicateDraft(BUILTIN, 'project');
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
      id: 'default-copy',
      steps: 2,
    });
    expect(newDraft('user')).toMatchObject({ expect: 'none', readOnly: false, template: { id: 'custom-flow' } });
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
  });
});
