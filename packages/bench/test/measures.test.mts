import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withLock } from '@cedarloom/shared/lock';
import { fileURLToPath } from 'node:url';
import type { Configuration, Run, Tokens } from '@cedarloom/watcher/bench-lines';
import { factsOf } from '../src/facts.mts';
import { adviceOf, marksOf, namedOf } from '../src/measures.mts';
import { runsOf, showRun, showTry, stop } from '../src/records.mts';

const A: Configuration = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }, B: Configuration = { ...A, model: 'sonnet' };
const LA = 'claude/opus/high/full';
const tokens = (input_tokens: number): Tokens => ({ input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
const spend = (usd: number | null, input = 100) => [{ agent: 'claude', model: 'm', tokens: tokens(input), usd }];
const run = (task: string, configuration: Configuration, solved: boolean, more: Partial<Run> = {}): Run => ({ at: '2026-12-02T00:10:00.000Z', repo: 'acme/widget', suite: 'core', started: '2026-12-02T00:00:00.000Z', planned: 4, k: 2, cells: [], task, configuration, plugin: { version: null }, agentVersion: null, run: 1, solved, capped: false, timedOut: false, error: null, checks: [solved ? 0 : 1], account: null, tokens: tokens(100), wallMs: 60_000, ...more });
const nobody = () => null;

test('bench measures: the advice takes the clearly better setup, else the clearly cheaper of those as good, else none', () => {
  const each = (c: Configuration, solved: (i: number) => boolean, usd: number) => Array.from({ length: 8 }, (_, i) => run(`t${i}`, c, solved(i), { spend: spend(usd) }));
  const LB = 'claude/sonnet/high/full', all = () => true, isB = (r: Run) => r.configuration.model === 'sonnet', no = () => false;
  const advice = (runs: Run[], today = no as (r: Run) => boolean) => { const { kind, setup, reason, measure, value, other } = adviceOf(runs, nobody, today); return [kind, setup, reason, measure, value, other?.value ?? null]; };
  const better = [...each(A, () => false, 1), ...each(B, all, 5)], cheaper = [...each(A, all, 4), ...each(B, all, 1)];
  assert.deepEqual([advice(better), advice(better, isB)], [['use', LB, 'quality', 'solved', 1, 0], ['keep', LB, 'quality', 'solved', 1, 0]]);
  assert.deepEqual(advice(cheaper), ['use', LB, 'cost', 'usdPerSolved', 1, 4]);
  // B is far cheaper but solves 6 of 8 where A solves all: too few tasks to call it, and too far below to take for its price.
  const doubt = [...each(A, all, 4), ...each(B, (i) => i < 6, 1)];
  assert.deepEqual([advice(doubt), advice(doubt, isB)], [['close', null, null, null, null, null], ['close', LB, null, null, null, null]]);
  // Too few tasks to call it, but a setup that solved nothing is not one to keep.
  const few = [...each(A, all, 4), ...each(B, no, 1)].filter((r) => Number(r.task.slice(1)) < 5);
  assert.deepEqual(advice(few, isB), ['close', null, null, null, null, null]);
  // A setup used today for some of its tasks alone is not the one in use.
  assert.deepEqual(advice(cheaper, (r) => isB(r) && r.task === 't0')[0], 'use');
  assert.deepEqual([advice(each(A, all, 1))[0], advice([...each(A, no, 1), ...each(B, no, 1)])[0]], ['alone', 'unsolved']);
});

test('bench measures: a setup that failed in more than one try of ten is named and advised nowhere, and the cheapest and fastest are as good as the best', () => {
  const C: Configuration = { ...A, model: 'haiku' }, LB = 'claude/sonnet/high/full', LC = 'claude/haiku/high/full';
  const each = (c: Configuration, solved: number, usd: number, minutes: number, more: (i: number) => Partial<Run> = () => ({})) => Array.from({ length: 20 }, (_, i) => run(`t${i}`, c, i < solved, { spend: spend(usd), wallMs: minutes * 60_000, ...more(i) }));
  // B solves one task less than A, within the margin; C is the cheapest and fastest but solves half.
  assert.deepEqual(namedOf([...each(A, 20, 5, 3), ...each(B, 19, 1, 2), ...each(C, 10, 0.1, 1)], nobody).map((n) => [n.as, n.setup, n.clear]), [['best', LA, false], ['cheapest', LB, true], ['fastest', LB, true]]);
  // Two of 20 tries stopped at the cap are one in ten, three are more.
  const capped = (n: number) => [...each(A, 10, 5, 3), ...each(C, 20, 1, 1, (i) => (i < n ? { solved: false, capped: true, checks: [] } : {}))];
  assert.deepEqual([2, 3].map((n) => namedOf(capped(n), nobody)[0]!.setup), [LC, LA]);
  assert.deepEqual([adviceOf(capped(2), nobody, () => false).setup, adviceOf(capped(3), nobody, () => false).kind], [LC, 'close']);
});

test('bench measures: the marks name the setups no other beats, those clearly worse and beaten, and the effort past which more did not pay off', () => {
  const at = (effort: string, solved: number, usd: number) => Array.from({ length: 20 }, (_, i) => run(`t${i}`, { ...A, effort }, i < solved, { spend: spend(usd) }));
  const [medium, high, max] = ['medium', 'high', 'max'].map((effort) => `claude/opus/${effort}/full`) as [string, string, string];
  // Max solves no more than high for more money; medium is cheap and clearly worse, yet none is as cheap, so none beats it.
  assert.deepEqual(marksOf([...at('max', 20, 9), ...at('high', 20, 3), ...at('medium', 8, 0.1)], nobody), { unbeaten: [high, medium], worse: [], efforts: [{ agent: 'claude', model: 'opus', upTo: 'high', setup: high }] });
  assert.deepEqual(marksOf([...at('max', 20, 9), ...at('high', 20, 3), ...at('medium', 8, 4)], nobody).worse, [medium]);
  assert.deepEqual(marksOf([...at('max', 20, 9), ...at('high', 20, 3)], nobody).unbeaten, [high]);
  assert.deepEqual(marksOf(at('max', 0, 9), nobody), { unbeaten: [], worse: [], efforts: [] });
});

test('bench runs and show: a run\'s state and totals, a try\'s measures with null for what was not read, and its kept files with no secret', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-records-')), env = { XDG_STATE_HOME: state };
  const trial = '20261202001000000-aaaaaaaa', folder = join(state, 'cedarloom', 'bench-trials', 'core', trial);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'diff.patch'), '+token ghp_abcdefghijklmnopqrstuvwxyz0123456789\n');
  writeFileSync(join(folder, 'checks.txt'), '$ true\nexit 0\n');
  writeFileSync(join(folder, 'transcript.txt'), 'done\n');
  const later = { started: '2026-12-03T00:00:00.000Z', at: '2026-12-03T00:05:00.000Z', planned: 1 };
  writeFileSync(join(state, 'cedarloom', 'bench.jsonl'), [run('t1', A, true, { trial, checks: [0, 1], before: [false, true], spend: spend(0.25, 400) }), run('t2', A, false, { trial: 'gone' }), run('t1', B, true, later)].map((r) => JSON.stringify(r)).join('\n'));
  assert.deepEqual(runsOf(env).runs.map((r) => [r.run, r.state, r.tries, r.planned, r.solved, r.ms, r.tokens, r.usd]), [['20261203000000000', 'done', 1, 1, 1, 300_000, 100, null], ['20261202000000000', 'stopped', 2, 4, 1, 600_000, 500, null]]);
  assert.deepEqual(showRun(env, '20261202000000000', nobody, () => undefined).tries.map((t) => [t.try, t.usd, t.olderBroken, t.questions, t.repeats, t.waitingMs, t.files, t.findings]), [[1, 0.25, 1, null, null, null, null, null], [2, null, null, null, null, null, null, null]]);
  const one = showTry(env, '20261202000000000', 1, nobody).try;
  assert.deepEqual([one.kept, one.output, one.changes, one.log], ['kept', '$ true\nexit 0\n', '+token [redacted]\n', 'done\n']);
  const gone = showTry(env, '20261202000000000', 2, nobody).try;
  assert.deepEqual([gone.kept, gone.folder, gone.log], ['deleted', null, null]);
});

