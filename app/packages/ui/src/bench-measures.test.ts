import { BenchRuns } from '@cedarloom/core';
import { expect, it } from 'vitest';
import {
  cleanOf,
  headingsOf,
  matrixOf,
  pointsOf,
  progressOf,
  recommendationsOf,
  suitesOf,
  summaryOf,
  tieShifts,
  totalsOf,
} from './bench-measures.ts';
import recorded from './fixtures/bench.jsonl?raw';

// The runs of a bench.jsonl, each after a line break.
const lines = recorded.split('\n').slice(1);
const { runs } = BenchRuns.parse({ runs: lines.map((line): unknown => JSON.parse(line)), state: null, findings: [] });
const suite = runs.filter((run) => run.suite === 'default');
const totals = totalsOf(suite);

it('bench view points: one per configuration on the chosen axes', () => {
  expect(suitesOf(runs)).toEqual(['default', 'smoke']);
  expect(pointsOf(totals, 'tokensPerSolved', 'passAtK')).toMatchObject([
    { label: 'claude/claude-opus-5-5/high/full', x: 433_333, y: 1 },
    { label: 'claude/claude-sonnet-5-5/medium/full', x: 337_500, y: 2 / 3 },
    { label: 'claude/claude-opus-5-5/high/no-review', x: 281_250, y: 1 },
    { label: 'claude/claude-opus-5-5/high/full@v0.30.0', x: 525_000, y: 1 },
  ]);
  expect(pointsOf(totals, 'wallMs', 'passHatK')).toMatchObject([
    { label: 'claude/claude-opus-5-5/high/full', x: 1_800_000, y: 1 },
    { label: 'claude/claude-sonnet-5-5/medium/full', x: 900_000, y: 1 / 3 },
    { label: 'claude/claude-opus-5-5/high/no-review', x: 1_100_000, y: 2 / 3 },
    { label: 'claude/claude-opus-5-5/high/full@v0.30.0', x: 1_320_000, y: 0 },
  ]);
  // The failed run of the pinned version counts in no cell, but its tokens count in the suite's.
  expect(summaryOf(suite)).toEqual({ tokens: 8_600_000, runs: 31 });
});

it('bench recommendations: no pass pick the tasks cannot separate, the fewest tokens per solved task and per run', () => {
  const { pass, unseparated, tokens, cost } = recommendationsOf(totals);
  expect([pass?.label, unseparated?.first.label, unseparated?.second.label, tokens?.label, cost?.label]).toEqual([
    undefined,
    'claude/claude-opus-5-5/high/full',
    'claude/claude-opus-5-5/high/no-review',
    'claude/claude-opus-5-5/high/no-review',
    'claude/claude-sonnet-5-5/medium/full',
  ]);
  expect(cost?.tokensPerRun).toBe(150_000);
});

it('bench totals: configurations whose labels read alike stay apart', () => {
  const alike = suite.slice(0, 1).flatMap((run) => [
    { ...run, configuration: { agent: 'claude', model: 'a/b', variant: 'full' } },
    { ...run, configuration: { agent: 'claude', model: 'a', effort: 'b', variant: 'full' } },
  ]);
  expect(totalsOf(alike).map(({ label, k }) => [label, k])).toEqual([
    ['claude/a/b/full', 1],
    ['claude/a/b/full', 1],
  ]);
});

it('bench totals: reviewers, settings and the models an alias ran have rows of their own, a run that failed unread joins the newest, a contaminated one is out', () => {
  const base = { agent: 'claude', model: 'opus', variant: 'full' };
  const review = { agent: 'codex', model: 'gpt-5.6', effort: 'high' };
  const settings = { flow: { reviewCommand: true, maxRounds: 2 } };
  const mixed = suite.slice(0, 1).flatMap((run) => [
    { ...run, configuration: base, models: ['claude-opus-5-5'] },
    { ...run, configuration: base, models: ['claude-opus-5-6'] },
    { ...run, configuration: base, error: 'claude ended: exit 1' },
    { ...run, configuration: { ...base, review }, reviewModels: ['gpt-5.6-a'] },
    { ...run, configuration: { ...base, review }, reviewModels: ['gpt-5.6-b'] },
    { ...run, configuration: { ...base, flow: 'builtin/implement', tokenCap: 900, settings } },
    { ...run, configuration: { ...base, model: 'sonnet' }, contaminated: true as const },
  ]);
  expect(totalsOf(cleanOf(mixed)).map(({ label, runs: own }) => [label, own.length])).toEqual([
    ['claude/opus/full [claude-opus-5-5]', 1],
    ['claude/opus/full [claude-opus-5-6]', 2],
    ['claude/opus/full+review:codex/gpt-5.6/high review [gpt-5.6-a]', 1],
    ['claude/opus/full+review:codex/gpt-5.6/high review [gpt-5.6-b]', 1],
    ['claude/opus/full+flow:builtin/implement+cap:900+{flow.maxRounds=2,flow.reviewCommand=true}', 1],
  ]);
});

// Runs of a configuration on tasks, one string of outcomes per task: s solved, x not.
const runsOf = (model: string, outcomes: Record<string, string>) =>
  suite.slice(0, 1).flatMap((run) =>
    Object.entries(outcomes).flatMap(([task, solved]) =>
      solved.split('').map((outcome) =>
        Object.assign({}, run, {
          task,
          configuration: { agent: 'claude', model, variant: 'full' },
          solved: outcome === 's',
        }),
      ),
    ),
  );

