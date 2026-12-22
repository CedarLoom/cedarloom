import { createElement } from 'react';
import { expect, it } from 'vitest';
import { FlowDiagram } from './flow-diagram.tsx';
import { activeRunPaths, type FlowRun, type FlowStep, layoutFlow } from './flow-layout.ts';
import { renderView } from './render-view.ts';

const BUILD: FlowStep = {
  id: 'build',
  kind: 'skill',
  skill: 'workflow',
  writeAccess: 'workspace',
  transitions: { ok: 'review' },
};
const REVIEW: FlowStep = {
  id: 'review',
  kind: 'skill',
  skill: 'workflow',
  writeAccess: 'read-only',
  transitions: { approved: 'done' },
};
const DONE: FlowStep = { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' };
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
  tracker: null,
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
        invalidStep: undefined,
        check: { state: 'idle' },
        history: { canUndo: false, canRedo: false, onUndo: () => undefined, onRedo: () => undefined },
        onMove: () => undefined,
        onResetLayout: () => undefined,
        onSelect: () => undefined,
        onRename: () => undefined,
        onConnect: () => undefined,
        onDelete: () => undefined,
        onAddStep: () => undefined,
        ...overrides,
      }),
    [],
  );

const FAILING: FlowStep[] = [
  {
    id: 'ready',
    kind: 'script',
    writeAccess: 'read-only',
    transitions: { ok: 'spec', rejected: 'not-ready', fail: 'failed' },
  },
  {
    id: 'spec',
    kind: 'skill',
    skill: 'workflow',
    writeAccess: 'read-only',
    transitions: { ok: 'build', fail: 'failed' },
  },
  {
    id: 'build',
    kind: 'skill',
    skill: 'workflow',
    writeAccess: 'workspace',
    transitions: { ok: 'done', fail: 'failed' },
  },
  { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'merged' },
  { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  { id: 'not-ready', kind: 'end', writeAccess: 'read-only', outcome: 'not-ready' },
];

const placed = (layout: ReturnType<typeof layoutFlow>, id: string) => {
  const card = layout.steps.find((c) => c.step.id === id);
  if (card === undefined) throw new Error(`missing step ${id}`);
  return card;
};

it('flows layout: runs the main path top to bottom and puts end steps only side outcomes reach in one column beside it', () => {
  const layout = layoutFlow(FAILING, 'ready', false);
  const ready = placed(layout, 'ready');
  const spec = placed(layout, 'spec');
  const build = placed(layout, 'build');
  const done = placed(layout, 'done');
  const failed = placed(layout, 'failed');
  const notReady = placed(layout, 'not-ready');
  expect(ready.y < spec.y && spec.y < build.y && build.y < done.y).toBe(true);
  const right = Math.max(...[ready, spec, build, done].map((c) => c.x + c.width));
  expect(failed.x).toBe(notReady.x);
  expect(failed.x).toBeGreaterThan(right);
  expect(layout.steps.map((c) => c.step.id)).toEqual(['ready', 'spec', 'build', 'done', 'failed', 'not-ready']);
  expect(layout.edges.filter((e) => e.side).map((e) => e.id)).toEqual([
    'ready:rejected:not-ready',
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

it('flows layout: an editable step gets a new-outcome row while outcomes remain, an end step none', () => {
  const readOnly = layoutFlow(STEPS, 'build', false);
  const editable = layoutFlow(STEPS, 'build', true);
  expect(placed(editable, 'build').height).toBeGreaterThan(placed(readOnly, 'build').height);
  expect(placed(editable, 'done').height).toBe(placed(readOnly, 'done').height);
});

it('flows layout: puts the steps of one rank side by side', () => {
  const fork: FlowStep[] = [
    { id: 'root', kind: 'gate', writeAccess: 'read-only', transitions: { approved: 'left', rejected: 'right' } },
    { id: 'left', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'done' } },
    { id: 'right', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'done' } },
    DONE,
  ];
  const layout = layoutFlow(fork, 'root', false);
  expect(placed(layout, 'left').y).toBe(placed(layout, 'right').y);
  expect(placed(layout, 'left').x).not.toBe(placed(layout, 'right').x);
  expect(placed(layout, 'done').y).toBeGreaterThan(placed(layout, 'left').y);
});

it('flows layout: keeps the entry at the top when a loop leads back to it', () => {
  const loop: FlowStep[] = [
    { id: 'gate', kind: 'gate', writeAccess: 'read-only', transitions: { approved: 'done', rejected: 'refine' } },
    { id: 'refine', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', transitions: { ok: 'build' } },
    { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', transitions: { ok: 'gate' } },
    DONE,
  ];
  const layout = layoutFlow(loop, 'refine', false);
  expect(placed(layout, 'refine').y).toBeLessThan(placed(layout, 'build').y);
  expect(placed(layout, 'build').y).toBeLessThan(placed(layout, 'gate').y);
});

it('flows canvas: shows parallel branches and fanOut targets as lanes, and the new-outcome handle only when editable', async () => {
  const html = await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par', readOnly: false });
  expect(html.match(/<li><span>/g)).toHaveLength(4);
  expect(html.match(/data-side="true"/g)).toHaveLength(1);
  expect(html).toContain('data-handleid="+"');
  const locked = await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par' });
  expect(locked).not.toContain('data-handleid="+"');
});

it('flows canvas: marks the steps and edges on the path of a live run', async () => {
  const runsMap = new Map<string, FlowRun[]>([['review', [runAt('review')]]]);
  const paths = activeRunPaths(STEPS, 'build', runsMap);
  expect([...paths.activeSteps]).toEqual(['review']);
  expect([...paths.activeEdges]).toEqual(['build:ok:review']);
  const html = await renderDiagram({ runsMap });
  expect(html.match(/data-active="true"/g)).toHaveLength(1);
});