test('bench stop: a run that ended unseen is not stopped while another one holds the lock', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-stop-')), folder = join(state, 'cedarloom');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'bench-run.json'), JSON.stringify({ suite: 'core', started: '2026-12-02T00:00:00.000Z', pid: 1 }));
  withLock(join(folder, 'bench-run.lock'), () => assert.throws(() => stop({ XDG_STATE_HOME: state }, '20261202000000000'), /no bench run is running/));
});

test('bench show: the owner\'s score of a try, as score --try keeps it, counts instead of the judge\'s', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-owner-')), env = { ...process.env, XDG_STATE_HOME: state };
  const judge = { score: 0.4, reason: 'Too much.', by: 'codex/gpt' };
  mkdirSync(join(state, 'cedarloom'));
  writeFileSync(join(state, 'cedarloom', 'bench.jsonl'), [run('t1', A, true, { trial: 'mine', judge }), run('t2', A, true, { trial: 'other', judge })].map((r) => JSON.stringify(r)).join('\n'));
  const script = (path: string, ...args: string[]) => execFileSync(process.execPath, [fileURLToPath(new URL(path, import.meta.url)), ...args], { env, encoding: 'utf8' });
  script('../../monitor/src/owner-scores.mts', 'score', '--try', 'mine', '--mine', 'good');
  const { tries } = JSON.parse(script('../src/bench.mts', 'show', '20261202000000000', '--json'));
  assert.deepEqual(tries.map((t: { score: unknown }) => t.score), [{ value: 1, by: 'owner', reason: null }, { value: 0.4, by: 'judge', reason: 'Too much.' }]);
});

