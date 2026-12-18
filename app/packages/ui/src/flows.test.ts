import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { api } from './api.ts';
import { layoutFlow, openGateCount, runsByStep } from './flow-layout.ts';
import { InboxGates } from './inbox-gates.tsx';
import { FlowsView } from './flows.tsx';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { followEvents } from './watcher-events.tsx';

type FlowList = components['schemas']['FlowList'];
type FlowShowResult = components['schemas']['FlowShowResult'];
type RunList = components['schemas']['RunList'];

const HASH_1 = '1'.repeat(64);
const HASH_2 = '2'.repeat(64);
const LIST: FlowList = {
  templates: [
    {
      id: 'builtin/default',
      name: 'Default delivery',
      layer: 'builtin',
      file: '/p/default.flow.json',
      planHash: HASH_1,
    },
    { id: 'quick-check', name: 'Quick check', layer: 'user', file: '/u/quick-check.flow.json', planHash: HASH_2 },
    { id: 'broken-flow', layer: 'project', file: '/r/broken.flow.json', error: 'entry step missing' },
  ],
};
const SHOWN: FlowShowResult = {
  id: 'builtin/default',
  layer: 'builtin',
  file: '/p/default.flow.json',
  planHash: HASH_1,
  template: {
    schemaVersion: 1,
    id: 'builtin/default',
    name: 'Default delivery',
    description: 'Build, review, gate and merge.',
    entry: 'build',
    steps: [
      {
        id: 'build',
        kind: 'agent',
        writeAccess: 'workspace',
        role: 'build',
        skill: 'workflow',
        transitions: { ok: 'review' },
      },
      {
        id: 'review',
        kind: 'agent',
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
      { id: 'merged', kind: 'terminal', writeAccess: 'read-only', outcome: 'merged' },
    ],
  },
  extensionChecks: [
    { point: 'gate', extension: 'cswap', check: 'quota-check', layer: 'user', attached: true, why: null },
  ],
  resolvedSteps: [{ step: 'build', skill: 'workflow', layer: 'core', path: '/p/SKILL.md', sha256: 'a'.repeat(64) }],
  resolveError: null,
};
const RUNS_INITIAL: RunList = {
  runs: [
    {
      runId: 'run-1',
      repo: 'acme/app',
      issue: 10,
      pr: 11,
      template: 'builtin/default',
      risk: 'routine',
      step: 'build',
      status: 'open',
      gates: {},
    },
    {
      runId: 'run-other',
      repo: 'acme/app',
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
      issue: 20,
      pr: 21,
      template: 'builtin/default',
      risk: 'critical',
      step: 'gate',
      status: 'open',
      gates: { g2: { kind: 'owner', status: 'open', headSha: 'c'.repeat(40), openedAt: '2026-12-17T09:00:00.000Z' } },
    },
  ],
  findings: [],
};
const WATCHED: WatchedRepos = {
  answered: okAnswer({ repos: [{ repo: 'acme/app', paused: false, clone: '/src/app' }], findings: [] }),
  again: () => {},
  refresh: () => {},
};

const renderFlows = (tab?: 'diagram' | 'definition' | 'selection', runs: RunList = RUNS_INITIAL) =>
  renderView(
    '/flows',
    () => createElement(FlowsView, { client: api(), watched: WATCHED, search: { id: 'builtin/default', tab } }),
    [
      [['flows', 'list', null], okAnswer(LIST)],
      [['flows', 'show', null, 'builtin/default'], okAnswer(SHOWN)],
      [['journal'], okAnswer(runs)],
    ],
  );

describe('flows view', () => {
  it('renders the template list (including invalid error), tabs, SVG nodes, and extension check badges', async () => {
    const html = await renderFlows();
    expect(html).toContain('Default delivery');
    expect(html).toContain('Quick check');
    expect(html).toContain('broken-flow');
    expect(html).toContain('entry step missing');
    expect(html).toContain('Diagram');
    expect(html).toContain('Definition');
    expect(html).toContain('Selection');
    expect(html).toContain('role="group"');
    expect(html).toContain('gate · cswap/quota-check');
    expect(html).toContain('1 check');
    expect(html).toContain('Step build (agent), 1 active run, 0 extension checks');
    const layout = layoutFlow(SHOWN.template.steps, SHOWN.template.entry);
    expect(layout.nodes.map((n) => [n.step.id, n.rank])).toEqual([
      ['build', 0],
      ['review', 1],
      ['gate', 2],
      ['merged', 3],
    ]);
    expect(layout.edges.find((e) => e.from === 'review' && e.to === 'build')?.back).toBe(true);
    const edgeCases = layoutFlow(
      [
        { id: 'a', kind: 'agent', writeAccess: 'read-only', transitions: { retry: 'a', b: 'b', c: 'c' } },
        { id: 'b', kind: 'agent', writeAccess: 'read-only', transitions: { next: 'c' } },
        { id: 'c', kind: 'terminal', writeAccess: 'read-only', outcome: 'merged' },
      ],
      'a',
    );
    expect(edgeCases.edges.find((e) => e.label === 'retry')?.path).toContain('C');
    const sameRank = edgeCases.edges.find((e) => e.from === 'b' && e.to === 'c');
    expect(sameRank?.labelX).toBeGreaterThan(edgeCases.nodes.find((n) => n.step.id === 'b')?.x ?? 0);
  });

  it('renders Definition JSON and Selection details for the active step', async () => {
    const def = await renderFlows('definition');
    expect(def).toContain('schemaVersion');
    const sel = await renderFlows('selection');
    expect(sel).toContain('workflow (core)');
    expect(sel).toContain('ok -&gt; review');
    expect(sel).toContain('acme/app#11');
  });
});

describe('flows live', () => {
  it('refreshes step run tiles and Needs you gate count on a run.changed SSE event', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
    const events = new EventTarget();
    let payload = RUNS_INITIAL;
    const read = async () => okAnswer(payload);
    await queries.fetchQuery({ queryKey: ['journal'], queryFn: read });
    const observer = new QueryObserver(queries, { queryKey: ['journal'], queryFn: read });
    const unsubscribe = observer.subscribe(() => {});
    const stop = followEvents(events, queries);
    try {
      expect(await renderFlows('diagram', RUNS_INITIAL)).toContain(
        'Step gate (gate), 0 active runs, 1 extension check',
      );
      expect(await renderFlows('diagram', RUNS_INITIAL)).toContain('<span class="flows-count">0</span>');
      payload = RUNS_UPDATED;
      events.dispatchEvent(new Event('run.changed'));
      await vi.waitFor(() => {
        const fresh = queries.getQueryData<ReturnType<typeof okAnswer<RunList>>>(['journal'])?.answer.data;
        expect(
          runsByStep(fresh?.runs ?? [], 'builtin/default')
            .get('gate')
            ?.map((r) => r.runId),
        ).toEqual(['run-2']);
        expect(openGateCount(fresh?.runs ?? [], 'builtin/default')).toBe(1);
      });
      const updated = await renderFlows('diagram', RUNS_UPDATED);
      expect(updated).toContain('Step gate (gate), 1 active run, 1 extension check');
      expect(updated).toContain('<span class="flows-count">1</span>');
      const gates = await renderView(
        '/flows',
        () =>
          createElement(InboxGates, {
            client: api(),
            answered: okAnswer(RUNS_UPDATED),
            keep: () => true,
            templateId: 'builtin/default',
          }),
        [],
      );
      expect(gates).toContain('acme/site#21');
      expect(gates).not.toContain('acme/app#13');
    } finally {
      stop();
      unsubscribe();
    }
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
        templateId: 'builtin/default',
      }),
    [],
  );
  expect(superseded).not.toContain('acme/site#21');
});
