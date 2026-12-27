import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from '@cedarloom/monitor/inventory';
import type { Run } from '@cedarloom/watcher/bench-lines';
import { factorLines } from '../src/factors.mts';
import { runLine } from './bench-runs-of.mts';

test('bench report --by plugin: a run counts under each plugin active in its inventory, and (none) without one', () => {
  const setups = { aaaaaaaaaaaa: { plugins: [{ name: 'on', enabled: true }, { name: 'off', enabled: false }] }, bbbbbbbbbbbb: { plugins: [] } } as unknown as Record<string, ReturnType<typeof load>>;
  const runs: Run[] = [runLine('t1', true, { inventory: 'aaaaaaaaaaaa' }), runLine('t2', false, { inventory: 'aaaaaaaaaaaa' }), runLine('t1', false, { inventory: 'bbbbbbbbbbbb' })];
  const rows = factorLines('plugin', runs, (hash) => setups[hash]!).map((line) => line.split(/ {2,}/));
  assert.deepEqual(rows.slice(1).map(([name, tasks, tries, solved, tokens]) => [name, tasks, tries, solved!.split(' ')[0], tokens!.split(' ')[0]]), [['(none)', '1', '1', '0%', '-'], ['on', '2', '2', '50%', '200t']]);
});