test('bench facts: a run\'s cost, waiting time and repeated calls come from its sessions below its folder alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-facts-')), dir = join(root, 'run');
  mkdirSync(join(dir, 'repo'), { recursive: true });
  const began = Date.now() - 60_000, at = (s: number) => new Date(began + s * 1000).toISOString();
  const session = (id: string, cwd: string) => {
    const call = (n: number, name: string, input: object, from: number, to: number) => [
      { type: 'assistant', sessionId: id, cwd, timestamp: at(from), requestId: `r${n}`, message: { id: `${id}-${n}`, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'tool_use', id: `${id}-t${n}`, name, input }], usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
      { type: 'user', sessionId: id, cwd, timestamp: at(to), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${id}-t${n}`, content: 'ok' }] } },
    ];
    const project = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, `${id}.jsonl`), [...call(1, 'mcp__search__query', { q: 'x' }, 0, 4), ...call(2, 'mcp__search__query', { q: 'x' }, 2, 8)].map((l) => JSON.stringify(l) + '\n').join(''));
  };
  session('aaaaaaaa-0000-4000-8000-000000000001', join(realpathSync(dir), 'repo'));
  session('aaaaaaaa-0000-4000-8000-000000000002', join(realpathSync(root), 'elsewhere'));
  const ccusage = join(root, 'ccusage.js');
  writeFileSync(ccusage, `console.log(JSON.stringify({ sessions: ['1', '2'].map((n) => ({ sessionId: 'aaaaaaaa-0000-4000-8000-00000000000' + n, totalTokens: 300, modelBreakdowns: [{ modelName: 'claude-opus-5-6', cost: Number(n) * 0.5, inputTokens: 200, outputTokens: 100, cacheCreationTokens: 0, cacheReadTokens: 0 }] })) }));`);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'claude'), XDG_STATE_HOME: join(root, 'state') };
  const facts = await factsOf(dir, at(-10), 60_000, env, ccusage, assert.fail);
  const used = { input_tokens: 200, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  assert.deepEqual(facts, { shares: { plugin: [], skill: [], subagent: [], mcp: [{ name: 'search', tokens: used, ms: 10_000, usd: 0.5 }] }, spend: [{ agent: 'claude', model: 'claude-opus-5-6', tokens: used, usd: 0.5 }], waitMs: 8000, repeats: 1 });
  assert.equal((await factsOf(dir, at(-10), 60_000, env, '', assert.fail)).spend![0]!.usd, null);
});
