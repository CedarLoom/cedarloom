// A line of bench.jsonl as the tests of the report, the diff and the regressions need one.
import type { Configuration, Run } from '@cedarloom/watcher/bench-lines';

export const OPUS: Configuration = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' };
export const runLine = (task: string, solved: boolean, more: Partial<Run> = {}): Run => ({ at: '2026-12-02T00:10:00.000Z', repo: 'acme/widget', suite: 'core', started: '2026-12-02T00:00:00.000Z', planned: 4, k: 1, cells: [], task, content: 'same', configuration: OPUS, plugin: { version: '1.0.0' }, agentVersion: '2.0.0', run: 1, solved, capped: false, timedOut: false, error: null, checks: [solved ? 0 : 1], account: null, tokens: { input_tokens: 100, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs: 60_000, ...more });
