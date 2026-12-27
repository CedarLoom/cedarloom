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
  const priced = [{ agent: 'claude', model: 'opus', tokens: { input_tokens: 100, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, usd: 1 }];
  const lines: Run[] = [
    ...['t1', 't2'].map((t) => runLine(t, true, { started: before, spend: priced, settings: { 'bench.k': 1 }, userConfig: { 'bench.k': 1, 'flow.default': 'a' } })),
    // Without a price, but of a task the newer run did not run.
    runLine('t3', true, { started: before }),
    ...['t1', 't2'].map((t) => runLine(t, true, { started: after, spend: priced, userConfig: { 'bench.k': 2, 'flow.default': 'a' }, plugin: { version: '1.1.0' }, agentVersion: '2.1.0' })),
    runLine('t1', true, { started: after, configuration: { ...OPUS, model: 'sonnet' } }),
  ];
  writeFileSync(join(state, 'bench.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const found = diffOf({ CEDARLOOM_STATE_DIR: state }, before, '20261202000000000');
  assert.deepEqual([found.added, found.removed], [['claude/sonnet/high/full'], []]);
  assert.deepEqual(found.setups.map((s) => s.changes.map((c) => [c.kind, c.name, c.before, c.after])), [[['plugin', 'version', '1.0.0', '1.1.0'], ['cli', 'version', '2.0.0', '2.1.0'], ['settings', 'bench.k', '1', '2']]]);
  assert.deepEqual(found.setups[0]!.measures.map((m) => [m.key, m.before, m.after, m.tasks]), [['solved', 1, 1, 2], ['tokensPerSolved', 100, 100, 2], ['timePerSolved', 60_000, 60_000, 2], ['usdPerSolved', 1, 1, 2]]);
  // A run from before its settings were recorded: they are not compared.
  writeFileSync(join(state, 'bench.jsonl'), lines.map((l) => JSON.stringify({ ...l, ...(l.started === before ? { userConfig: undefined } : {}) })).join('\n'));
  const [old] = diffOf({ CEDARLOOM_STATE_DIR: state }, before, after).setups;
  assert.deepEqual([old!.settingsRead, old!.changes.filter((c) => c.kind === 'settings')], [false, []]);
});
