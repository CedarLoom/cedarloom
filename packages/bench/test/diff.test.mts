import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Run } from '@cedarloom/watcher/bench-lines';
import { diffOf } from '../src/diff.mts';
import { OPUS, runLine } from './bench-runs-of.mts';

test('bench diff: what changed of a configuration two runs share, and its measures on the tasks both ran', () => {
  const state = mkdtempSync(join(tmpdir(), 'cedarloom-bench-diff-'));
  const before = '2026-12-01T00:00:00.000Z', after = '2026-12-02T00:00:00.000Z';
  const lines: Run[] = [
    ...['t1', 't2'].map((t) => runLine(t, true, { started: before, settings: { 'bench': { k: 1 } } })),
    ...['t1', 't2'].map((t) => runLine(t, false, { started: after, plugin: { version: '1.1.0' }, agentVersion: '2.1.0' })),
    runLine('t1', true, { started: after, configuration: { ...OPUS, model: 'sonnet' } }),
  ];
  writeFileSync(join(state, 'bench.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const found = diffOf({ CEDARLOOM_STATE_DIR: state }, before, '20261202000000000');
  assert.deepEqual([found.added, found.removed], [['claude/sonnet/high/full'], []]);
  assert.deepEqual(found.setups.map((s) => s.changes.map((c) => [c.kind, c.name, c.before, c.after])), [[['plugin', 'version', '1.0.0', '1.1.0'], ['cli', 'version', '2.0.0', '2.1.0'], ['settings', 'bench.k', '1', null]]]);
  assert.deepEqual(found.setups[0]!.measures.map((m) => [m.key, m.before, m.after, m.tasks]), [['solved', 1, 0, 2]]);
});
