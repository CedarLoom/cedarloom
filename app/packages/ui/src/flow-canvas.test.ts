import { createElement } from 'react';
import { expect, it } from 'vitest';
import { changeIn, stepAt } from './flow-branches.ts';
import { FlowDiagram } from './flow-diagram.tsx';
import { type FlowTemplate, updateStep } from './flow-draft.ts';
import { layoutFlow } from './flow-layout.ts';
import { type FlowRun, marksOf, runsByStep, takenLines, withStuck } from './flow-runs.ts';
import type { FlowStep } from './flow-step.ts';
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
  risk: 'medium',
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
        invalidStep: undefined,
        skipped: new Set<string>(),
        check: { state: 'idle' },
        history: { canUndo: false, canRedo: false, onUndo: () => undefined, onRedo: () => undefined },
        onSelect: () => undefined,
        onRename: () => undefined,
        onConnect: () => undefined,
        onDelete: () => undefined,
        onAddStep: () => undefined,
        ...overrides,
      }),
    [],
  );

const agent = (id: string, transitions: Record<string, string>, more: Partial<FlowStep> = {}): FlowStep => ({
  id,
  kind: 'skill',
  skill: 'workflow',
  writeAccess: 'read-only',
  transitions,
  ...more,
});
const REVIEWED: FlowStep[] = [
  agent('ready', { ok: 'build', rejected: 'not-ready', fail: 'failed' }),
  agent('build', { ok: 'check', fail: 'failed' }, { writeAccess: 'workspace', role: 'build' }),
  agent('check', { approved: 'gate', ok: 'review' }),
  agent('review', { approved: 'gate', findings: 'fix' }, { role: 'review' }),
  agent('fix', { ok: 'gate', fail: 'failed' }, { writeAccess: 'workspace', role: 'fix' }),
  {
    id: 'gate',
    kind: 'gate',
    gateKind: 'checks',
    writeAccess: 'read-only',
    transitions: { approved: 'done', findings: 'fix' },
  },
  DONE,
  { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
  { id: 'not-ready', kind: 'end', writeAccess: 'read-only', outcome: 'not-ready' },
];

const laidOut = (steps: FlowStep[], entry: string, editable = false) =>
  layoutFlow({ steps, entry, editable, isOpen: () => true }, 900);

it('flows layout: the way through every check is one column, a way back runs left of it, a way past steps right', () => {
  const { stages, steps, edges } = laidOut(REVIEWED, 'ready');
  expect(steps.map((card) => card.step.id)).toEqual(['ready', 'build', 'check', 'review', 'fix', 'gate']);
  expect(new Set(steps.map((card) => card.x)).size).toBe(1);
  expect(stages.map(({ name, steps: inside }) => [name, inside])).toEqual([
    ['Prepare', ['ready']],
    ['Build', ['build', 'check']],
    ['Review', ['review', 'fix']],
    ['Merge', ['gate']],
  ]);
  expect(edges.map(({ id, route, label }) => [id, route, label?.text ?? null])).toEqual([
    ['ready:build', 'straight', null],
    ['build:check', 'straight', null],
    ['check:review', 'straight', 'ok'],
    ['review:fix', 'straight', 'findings'],
    ['fix:gate', 'straight', null],
    ['gate:fix', 'back', 'findings: Fix'],
    ['review:gate', 'skip', 'approved: Gate'],
    ['check:gate', 'skip', 'approved: Gate'],
  ]);
  expect(steps[0]?.ends).toEqual(['not-ready']);
});

it('flows layout: named stages keep their names and order, and a step without one joins the step before it', () => {
  const named = REVIEWED.map((step) =>
    step.id === 'ready' || step.id === 'review' ? { ...step, stage: `My ${step.id}` } : step,
  );
  expect(laidOut(named, 'ready').stages.map(({ name, steps }) => [name, steps])).toEqual([
    ['My ready', ['ready', 'build', 'check']],
    ['My review', ['review', 'fix', 'gate']],
  ]);
});

it('flows layout: a draft shows its ends as cards, and a step no run reaches comes last', () => {
  const { steps } = laidOut([agent('loose', {}), ...STEPS], 'build', true);
  expect(steps.map((card) => card.step.id)).toEqual(['build', 'review', 'loose', 'done']);
});

it('flows branches: an edit of a step in a branch changes that branch alone, and the parallel step writes when it does', () => {
  const template: FlowTemplate = {
    schemaVersion: 1,
    id: 'custom',
    name: 'Custom',
    description: '',
    entry: 'par',
    steps: PARALLEL_STEPS,
  };
  const found = stepAt(template, 'par/test/t2');
  expect([found?.step.id, found?.scope, found?.template.entry]).toEqual(['t2', 'par/test/', 't1']);
  expect(stepAt(template, 'par/lint/t2')).toBeUndefined();
  const next = changeIn(template, 'par/test/', (inside) => updateStep(inside, 't2', { writeAccess: 'workspace' }));
  expect(next.steps[0]).toMatchObject({
    writeAccess: 'workspace',
    branches: [{ steps: [{ writeAccess: 'read-only' }] }, { steps: [{ id: 't1' }, { writeAccess: 'workspace' }] }],
  });
  expect(next.steps.slice(1)).toEqual(PARALLEL_STEPS.slice(1));
  expect(changeIn(template, 'par/test/', (inside) => inside)).toBe(template);
});

it('flows canvas: a parallel and a fanOut step say how many run at once, and only a draft connects steps', async () => {
  const html = await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par', readOnly: false });
  expect(html).toContain('2 branches at the same time');
  expect(html).toContain('2 models on one task');
  expect(html).toContain('connectionindicator');
  expect(await renderDiagram({ name: 'Parallel', steps: PARALLEL_STEPS, entry: 'par' })).not.toContain(
    'connectionindicator',
  );
});

const ran = (...steps: string[]): FlowRun => ({
  ...runAt(steps.at(-1) ?? ''),
  steps: steps.map((step, index) => ({
    step,
    status: index === steps.length - 1 ? 'running' : 'ok',
    startedAt: '2026-12-24T08:00:00.000Z',
    endedAt: index === steps.length - 1 ? null : '2026-12-24T08:05:00.000Z',
  })),
});

const taken = (run: FlowRun) => [...takenLines(REVIEWED, runsByStep([run], 'custom', REVIEWED))];

it('flows runs: the marked lines are the way the run took, through a step its risk level leaves out', () => {
  // The shortest way to the gate skips the review this run went through.
  expect(taken(ran('ready', 'build', 'check', 'review', 'fix', 'gate'))).toEqual([
    'ready:build',
    'build:check',
    'check:review',
    'review:fix',
    'fix:gate',
  ]);
  expect(taken(ran('ready', 'check'))).toEqual(['ready:build', 'build:check']);
});

it('flows runs: a task is stuck on a question or while its agent is silent, comes first, and tries again on a second round', () => {
  const asks: FlowRun = { ...ran('build'), waiting: { kind: 'question', reason: 'Which one?' } };
  expect(marksOf([ran('build'), ran('fix', 'gate', 'fix'), asks])).toEqual(['stuck', 'again', 'running']);
  const job = {
    kind: 'worker',
    repo: 'acme/app',
    numbers: [11],
    titles: [],
    sessionProvider: 'plain',
    started: '2026-12-24T08:00:00.000Z',
    status: 'running',
    job: 'w1',
    metrics: {},
    lastOutput: '2026-12-24T08:30:00.000Z',
  };
  const health = {
    running: true,
    pid: 42,
    polled: null,
    began: null,
    beat: null,
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 4,
  };
  const read = { health, inProgress: [job] };
  const at = (time: string) =>
    marksOf(
      withStuck([{ ...ran('build'), repo: 'acme/app', issue: 11 }], {
        overview: read,
        stuckMinutes: 30,
        now: Date.parse(time),
      }),
    );
  expect([at('2026-12-24T08:59:00.000Z'), at('2026-12-24T09:00:00.000Z')]).toEqual([['running'], ['stuck']]);
  // Runs of no issue and no pull request: only the one the silent worker works for is stuck.
  const bare = { repo: 'acme/app', issue: null, pr: null };
  const unnumbered = withStuck(
    [
      { ...ran('build'), ...bare },
      { ...ran('fix'), ...bare },
    ],
    {
      overview: { health, inProgress: [{ ...job, numbers: [], run: ran('build').runId }] },
      stuckMinutes: 30,
      now: Date.parse('2026-12-24T09:00:00.000Z'),
    },
  );
  expect(unnumbered.map(({ stuck }) => stuck)).toEqual([true, false]);
});

it('flows runs: a run in a branch counts at its parallel step', () => {
  // A second parallel step holds the same step ids: the run's record says which of the two it ran.
  const [par] = PARALLEL_STEPS;
  const steps = [
    agent('start', { ok: 'other', findings: 'par' }),
    { ...par, id: 'other', kind: 'parallel', writeAccess: 'read-only' },
    ...PARALLEL_STEPS,
  ];
  const [start, inner] = ran('start', 't2').steps ?? [];
  const inBranch = {
    ...runAt('t2'),
    steps: [start, inner && { ...inner, branchPath: ['par:test'] }].filter((s) => s !== undefined),
  };
  const byStep = runsByStep([inBranch], 'custom', steps);
  expect([...byStep.keys()]).toEqual(['par']);
  expect([...takenLines(steps, byStep)]).toEqual(['start:par']);
});
