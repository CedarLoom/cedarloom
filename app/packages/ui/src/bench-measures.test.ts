import { BenchRuns } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { pointsOf, recommendationsOf, suitesOf, summaryOf, totalsOf } from './bench-measures.ts';
import recorded from './fixtures/bench.jsonl?raw';

// The runs of a bench.jsonl, each after a line break.
const lines = recorded.split('\n').slice(1);
const { runs } = BenchRuns.parse({ runs: lines.map((line): unknown => JSON.parse(line)) });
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

it('bench recommendations: the highest pass rate, the fewest tokens per solved task and the fewest tokens per run', () => {
  const { pass, tokens, cost } = recommendationsOf(totals);
  expect([pass?.label, tokens?.label, cost?.label]).toEqual([
    'claude/claude-opus-5-5/high/full',
    'claude/claude-opus-5-5/high/no-review',
    'claude/claude-sonnet-5-5/medium/full',
  ]);
  expect(cost?.tokensPerRun).toBe(150_000);
});

it('bench totals: configurations whose labels read alike stay apart', () => {
  const alike = suite.slice(0, 1).flatMap((run) => [
    { ...run, configuration: { host: 'claude', model: 'a/b', variant: 'full' } },
    { ...run, configuration: { host: 'claude', model: 'a', effort: 'b', variant: 'full' } },
  ]);
  expect(totalsOf(alike).map(({ label, k }) => [label, k])).toEqual([
    ['claude/a/b/full', 1],
    ['claude/a/b/full', 1],
  ]);
});
