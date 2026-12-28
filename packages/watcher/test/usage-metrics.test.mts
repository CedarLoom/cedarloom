import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Ended } from '../src/run-journal.mts';
import { applied, next, parse } from '../src/caps.mts';
import { limitsBlock } from '../src/starts.mts';
import { capsOf, type Metric, measure, smooth } from '@cedarloom/shared/metrics';
import type { Kind, Tokens } from '@cedarloom/shared/task-record';

const row = (model: string, over: Partial<Tokens>): Tokens => ({ agent: 'claude', model, account: null, subagent: false, reviewer: false, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...over });
// An ended event of a job of kind with the token rows given.
const ended = (kind: Kind, tokens: Ended['tokens'], over: Partial<Ended> = {}): Ended => ({ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue: 1, pr: null, job: 'j', kind, start: '2026-12-01T09:00:00.000Z', exitAt: null, outcome: null, sessionProvider: 'plain', agent: 'claude', model: null, effort: null, tokens, sessions: ['s'], calls: null, active: 0, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], ...over });
// 7500 tokens (1000 input, 400 cache writes at 1.25, 200 output at 5, 100000 cache reads at 0.05 on Opus 5.5) and 200 output tokens.
const usual = [row('claude-opus-5-5', { input_tokens: 1000, cache_creation_input_tokens: 400, output_tokens: 200, cache_read_input_tokens: 100_000 })];
// 200000 tokens and 40000 output tokens.
const big = [row('claude-fable-5-2', { output_tokens: 40_000 })];
const runs = (count: number, kind: Kind, tokens: Ended['tokens'], over?: Partial<Ended>) => Array.from({ length: count }, () => ended(kind, tokens, over));

test('metrics caps: a kind\'s caps follow its last 50 ended jobs, without the ones stopped, stalled, out of time or under the owner\'s cap', () => {
  // Cache reads weigh 0.025 on Fable 5.2 and 0.1 on a model the pricing names no other ratio for.
  assert.deepEqual(measure([row('claude-fable-5-2', { cache_read_input_tokens: 1000 }), row('gpt-5', { cache_read_input_tokens: 1000 })]), { tokens: 125, outputTokens: 0 });
  assert.equal(measure([row('claude-opus-5-6', { cache_read_input_tokens: 1000 }), row('claude-sonnet-5-6', { cache_read_input_tokens: 1000 })]).tokens, 100);
  const read = (model: string) => measure([row(model, { cache_read_input_tokens: 1000 })]).tokens;
  assert.deepEqual(['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gemini-4-neon-high', 'gemini-helium-medium', 'vendor/gpt-6.2-solar'].map(read), [50, 50, 100, 50, 50, 100]);
  const both: Metric[] = ['tokens', 'outputTokens'];
  assert.deepEqual(capsOf(runs(9, 'build', usual), 'build', both), {});
  // 4 times the median rules a steady history.
  assert.deepEqual(capsOf(runs(10, 'build', usual), 'build', both), { tokens: 30_000, outputTokens: 800 });
  const left = (['capped', 'stalled', 'timed out', 'limit'] as const).map((outcome) => ended('build', big, { outcome }));
  const history = [...runs(5, 'build', [row('m', { input_tokens: 1e9 })]), ...runs(49, 'build', usual), ended('build', big), ...left, ended('build', big, { overridden: true }), ...runs(3, 'fix', big), ended('build', 'unreadable')];
  // 1.5 times the 99th percentile rules one with an outlier: 158512.5 rounds up to 200000, 30747 to 40000.
  assert.deepEqual(capsOf(history, 'build', both), { tokens: 200_000, outputTokens: 40_000 });
});

test('metrics off: an off metric gets no cap, stops no job under the owner\'s cap, and no brief names one', () => {
  assert.deepEqual(capsOf(runs(10, 'build', usual), 'build', ['outputTokens']), { outputTokens: 800 });
  assert.deepEqual(capsOf(runs(10, 'build', usual), 'build', []), {});
  assert.deepEqual(applied({ at: '2026-12-01T10:00:00Z', tokens: 5000 }, { tokens: 30_000, outputTokens: 800 }, ['outputTokens']), { outputTokens: 800 });
  assert.doesNotMatch(limitsBlock({}, Date.parse('2026-12-01T10:00:00Z'), {}), /Usage cap/);
  const block = limitsBlock({}, Date.parse('2026-12-01T10:00:00Z'), { outputTokens: 800 });
  assert.match(block, /Usage cap: 800 output tokens/);
  assert.doesNotMatch(block, /weighed by price/);
});

test('smooth cap: a computed cap rounds up to 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten', () => {
  assert.deepEqual([1_770_000, 1_000_000, 1_000_001, 2_400, 7, 85_000].map(smooth), [2_000_000, 1_000_000, 1_500_000, 2_500, 8, 100_000]);
});

test('metrics override: cap x2 doubles each cap in force, a number sets tokens alone, unlimited lifts all', () => {
  const at = '2026-12-13T10:00:00.000Z';
  const now = { tokens: 2_000_000, outputTokens: 40_000 };
  const doubled = next('x2', now, at);
  assert.deepEqual(doubled, { at, tokens: 4_000_000, outputTokens: 80_000 });
  assert.deepEqual(parse(JSON.stringify({ 'o/r#1': doubled })), { 'o/r#1': doubled });
  assert.deepEqual(applied(next('3000000', now, at), now, ['tokens', 'outputTokens']), { tokens: 3_000_000, outputTokens: 40_000 });
  // After x2, a number keeps the owner's doubled output tokens cap.
  assert.deepEqual(next('3000000', now, at, doubled), { at, tokens: 3_000_000, outputTokens: 80_000 });
  assert.deepEqual(applied(next('unlimited', now, at), now, ['tokens', 'outputTokens']), {});
  assert.throws(() => next('x2', {}, at), /no cap to double/);
});