it('bench totals: two configurations on three tasks give each solve rate with its 95% interval clustered by task', () => {
  const bench = [
    ...runsOf('a', { t1: 'sss', t2: 'sss', t3: 'ssx' }),
    ...runsOf('b', { t1: 'xxx', t2: 'sxx', t3: 'xxx' }),
  ];
  expect(totalsOf(bench).map(({ solveRate, interval }) => ({ solveRate, interval }))).toEqual([
    { solveRate: expect.closeTo(0.8889, 4), interval: { low: expect.closeTo(0.6711, 4), high: 1 } },
    { solveRate: expect.closeTo(0.1111, 4), interval: { low: 0, high: expect.closeTo(0.3289, 4) } },
  ]);
  // The paired difference, 78% with the interval 56% to 100%, holds no 0.
  expect(recommendationsOf(totalsOf(bench))).toMatchObject({ pass: { label: 'claude/a/full' }, unseparated: null });
});

it('bench recommendations: two configurations whose paired difference holds 0 are not separable', () => {
  const bench = [
    ...runsOf('a', { t1: 'sss', t2: 'sss', t3: 'sxx' }),
    ...runsOf('b', { t1: 'sss', t2: 'ssx', t3: 'sxx' }),
  ];
  expect(recommendationsOf(totalsOf(bench))).toMatchObject({
    pass: null,
    unseparated: {
      first: { label: 'claude/a/full' },
      second: { label: 'claude/b/full' },
      difference: { low: expect.closeTo(-0.1067, 4), high: expect.closeTo(0.3289, 4) },
    },
  });
});

it('bench matrix: a suite run that recorded fewer runs than it planned marks the runs each planned cell lacks, one with no run too', () => {
  const started = '2026-12-19T07:12:48.000Z';
  const [a, b, c] = ['a', 'b', 'c'].map((model) => ({ agent: 'claude', model, variant: 'full' }));
  const cells = ['t1', 't2'].flatMap((task) => [a, b, c].map((configuration) => ({ task, configuration })));
  const bench = [
    ...runsOf('a', { t1: 'xx', t2: 'xx' }),
    ...runsOf('b', { t1: 'xx' }),
    ...runsOf('b', { t2: 'x' }).map((run) => Object.assign({}, run, { error: 'antigravity ended: exit 1' })),
  ].map((run, index) => Object.assign({}, run, { started, planned: 12, k: 2, cells, run: (index % 2) + 1 }));
  const progress = progressOf(bench, { suite: bench[0]?.suite ?? '', started, running: true, stopped: null });
  expect(progress).toMatchObject({ started, planned: 12, recorded: 7 });
  expect(
    [...matrixOf(bench, progress)].map(([task, row]) => [
      task,
      [...row.values()].map((cell) => [cell.k, cell.missing, cell.runs.length]),
    ]),
  ).toEqual([
    [
      't1',
      [
        [2, 0, 2],
        [2, 0, 2],
        [0, 2, 0],
      ],
    ],
    [
      't2',
      [
        [2, 0, 2],
        [0, 1, 1],
        [0, 2, 0],
      ],
    ],
  ]);
  expect(totalsOf(bench, progress).map(({ label, k }) => [label, k])).toEqual([
    ['claude/a/full', 4],
    ['claude/b/full', 2],
    ['claude/c/full', 0],
  ]);
  // A suite run that recorded every planned run, or a line without k and the cells, is complete.
  expect(
    progressOf(
      bench.slice(0, 4).map((run) => Object.assign({}, run, { planned: 4 })),
      null,
    ),
  ).toBeNull();
  expect(progressOf(runsOf('a', { t1: 'x' }), null)).toBeNull();
});

it('bench matrix: the title of a task is the one its runs record', () => {
  const titled = runsOf('a', { t1: 'x', t2: 'x' }).map((run, index) =>
    index === 0 ? Object.assign({}, run, { heading: 'fix: the first' }) : run,
  );
  expect([...headingsOf(titled)]).toEqual([['t1', 'fix: the first']]);
});

const shifts = (points: { x: number; y: number }[]): number[] => tieShifts(points).map(({ shift }) => shift);

it('chart: tied bench points sit side by side around their position, a lone point stays on it', () => {
  expect(
    shifts([
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 1 },
      { x: 1, y: 1 },
    ]),
  ).toEqual([-1, 0, 0, 1]);
  expect(
    shifts([
      { x: 3, y: 0.5 },
      { x: 3, y: 0.5 },
    ]),
  ).toEqual([-0.5, 0.5]);
});

it('bench progress: a failed run fails alone while the suite runs, and the suite run stops as its state says', () => {
  const started = '2026-12-19T07:12:48.000Z';
  const cells = [{ task: 't1', configuration: { agent: 'claude', model: 'a', variant: 'full' } }];
  const bench = runsOf('a', { t1: 'x' }).map((run) =>
    Object.assign({}, run, { started, planned: 2, k: 2, cells, error: 'claude ended with an error: boom' }),
  );
  const name = bench[0]?.suite ?? '';
  expect(progressOf(bench, { suite: name, started, running: true, stopped: null })).toMatchObject({
    status: 'running',
    stopped: null,
  });
  const stopped = { suite: name, started, running: false, stopped: 'claude hit its usage limit' };
  expect(progressOf(bench, stopped)).toMatchObject({ status: 'stopped', stopped: 'claude hit its usage limit' });
  expect(progressOf(bench, { ...stopped, started: '2026-12-19T09:00:00.000Z' })).toMatchObject({
    status: 'unknown',
    stopped: null,
  });
});
