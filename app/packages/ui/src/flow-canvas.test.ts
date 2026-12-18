import { createElement } from 'react';
import { expect, it } from 'vitest';
import { findDropTarget, FlowDiagram, handleStepKey } from './flow-diagram.tsx';
import { connectStep, type FlowTemplate, reorderStep, setTransition, shiftStep } from './flow-draft.ts';
import { activeRunPaths, type FlowRun, type FlowStep, type LayoutNode, layoutFlow } from './flow-layout.ts';
import { renderView } from './render-view.ts';

const BUILD: FlowStep = { id: 'build', kind: 'agent', writeAccess: 'workspace', transitions: { ok: 'review' } };
const REVIEW: FlowStep = { id: 'review', kind: 'agent', writeAccess: 'read-only', transitions: {} };
const DONE: FlowStep = { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'done' };
const TEMPLATE: FlowTemplate = {
  schemaVersion: 1,
  id: 'custom',
  name: 'Custom',
  description: 'Editable flow.',
  entry: 'build',
  steps: [BUILD, REVIEW, DONE],
};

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

const keyEvent = (key: string, mods: { alt?: boolean; ctrl?: boolean; meta?: boolean } = {}) => ({
  key,
  altKey: mods.alt ?? false,
  ctrlKey: mods.ctrl ?? false,
  metaKey: mods.meta ?? false,
  preventDefault: () => undefined,
});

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
        steps: TEMPLATE.steps,
        entry: TEMPLATE.entry,
        selectedId: undefined,
        checks: [],
        runsMap: new Map(),
        onSelect: () => undefined,
        ...overrides,
      }),
    [],
  );

const renderWithMotion = async (matches: boolean, runsMap: Map<string, FlowRun[]>): Promise<string> => {
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      matchMedia: () => ({ matches, addEventListener: () => undefined, removeEventListener: () => undefined }),
    },
  });
  try {
    return await renderDiagram({ runsMap });
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
  }
};

const nodeOf = (byId: ReadonlyMap<string, LayoutNode>, id: string): LayoutNode => {
  const node = byId.get(id);
  if (node === undefined) throw new Error(`missing node ${id}`);
  return node;
};

it('flows canvas edit: reorders, shifts within a column, and connects valid schema outcomes', () => {
  expect(reorderStep(TEMPLATE, 'build', 'review')).toBe(TEMPLATE);
  expect(reorderStep(TEMPLATE, 'done', 'review').steps.map((s) => s.id)).toEqual(['build', 'done', 'review']);
  expect(reorderStep(TEMPLATE, 'build', null).steps.map((s) => s.id)).toEqual(['review', 'done', 'build']);
  expect(shiftStep(TEMPLATE, 'build', 1, ['build', 'done']).steps.map((s) => s.id)).toEqual([
    'done',
    'review',
    'build',
  ]);
  expect(shiftStep(TEMPLATE, 'build', -1, ['build', 'done'])).toBe(TEMPLATE);
  const connected = connectStep(TEMPLATE, 'review', 'done');
  expect(connected.steps[1]?.['transitions']).toEqual({ ok: 'done' });
  const second = connectStep(connected, 'review', 'build');
  expect(second.steps[1]?.['transitions']).toEqual({ ok: 'done', fail: 'build' });
  expect(connectStep(connected, 'review', 'done')).toBe(connected);
  expect(connectStep(connected, 'done', 'build')).toBe(connected);
  expect(setTransition(second, 'review', 'ok', '').steps[1]?.['transitions']).toEqual({ fail: 'build' });
});

