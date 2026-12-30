import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '@cedarloom/config/config';
import type { Configuration, Run } from '@cedarloom/watcher/bench-lines';
import { basisOf, changedSince, pricesOf, todayOf, useOf } from '../src/today.mts';

const OPUS: Configuration = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }, SONNET: Configuration = { ...OPUS, model: 'sonnet' };
const opus = { agent: 'claude', model: 'opus', effort: 'high' }, sonnet = { ...opus, model: 'sonnet' };
const each = (configuration: Configuration, solved: (i: number) => boolean, tokens: number, more: Partial<Run> = {}): Run[] => Array.from({ length: 8 }, (_, i) => ({ at: '2026-12-02T00:10:00.000Z', repo: 'acme/widget', suite: 'core', started: '2026-12-02T00:00:00.000Z', planned: 16, k: 1, cells: [], task: `${more.size ?? ''}t${i}`, configuration, plugin: { version: null }, agentVersion: null, run: 1, solved: solved(i), capped: false, timedOut: false, error: null, checks: [solved(i) ? 0 : 1], account: null, tokens: { input_tokens: tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs: 60_000, risk: 'high', ...more }));
const all = () => true, none = () => false;
const configOf = (user: object) => {
  const root = mkdtempSync(join(tmpdir(), 'bench-use-'));
  mkdirSync(join(root, 'cedarloom'));
  writeFileSync(join(root, 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  return resolveConfig({ project: root, skipProject: true, env: { ...process.env, XDG_CONFIG_HOME: root } });
};
const byRisk = { models: { build: { high: [opus] } } };

test('bench use: the winner of a class is its build model, and one that crashed in more than a tenth of its tries never is', () => {
  const { classes, set } = useOf('1', [...each(OPUS, all, 5000), ...each(SONNET, all, 1000)], configOf(byRisk));
  assert.deepEqual(classes, [{ risk: 'high', tasks: 8, pick: 'claude/sonnet/high/full', configuration: SONNET, undecided: null, k: null, changes: [{ key: 'build', current: [opus], value: [sonnet] }], held: [] }]);
  assert.deepEqual(set, [{ key: 'models.build.high', value: [sonnet] }]);
  const crash = { ...each(SONNET, none, 0, { error: 'exit 1', failure: 'crash', checks: [] })[0]!, run: 2 };
  const crashed = useOf('1', [...each(OPUS, all, 5000), ...each(SONNET, all, 1000), crash, crash], configOf(byRisk));
  assert.deepEqual([crashed.classes[0]!.pick, crashed.classes[0]!.undecided, crashed.set], ['claude/opus/high/full', 'alone', []]);
});

test('bench use: a size whose tries decide on another model gets it, with the run cited', () => {
  // Opus alone solves the M tasks, Sonnet the S tasks for less.
  const runs = [...each(OPUS, all, 5000, { size: 'M' }), ...each(SONNET, none, 1000, { size: 'M' }), ...each(OPUS, all, 5000, { size: 'S' }), ...each(SONNET, all, 1000, { size: 'S' })];
  const { set } = useOf('20261202000000000', runs, configOf(byRisk));
  assert.deepEqual(set, [{ key: 'models.build.high', value: [opus, { ...sonnet, size: 'S', bench: 'bench run 20261202000000000' }] }]);
  // As written, the config loads.
  const written = configOf({ models: { build: { high: set[0]!.value } } }).models.levels.build.high;
  assert.deepEqual(written.sized?.map((c) => [c.size, c.model]), [['S', 'sonnet']]);
});

test('bench use: the flow of a class changes only where the run compared flows, behind the rules for labels and before the general ones', () => {
  const REVIEWED: Configuration = { ...OPUS, flow: 'builtin/implement-review' };
  const select = [{ when: { labels: ['docs'] }, template: 'builtin/implement' }, { when: {}, template: 'builtin/implement' }];
  const config = configOf({ ...byRisk, flow: { select } });
  const { classes, set } = useOf('1', [...each(OPUS, none, 1000), ...each(REVIEWED, all, 5000)], config);
  assert.deepEqual(classes[0]!.changes, [{ key: 'flow', current: [{ flow: 'builtin/implement' }], value: [{ flow: 'builtin/implement-review' }] }]);
  assert.deepEqual(set, [{ key: 'flow.select', value: [select[0], { when: { risk: ['high'] }, template: 'builtin/implement-review' }, select[1]] }]);
  assert.deepEqual([todayOf(config)('high'), todayOf(configOf({ ...byRisk, flow: { select: set[0]!.value } }))('high')], [OPUS, REVIEWED]);
  assert.deepEqual(useOf('1', [...each({ ...SONNET, flow: 'builtin/implement-review' }, none, 1000), ...each(REVIEWED, all, 5000)], config).set, []);
});

test('bench use: what no setting here holds, or another layer sets, is held and nothing of its class is set', () => {
  const held = (user: object, winner: Configuration) => { const { classes, set } = useOf('1', [...each(OPUS, none, 5000), ...each(winner, all, 1000)], configOf(user)); return [classes[0]!.held, classes[0]!.changes, set]; };
  assert.deepEqual(held(byRisk, { ...SONNET, tokenCap: 5 }), [[{ key: 'build', reason: 'variant' }], [], []]);
  assert.deepEqual(held({ models: { build: [opus] } }, { ...SONNET, review: { agent: 'claude', model: 'haiku', effort: 'low' } }), [[{ key: 'build', reason: 'flat' }, { key: 'review', reason: 'pair' }], [], []]);
});

test('bench runs: what of the models, the flow and the rules changed since the last run', () => {
  const was = configOf(byRisk), basis = basisOf(was, null);
  assert.equal(changedSince(basis, was, null), null);
  assert.deepEqual(changedSince(basis, configOf({ models: { build: { high: [sonnet] } } }), null), { parts: ['models'], models: [] });
  assert.deepEqual(changedSince({ ...basis, known: basis.known.filter((m) => m !== 'claude/opus') }, was, null), { parts: [], models: ['claude/opus'] });
});

test('bench today: the price of a try per model, effort and size is the median of its earlier runs in the repository, none without one', () => {
  const spend = (usd: number | null) => [{ agent: 'claude', model: 'opus', tokens: { input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, usd }];
  const one = (tokens: number, usd: number | null, more: Partial<Run> = {}) => ({ ...each(OPUS, all, tokens, { spend: spend(usd), size: 'S', ...more })[0]! });
  const runs = [one(100, 1), one(300, 3), one(200, 2, { wallMs: 120_000 }), one(900, null, { size: 'M' }), one(5000, 9, { error: 'exit 1', failure: 'crash' }), one(5000, 9, { repo: 'acme/other' })];
  assert.deepEqual(pricesOf(runs, 'acme/widget'), [{ ...opus, size: 'S', tries: 3, usd: 2, ms: 60_000, tokens: 200 }, { ...opus, size: 'M', tries: 1, usd: null, ms: 60_000, tokens: 900 }]);
  assert.deepEqual(pricesOf(runs, 'acme/none'), []);
});
