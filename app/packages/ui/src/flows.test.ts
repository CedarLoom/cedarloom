import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { openGateCount, runsByStep } from './flow-runs.ts';
import { InboxGates } from './inbox-gates.tsx';
import { FlowsView } from './flows.tsx';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import type { WatchedRepos } from './watched-repos.ts';

type FlowList = components['schemas']['FlowList'];
type FlowShowResult = components['schemas']['FlowShowResult'];
type RunList = components['schemas']['RunList'];

const HASH_1 = '1'.repeat(64);
const HASH_2 = '2'.repeat(64);
const LIST: FlowList = {
  templates: [
    {
      id: 'builtin/implement-review',
      name: 'Implement with review',
      layer: 'builtin',
      file: '/p/implement-review.flow.json',
      planHash: HASH_1,
      steps: [],
    },
    {
      id: 'quick-check',
      name: 'Quick check',
      layer: 'user',
      file: '/u/quick-check.flow.json',
      planHash: HASH_2,
      steps: [],
    },
    { id: 'broken-flow', layer: 'project', file: '/r/broken.flow.json', error: 'entry step missing' },
  ],
};
const SHOWN: FlowShowResult = {
  id: 'builtin/implement-review',
  layer: 'builtin',
  file: '/p/implement-review.flow.json',
  planHash: HASH_1,
  template: {
    schemaVersion: 1,
    id: 'builtin/implement-review',
    name: 'Implement with review',
    description: 'Build, review, gate and merge.',
    entry: 'build',
    steps: [
      {
        id: 'build',
        kind: 'skill',
        writeAccess: 'workspace',
        role: 'build',
        skill: 'workflow',
        transitions: { ok: 'review' },
      },
      {
        id: 'review',
        kind: 'skill',
        skill: 'workflow',
        writeAccess: 'read-only',
        role: 'review',
        transitions: { approved: 'gate', findings: 'build' },
      },
      {
        id: 'gate',
        kind: 'gate',
        writeAccess: 'read-only',
        role: 'gate',
        gateKind: 'owner',
        transitions: { approved: 'merged' },
      },
      { id: 'merged', kind: 'end', writeAccess: 'read-only', outcome: 'merged' },
    ],
  },
  usedBy: { chains: [], triggers: [], defaults: [], unread: [] },
  extensionChecks: [
    { point: 'gate', extension: 'cswap', check: 'quota-check', layer: 'user', attached: true, why: null },
  ],
  resolvedSteps: [{ step: 'build', skill: 'workflow', layer: 'core', path: '/p/SKILL.md', sha256: 'a'.repeat(64) }],
  resolvedInstructions: [],
  resolveError: null,
};
const RUNS_INITIAL: RunList = {
  runs: [
    {
      runId: 'run-1',
      repo: 'acme/app',
      tracker: null,
      issue: 10,
      pr: 11,
      template: 'builtin/implement-review',
      risk: 'routine',
      step: 'build',
      status: 'open',
      gates: {},
    },
    {
      runId: 'run-other',
      repo: 'acme/app',
      tracker: null,
      issue: 12,
      pr: 13,
      template: 'quick-check',
      risk: 'routine',
      step: 'build',
      status: 'open',
      gates: { g: { kind: 'owner', status: 'open', headSha: 'b'.repeat(40), openedAt: '2026-12-17T08:00:00.000Z' } },
    },
  ],
  findings: [],
};
const RUNS_UPDATED: RunList = {
  runs: [
    ...RUNS_INITIAL.runs,
    {
      runId: 'run-2',
      repo: 'acme/site',
      tracker: null,
      issue: 20,
      pr: 21,
      template: 'builtin/implement-review',
      risk: 'critical',
      step: 'gate',
      status: 'open',
      gates: { g2: { kind: 'owner', status: 'open', headSha: 'c'.repeat(40), openedAt: '2026-12-17T09:00:00.000Z' } },
    },
  ],
  findings: [],
};
const WATCHED: WatchedRepos = {
  answered: okAnswer({ repos: [{ repo: 'acme/app', workMode: 'build', clone: '/src/app' }], findings: [] }),
  again: () => {},
  refresh: () => {},
};

const renderFlows = (tab?: 'diagram' | 'definition', runs: RunList = RUNS_INITIAL, step?: string) =>
  renderView(
    '/flows',
    () =>
      createElement(FlowsView, {
        client: api(),
        watched: WATCHED,
        search: { id: 'builtin/implement-review', tab, step },
      }),
    [
      [['flows', 'list', null], okAnswer(LIST)],
      [['flows', 'show', null, 'builtin/implement-review'], okAnswer(SHOWN)],
      [['journal'], okAnswer(runs)],
    ],
  );

describe('flows view', () => {
  it('renders the template list (including invalid error), tabs, step cards, and extension check badges', async () => {
    const html = await renderFlows();
    expect(html).toContain('Implement with review');
    expect(html).toContain('Quick check');
    expect(html).toContain('broken-flow');
    expect(html).toContain('entry step missing');
    expect(html).toContain('gate · cswap/quota-check');
  });

  it('renders Definition JSON, and the resolved skill and runs of the selected step in its panel', async () => {
    const def = await renderFlows('definition');
    expect(def).toContain('schemaVersion');
    const sel = await renderFlows(undefined, RUNS_INITIAL, 'build');
    expect(sel).toContain('workflow (core)');
    expect(sel).toContain('acme/app#11');
  });
});

describe('flows runs', () => {
  it('counts the active runs of a step on its tile and lists its open gates under Needs you', async () => {
    expect(await renderFlows('diagram', RUNS_INITIAL)).toContain('Step gate (gate), 0 active runs, 1 extension check');
    expect(await renderFlows('diagram', RUNS_INITIAL)).toContain('<span class="flows-count">0</span>');
    expect(
      runsByStep(RUNS_UPDATED.runs, 'builtin/implement-review', SHOWN.template.steps)
        .get('gate')
        ?.map((r) => r.runId),
    ).toEqual(['run-2']);
    expect(openGateCount(RUNS_UPDATED.runs, 'builtin/implement-review')).toBe(1);
    const updated = await renderFlows('diagram', RUNS_UPDATED);
    expect(updated).toContain('Step gate (gate), 1 active run (1 stuck), 1 extension check');
    expect(updated).toContain('<span class="flows-count">1</span>');
    const gates = await renderView(
      '/flows',
      () =>
        createElement(InboxGates, {
          client: api(),
          answered: okAnswer(RUNS_UPDATED),
          keep: () => true,
          templateId: 'builtin/implement-review',
        }),
      [],
    );
    expect(gates).toContain('acme/site#21');
    expect(gates).not.toContain('acme/app#13');
  });
});

it('flows needs you: hides an older template gate superseded by a newer gate on another template', async () => {
  const supersededRuns: RunList = {
    ...RUNS_UPDATED,
    runs: [
      ...RUNS_UPDATED.runs,
      {
        runId: 'run-newer-other',
        repo: 'acme/site',
        tracker: null,
        issue: 20,
        pr: 21,
        template: 'quick-check',
        risk: 'critical',
        step: 'gate',
        status: 'open',
        gates: {
          g: { kind: 'owner', status: 'open', headSha: 'a'.repeat(40), openedAt: '2026-12-19T00:00:00.000Z' },
        },
      },
    ],
  };
  const superseded = await renderView(
    '/flows',
    () =>
      createElement(InboxGates, {
        client: api(),
        answered: okAnswer(supersededRuns),
        keep: () => true,
        templateId: 'builtin/implement-review',
      }),
    [],
  );
  expect(superseded).not.toContain('acme/site#21');
});
