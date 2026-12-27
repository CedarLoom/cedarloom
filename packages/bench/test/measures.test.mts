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
import { adviceOf, agreementOf, namedOf, partsOf, scoreOf, type Part } from '../src/measures.mts';
import { runsOf, showRun, showTry, stop } from '../src/records.mts';
import { reportLines } from '../src/report.mts';

const A: Configuration = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }, B: Configuration = { ...A, model: 'sonnet' };
const LA = 'claude/opus/high/full';
const tokens = (input_tokens: number): Tokens => ({ input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
const spend = (usd: number | null, input = 100) => [{ agent: 'claude', model: 'm', tokens: tokens(input), usd }];
const run = (task: string, configuration: Configuration, solved: boolean, more: Partial<Run> = {}): Run => ({ at: '2026-12-02T00:10:00.000Z', repo: 'acme/widget', suite: 'core', started: '2026-12-02T00:00:00.000Z', planned: 4, k: 2, cells: [], task, configuration, plugin: { version: null }, agentVersion: null, run: 1, solved, capped: false, timedOut: false, error: null, checks: [solved ? 0 : 1], account: null, tokens: tokens(100), wallMs: 60_000, ...more });
const nobody = () => null;
const row = (part: Part, key: string) => part.measures.find((m) => m.key === key)!;
const values = (part: Part, key: string) => row(part, key).setups.map((s) => s.value);

test('bench measures: a crashed try counts against its setup, also before it named a model; one its usage limit or the bench ended counts against none', () => {
  const models = ['claude-opus-5-6'];
  const [all] = partsOf([run('t1', A, true, { models }), run('t1', A, false, { error: 'exit 1', failure: 'crash', checks: [] }), run('t1', A, false, { error: 'limit', failure: 'halt', checks: [] }), run('t1', A, false, { error: 'no clone', failure: 'bench', checks: [] }), run('t1', A, true, { models, contaminated: true })], nobody);
  assert.deepEqual(all!.setups, [{ setup: `${LA} [claude-opus-5-6]`, tasks: 1, tries: 2, solved: 1, uncounted: 3 }]);
  assert.deepEqual(['solved', 'crashed', 'solvedEveryTry'].map((k) => values(all!, k)), [[0.5], [0.5], [0]]);
});

test('bench measures: the owner\'s score counts before the judge\'s, a failed try scores 0, and a solved one without a judge has none', () => {
  const judge = { score: 0.4, reason: 'Too much.', by: 'codex/gpt' };
  const owner = (trial: string) => (trial === 'mine' ? 1 : null);
  assert.deepEqual([run('t', A, true, { judge, trial: 'mine' }), run('t', A, true, { judge, trial: 'other' }), run('t', A, false), run('t', A, true), run('t', A, false, { error: 'limit', failure: 'halt' })].map((r) => scoreOf(r, owner)), [
    { value: 1, by: 'owner', reason: null }, { value: 0.4, by: 'judge', reason: 'Too much.' }, { value: 0, by: 'checks', reason: 'a check failed' }, null, null,
  ]);
});

test('bench measures: tokens and dollars per solved task hold the failed tries, a setup that solves nothing is no cheapest one, and one try without a price leaves no price', () => {
  const [all] = partsOf([run('t1', A, true, { spend: spend(1, 300) }), run('t2', A, false, { spend: spend(3, 600) }), run('t1', B, false, { spend: spend(0.1, 10) }), run('t2', B, false, { spend: spend(0.1, 10) })], nobody);
  assert.deepEqual([values(all!, 'tokensPerSolved'), values(all!, 'usdPerSolved')], [[900, null], [4, null]]);
  assert.deepEqual([row(all!, 'tokensPerSolved').best, row(all!, 'usdPerSolved').best], [null, null]);
  const [unpriced] = partsOf([run('t1', A, true, { spend: spend(1) }), run('t2', A, true, { spend: spend(null) }), run('t3', A, true)], nobody);
  assert.deepEqual(values(unpriced!, 'usdPerSolved'), [null]);
  assert.match(reportLines([run('t1', A, true)], nobody).join('\n'), /score +not scored\n(?:.*\n)*.*usd per solved +no price/);
});

test('bench measures: a value\'s likely range, the best, and what a clear answer would take', () => {
  // Per task the minutes of A are 1, 2, 3 and of B 2, 4, 3: the means 2 and 3, A's standard error 1 / sqrt(3), t 4.303 at 2 degrees of
  // freedom. The paired differences -1, -2, 0 have the mean -1 and the standard error 1 / sqrt(3), so the half width 2.484 is 2.484 times
  // the difference and 6.17 times the tries per task, 7 in place of 1, would tell them apart.
  const minutes = (c: Configuration, list: number[]) => list.map((n, i) => run(`t${i}`, c, true, { wallMs: n * 60_000, spend: spend(0.5) }));
  const [all] = partsOf([...minutes(A, [1, 2, 3]), ...minutes(B, [2, 4, 3])], nobody);
  const time = row(all!, 'time');
  assert.deepEqual(time.setups.map((s) => [s.value, Math.round(s.low!), Math.round(s.high!)]), [[120_000, 0, 269_060], [180_000, 30_940, 329_060]]);
  assert.deepEqual([time.best, time.verdict, time.more], [LA, 'close', { tries: 36, usd: 18, ms: 5_400_000 }]);
  // The same difference on each of 6 tasks is clear, as the sign test has it; on 5 it is not, and more tries do not tell.
  const same = (n: number) => row(partsOf([...minutes(A, Array(n).fill(1)), ...minutes(B, Array(n).fill(2))], nobody)[0]!, 'time');
  assert.deepEqual([same(6), same(5)].map((r) => [r.best, r.verdict, r.more]), [[LA, 'clear', null], [LA, 'close', null]]);
});

test('bench measures: a setup that solves nothing is the best in no row, also where it is the fastest', () => {
  const each = (c: Configuration, solved: boolean, minutes: number) => Array.from({ length: 6 }, (_, i) => run(`t${i}`, c, solved, { wallMs: minutes * 60_000, spend: spend(1), scope: { files: minutes, added: 1, removed: 0 } }));
  const C: Configuration = { ...A, model: 'haiku' };
  const [all] = partsOf([...each(A, true, 3), ...each(B, false, 1), ...each(C, true, 4)], nobody);
  assert.deepEqual(['time', 'medianTime', 'files', 'solved', 'crashed'].map((key) => [row(all!, key).best, row(all!, key).verdict]), [[LA, 'clear'], [LA, null], [LA, 'clear'], [null, 'close'], [null, 'close']]);
  const [two] = partsOf([...each(A, true, 3), ...each(B, false, 1)], nobody);
  assert.deepEqual(['time', 'solved'].map((key) => [row(two!, key).best, row(two!, key).verdict]), [[null, null], [LA, 'clear']]);
});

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

test('bench measures: a setup with a solved try that has no judge score has no score, not that of its failed tries', () => {
  const judge = { score: 0.5, reason: 'Slow.', by: 'codex/gpt' };
  const [all] = partsOf(['t1', 't2', 't3'].flatMap((t) => [run(t, A, false), run(t, A, true), run(t, B, true, { judge }), run(t, B, false)]), nobody);
  assert.deepEqual([values(all!, 'score'), row(all!, 'score').best, values(all!, 'scoreSpread')[0]], [[null, 0.25], null, null]);
});

test('bench measures: a setup is not the best where another clearly leads on the tasks both ran', () => {
  // Of the 8 tasks both ran A solves none and B 6; A alone ran 40 more and solved each.
  const shared = Array.from({ length: 8 }, (_, i) => i), alone = Array.from({ length: 40 }, (_, i) => run(`own${i}`, A, true));
  const [all] = partsOf([...shared.map((i) => run(`t${i}`, A, false)), ...shared.map((i) => run(`t${i}`, B, i < 6)), ...alone], nobody);
  const solved = row(all!, 'solved');
  assert.deepEqual([solved.setups.map((s) => s.value!.toFixed(2)), solved.best, solved.verdict, solved.more], [['0.83', '0.75'], null, 'close', null]);
});

test('bench measures: a crash that named no model counts for the model its setup ran before it', () => {
  const at = (minute: string, more: Partial<Run>) => run('t1', A, more.error === undefined, { at: `2026-12-02T00:${minute}:00.000Z`, ...more });
  const [all] = partsOf([at('01', { models: ['claude-opus-5'] }), at('02', { error: 'exit 1', failure: 'crash' }), at('03', { models: ['claude-opus-5-6'] })], nobody);
  assert.deepEqual(all!.setups.map((s) => [s.setup, s.solved, s.tries]), [[`${LA} [claude-opus-5]`, 1, 2], [`${LA} [claude-opus-5-6]`, 1, 1]]);
});

test('bench measures: the report splits by risk class, size and language', () => {
  const parts = partsOf([run('t1', A, true, { risk: 'critical', size: 'M', language: 'typescript' }), run('t2', A, false, { risk: 'medium', size: 'S' }), run('t3', B, true, { risk: 'medium', size: 'S', language: 'go' })], nobody);
  assert.deepEqual(parts.map((p) => [p.by, p.name, p.setups.map((s) => `${s.solved}/${s.tries}`).join(' ')]), [['all', 'all', '1/2 1/1'], ['risk', 'medium', '0/1 1/1'], ['risk', 'critical', '1/1'], ['size', 'S', '0/1 1/1'], ['size', 'M', '1/1'], ['language', 'go', '1/1'], ['language', 'typescript', '1/1'], ['language', 'unknown', '0/1']]);
});

test('bench measures: from 20 tries both scored, how often the judge agrees with the owner, not reliable below 80 percent', () => {
  // The judge says 0.75: a quarter below the owner's good (1), three quarters above their bad (0).
  const tries = (n: number, good: number) => { const runs = Array.from({ length: n }, (_, i) => run('t', A, true, { trial: `${i}`, judge: { score: 0.75, reason: 'Fine.', by: 'codex/gpt' } })); return agreementOf(runs, (t) => (Number(t) < good ? 1 : 0)); };
  assert.deepEqual([tries(19, 19), tries(20, 16), tries(20, 15)], [{ tries: 19, agreed: 19, share: null, reliable: null }, { tries: 20, agreed: 16, share: 0.8, reliable: true }, { tries: 20, agreed: 15, share: 0.75, reliable: false }]);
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

test('bench show: a running bench shows each planned cell from the start, and its tries as they end', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-running-')), env = { XDG_STATE_HOME: state }, folder = join(state, 'cedarloom');
  mkdirSync(folder, { recursive: true });
  const cells = ['t1', 't2'].flatMap((task) => [A, B].map((configuration) => ({ task, configuration })));
  writeFileSync(join(folder, 'bench-run.json'), JSON.stringify({ suite: 'core', started: '2026-12-02T00:00:00.000Z', pid: 1, repo: 'acme/widget', k: 2, cells }));
  const shown = () => { const { run: of, setups, tasks } = showRun(env, '20261202000000000', nobody, () => A); return [of.planned, of.tries, setups.map((s) => [s.setup, s.today]), tasks.map((t) => [t.task, ...t.cells.map((c) => [c.planned, c.tries, c.solved, c.score])])]; };
  assert.deepEqual(shown(), [8, 0, [[LA, false], ['claude/sonnet/high/full', false]], [['t1', [2, [], 0, null], [2, [], 0, null]], ['t2', [2, [], 0, null], [2, [], 0, null]]]]);
  const judge = { score: 0.75, reason: 'Fine.', by: 'codex/gpt' }, more = { cells, planned: 8, models: ['m'] };
  writeFileSync(join(folder, 'bench.jsonl'), [run('t1', A, true, { ...more, judge }), run('t1', A, false, { ...more, run: 2 }), run('t1', B, true, { ...more, contaminated: true })].map((r) => JSON.stringify(r)).join('\n'));
  assert.deepEqual(shown(), [8, 3, [[`${LA} [m]`, true], ['claude/sonnet/high/full [m]', false]], [['t1', [2, [1, 2], 1, 0.375], [2, [3], 0, null]], ['t2', [2, [], 0, null], [2, [], 0, null]]]]);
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