it('flows canvas edit: limits drops to the same rank and handles drop at end of column', () => {
  const twoRow: FlowStep[] = [
    { id: 'entry', kind: 'agent', writeAccess: 'read-only', transitions: { ok: 'top', fail: 'bot' } },
    { id: 'top', kind: 'agent', writeAccess: 'read-only', transitions: {} },
    { id: 'bot', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
  ];
  const { nodes } = layoutFlow(twoRow, 'entry');
  const byId = new Map(nodes.map((n) => [n.step.id, n]));
  const entry = nodeOf(byId, 'entry');
  const top = nodeOf(byId, 'top');
  const bot = nodeOf(byId, 'bot');
  expect(findDropTarget(nodes, { id: 'entry', startX: 0, startY: 0, dx: top.x - entry.x, dy: 0 })).toBeNull();
  expect(findDropTarget(nodes, { id: 'top', startX: 0, startY: 0, dx: 0, dy: 2 })).toBeNull();
  expect(findDropTarget(nodes, { id: 'top', startX: 0, startY: 0, dx: 0, dy: bot.y - top.y })).toEqual({
    highlightId: 'bot',
    beforeId: null,
  });
  expect(findDropTarget(nodes, { id: 'bot', startX: 0, startY: 0, dx: 0, dy: top.y - bot.y })).toEqual({
    highlightId: 'top',
    beforeId: 'top',
  });
});

it('flows canvas edit: guards Ctrl/Cmd+C, uses Alt+Up/Down, and hides controls when read-only', async () => {
  const log: string[] = [];
  const actions = {
    activate: (id: string) => log.push(`act:${id}`),
    connect: (id: string) => log.push(`conn:${id}`),
    cancel: () => log.push('cancel'),
    shift: (id: string, delta: -1 | 1) => log.push(`shift:${id}:${String(delta)}`),
  };
  handleStepKey(keyEvent('c'), BUILD, false, actions);
  handleStepKey(keyEvent('c', { ctrl: true }), BUILD, false, actions);
  handleStepKey(keyEvent('c', { meta: true }), BUILD, false, actions);
  handleStepKey(keyEvent('c'), DONE, false, actions);
  handleStepKey(keyEvent('Escape'), BUILD, false, actions);
  handleStepKey(keyEvent('ArrowDown', { alt: true }), BUILD, false, actions);
  handleStepKey(keyEvent('ArrowUp', { alt: true }), BUILD, false, actions);
  handleStepKey(keyEvent('ArrowLeft', { alt: true }), BUILD, false, actions);
  handleStepKey(keyEvent('c'), BUILD, true, actions);
  expect(log).toEqual(['conn:build', 'cancel', 'shift:build:1', 'shift:build:-1']);
  const editable = await renderDiagram({ readOnly: false, selectedId: 'build' });
  expect(editable).toContain('data-port="build"');
  expect(editable).toContain('aria-hidden="true"');
  expect(editable).not.toContain('data-port="done"');
  expect(editable).toContain('Disconnect ok from build to review');
  const locked = await renderDiagram({ readOnly: true, selectedId: 'build' });
  expect(locked).not.toContain('data-port=');
  expect(locked).not.toContain('Disconnect ok from build to review');
});

it('flows parallel layout: places parallel branches and fanOut targets side by side feeding merge with labels', async () => {
  const layout = layoutFlow(PARALLEL_STEPS, 'par');
  const byId = new Map(layout.nodes.map((n) => [n.step.id, n]));
  const lint = nodeOf(byId, 'par/lint');
  const test = nodeOf(byId, 'par/test');
  const fan = nodeOf(byId, 'fan');
  const claude = nodeOf(byId, 'fan:claude:opus:0');
  const codex = nodeOf(byId, 'fan:codex:gpt-5:1');
  const combine = nodeOf(byId, 'combine');
  expect([lint.rank, test.rank, fan.rank]).toEqual([1, 1, 2]);
  expect(lint.x).toBe(test.x);
  expect(lint.y).not.toBe(test.y);
  expect([claude.rank, codex.rank, combine.rank]).toEqual([3, 3, 4]);
  expect(claude.x).toBe(codex.x);
  expect(claude.y).not.toBe(codex.y);
  expect(
    layout.edges.some(
      (e) => e.from === claude.step.id && e.to === 'combine' && e.label === 'ok' && e.sourceFrom === 'fan',
    ),
  ).toBe(true);
  expect(layout.edges.some((e) => e.from === 'par' && e.to === 'done' && e.label === 'fail')).toBe(true);
  expect(layout.groups.map((g) => g.parentId).toSorted()).toEqual(['fan', 'par']);
  const html = await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par', readOnly: false });
  expect(html).toContain('role="img"');
  expect(html).toContain('opus (high)');
  expect(html).toContain('2 steps');
  expect(html).toContain('Disconnect ok from fan to combine');
});

it('flows parallel layout: staggers multiple back-edge labels vertically', () => {
  const multiBack = layoutFlow(
    [
      { id: 'a', kind: 'agent', writeAccess: 'read-only', transitions: { ok: 'b' } },
      { id: 'b', kind: 'agent', writeAccess: 'read-only', transitions: { ok: 'c' } },
      { id: 'c', kind: 'agent', writeAccess: 'read-only', transitions: { findings: 'a', fail: 'b' } },
    ],
    'a',
  );
  const findings = multiBack.edges.find((e) => e.label === 'findings');
  const fail = multiBack.edges.find((e) => e.label === 'fail');
  expect(findings?.labelY).not.toBe(fail?.labelY);
});

const SHARED_JOIN_STEPS: FlowStep[] = [
  {
    id: 'par',
    kind: 'parallel',
    writeAccess: 'read-only',
    branches: [
      { id: 'lint', steps: [{ id: 'l', kind: 'script', writeAccess: 'read-only' }] },
      { id: 'test', steps: [{ id: 't', kind: 'script', writeAccess: 'read-only' }] },
    ],
    transitions: { ok: 'done', fail: 'done' },
  },
  { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'merged' },
];

const insideAnyNode = (layout: ReturnType<typeof layoutFlow>, x: number, y: number): boolean =>
  layout.nodes.some((n) => x >= n.x && x <= n.x + n.width && y >= n.y && y <= n.y + n.height);

const labeledEdge = (layout: ReturnType<typeof layoutFlow>, label: string) => {
  const edge = layout.edges.find((e) => e.label === label);
  if (edge === undefined) throw new Error(`missing edge ${label}`);
  return edge;
};

it('flows parallel layout: routes multiple outcomes targeting the same join outside lane nodes with disconnect controls', async () => {
  const layout = layoutFlow(SHARED_JOIN_STEPS, 'par');
  const okEdge = labeledEdge(layout, 'ok');
  const failEdge = labeledEdge(layout, 'fail');
  expect([okEdge.sourceFrom, failEdge.sourceFrom]).toEqual(['par', 'par']);
  expect(okEdge.labelY).not.toBe(failEdge.labelY);
  expect(insideAnyNode(layout, okEdge.labelX, okEdge.labelY)).toBe(false);
  expect(insideAnyNode(layout, failEdge.labelX, failEdge.labelY)).toBe(false);
  const html = await renderDiagram({ name: 'Shared', steps: SHARED_JOIN_STEPS, entry: 'par', readOnly: false });
  expect(html).toContain('Disconnect ok from par to done');
  expect(html).toContain('Disconnect fail from par to done');
});

it('flows animation: highlights lane paths end to end and disables animation under prefers-reduced-motion', async () => {
  const runsMap = new Map<string, FlowRun[]>([['review', [runAt('review')]]]);
  const paths = activeRunPaths(TEMPLATE.steps, TEMPLATE.entry, runsMap);
  expect([...paths.activeSteps]).toEqual(['review']);
  expect([...paths.activeEdges]).toEqual(['build:ok:review']);
  const animated = await renderWithMotion(false, runsMap);
  expect(animated).toContain('data-reduced-motion="false"');
  expect(animated).toContain('data-animated="true"');
  const reduced = await renderWithMotion(true, runsMap);
  expect(reduced).toContain('data-reduced-motion="true"');
  expect(reduced).toContain('data-active="true"');
  expect(reduced).not.toContain('data-animated="true"');

  const atCombine = await renderDiagram({
    name: 'Parallel',
    steps: PARALLEL_STEPS,
    entry: 'par',
    runsMap: new Map([['combine', [runAt('combine')]]]),
  });
  const virtualMatches = [
    ...atCombine.matchAll(/data-edge-id="[^"]+::[^"]+" data-virtual="true"[^>]*><path[^>]*data-active="true"/g),
  ];
  expect(virtualMatches).toHaveLength(8);
});
