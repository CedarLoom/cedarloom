import { createElement } from 'react';
import { expect, it } from 'vitest';
import { FlowDiagram } from './flow-diagram.tsx';
import { activeRunPaths, type FlowRun, type FlowStep, layoutFlow } from './flow-layout.ts';
import { renderView } from './render-view.ts';

const BUILD: FlowStep = { id: 'build', kind: 'agent', writeAccess: 'workspace', transitions: { ok: 'review' } };
const REVIEW: FlowStep = { id: 'review', kind: 'agent', writeAccess: 'read-only', transitions: { approved: 'done' } };
const DONE: FlowStep = { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' };
const STEPS: FlowStep[] = [BUILD, REVIEW, DONE];

const PARALLEL_STEPS: FlowStep[] = [
  {
    id: 'par',
    kind: 'parallel',
    writeAccess: 'read-only',
    branches: [
      { id: 'lint', entry: 'l', steps: [{ id: 'l', kind: 'script', writeAccess: 'read-only' }] },
      {
        id: 'test',
        entry: 't1',
        steps: [
          { id: 't1', kind: 'script', writeAccess: 'read-only' },
          { id: 't2', kind: 'script', writeAccess: 'read-only' },
        ],
      },
    ],
    transitions: { ok: 'fan', fail: 'done' },
  },
  {
    id: 'fan',
    kind: 'fanOut',
    writeAccess: 'read-only',
    targets: [
      { agent: 'claude', model: 'opus', effort: 'high' },
      { agent: 'codex', model: 'gpt-5' },
    ],
    transitions: { ok: 'combine' },
  },
  {
    id: 'combine',
    kind: 'merge',
    writeAccess: 'read-only',
    from: 'fan',
    strategy: 'dedupe',
    transitions: { ok: 'done', findings: 'par' },
  },
  DONE,
];

const runAt = (step: string): FlowRun => ({
  runId: `run-${step}`,
  repo: 'acme/app',
  issue: 1,
  pr: null,
  template: 'custom',
  risk: 'routine',
  step,
  status: 'open',
  gates: {},
});

const renderDiagram = (overrides: Partial<Parameters<typeof FlowDiagram>[0]>): Promise<string> =>
  renderView(
    '/flows',
    () =>
      createElement(FlowDiagram, {
        name: 'Custom',
        steps: STEPS,
        entry: 'build',
        selectedId: undefined,
        checks: [],
        runsMap: new Map(),
        readOnly: true,
        moved: {},
        onMove: () => undefined,
        onResetLayout: () => undefined,
        onSelect: () => undefined,
        onConnect: () => undefined,
        onDisconnect: () => undefined,
        ...overrides,
      }),
    [],
  );

const FAILING: FlowStep[] = [
  {
    id: 'ready',
    kind: 'script',
    writeAccess: 'read-only',
    transitions: { ok: 'spec', rejected: 'refine', fail: 'failed' },
  },
  { id: 'spec', kind: 'agent', writeAccess: 'read-only', transitions: { ok: 'build', fail: 'failed' } },
  { id: 'build', kind: 'agent', writeAccess: 'workspace', transitions: { ok: 'done', fail: 'failed' } },
  { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'merged' },
  { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
  { id: 'refine', kind: 'terminal', writeAccess: 'read-only', outcome: 'refine' },
];

const placed = (layout: ReturnType<typeof layoutFlow>, id: string) => {
  const card = layout.steps.find((c) => c.step.id === id);
  if (card === undefined) throw new Error(`missing step ${id}`);
  return card;
};

it('flows layout: runs the main path left to right and puts terminals only side outcomes reach in one lane below', () => {
  const layout = layoutFlow(FAILING, false);
  const ready = placed(layout, 'ready');
  const spec = placed(layout, 'spec');
  const build = placed(layout, 'build');
  const done = placed(layout, 'done');
  const failed = placed(layout, 'failed');
  const refine = placed(layout, 'refine');
  expect(ready.x < spec.x && spec.x < build.x && build.x < done.x).toBe(true);
  const bottom = Math.max(...[ready, spec, build, done].map((c) => c.y + c.height));
  expect(failed.y).toBe(refine.y);
  expect(failed.y).toBeGreaterThan(bottom);
  expect(layout.edges.filter((e) => e.side).map((e) => e.id)).toEqual([
    'ready:rejected:refine',
    'ready:fail:failed',
    'spec:fail:failed',
    'build:fail:failed',
  ]);
  expect(placed(layout, 'ready').outcomes.map((row) => [row.outcome, row.side])).toEqual([
    ['ok', false],
    ['rejected', true],
    ['fail', true],
  ]);
});

it('flows layout: an editable step gets a new-outcome row while outcomes remain, so its card grows by one row', () => {
  const readOnly = placed(layoutFlow(STEPS, false), 'build');
  const editable = placed(layoutFlow(STEPS, true), 'build');
  expect(editable.height - readOnly.height).toBe(24);
  expect(placed(layoutFlow(STEPS, true), 'done').height).toBe(placed(layoutFlow(STEPS, false), 'done').height);
});

it('flows canvas: shows parallel branches and fanOut targets as lanes, and the new-outcome handle only when editable', async () => {
  const html = await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par', readOnly: false });
  expect(html).toContain('opus (high)');
  expect(html).toContain('2 steps');
  expect(html).toContain('fail → done');
  expect(html).toContain('+ outcome');
  const locked = await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par' });
  expect(locked).not.toContain('+ outcome');
});

it('flows canvas: marks the steps and edges on the path of a live run', async () => {
  const runsMap = new Map<string, FlowRun[]>([['review', [runAt('review')]]]);
  const paths = activeRunPaths(STEPS, 'build', runsMap);
  expect([...paths.activeSteps]).toEqual(['review']);
  expect([...paths.activeEdges]).toEqual(['build:ok:review']);
  const html = await renderDiagram({ runsMap });
  expect(html.match(/data-active="true"/g)).toHaveLength(1);
});
