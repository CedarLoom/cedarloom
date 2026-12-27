import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Run } from '@cedarloom/watcher/bench-lines';
import { regressionsOf } from '../src/regression.mts';
import { runLine } from './bench-runs-of.mts';

const BEFORE = '2026-12-01T00:00:00.000Z', AFTER = '2026-12-02T00:00:00.000Z';
const TASKS = ['t1', 't2', 't3', 't4', 't5', 't6'];
const suite = (started: string, solved: boolean, input = 100, more: Partial<Run> = {}) => TASKS.map((task) => runLine(task, solved, { started, tokens: { input_tokens: input, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, ...more }));
const found = (lines: Run[]) => regressionsOf(lines, () => 20).map((r) => [r.measure, r.risk, r.was, r.now]);

test('bench regressions: a separably lower solve rate, or tokens per solved task up over the threshold, on unchanged tasks of one risk class', () => {
  assert.deepEqual(found([...suite(BEFORE, true), ...suite(AFTER, false)]), [['solved', 'unknown', 1, 0]]);
  assert.deepEqual(found([...suite(BEFORE, true), ...suite(AFTER, true, 121, { risk: 'high' })]), [['tokensPerSolved', 'high', 100, 121]]);
  assert.deepEqual(found([...suite(BEFORE, true), ...suite(AFTER, true, 120)]), []);
  assert.deepEqual(found([...suite(BEFORE, true), ...suite(AFTER, false, 900, { content: 'changed' })]), []);
  // Only the newest run against the one before it.
  assert.deepEqual(found([...suite(BEFORE, true), ...suite(AFTER, false), ...suite('2026-12-03T00:00:00.000Z', false)]), []);
});
