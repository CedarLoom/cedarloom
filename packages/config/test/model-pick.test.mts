import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '../src/config.mts';
import { parseAgyUsage } from '@cedarloom/hosts/agent/antigravity';
import type { Account, Lines, Windows } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import type { Risk } from '@cedarloom/shared/ranks';
import { type Candidate, heldBy, type Usage } from '../src/account-usage.mts';
import { bucketKeyOf, isFableFull, pickModel } from '../src/model-pick.mts';
import { labelRisk } from '../src/flow.mts';

const H = 3_600_000, NOW = Date.parse('2026-12-16T12:00:00Z');
const LINES = { claude: { fiveHour: 90, weekly: 95 }, codex: { fiveHour: 90, weekly: 95 }, antigravity: { fiveHour: 90, weekly: 95 }, opencode: { fiveHour: 90, weekly: 95 } };
const OPUS: Candidate & { effort?: string } = { agent: 'claude', model: 'opus', effort: 'high' };
const FABLE: Candidate & { effort?: string } = { agent: 'claude', model: 'fable', effort: 'high' };
const SONNET: Candidate & { effort?: string } = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const HAIKU: Candidate & { effort?: string } = { agent: 'claude', model: 'haiku', effort: 'medium' };
const NEON: Candidate & { effort?: string } = { agent: 'antigravity', model: 'gemini-4-neon-high' };
const AGY_OPUS: Candidate & { effort?: string } = { agent: 'antigravity', model: 'claude-opus-5-5-high' };
const CODEX: Candidate & { effort?: string } = { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' };

type Fields = { active?: boolean; disabled?: boolean; p5?: number | null; r5?: number; p7?: number | null; r7?: number; models?: Record<string, Windows>; lines?: Lines };
const acct = (agent: Agent, id: string, { active = true, disabled = false, p5 = 0, r5 = NOW + 4 * H, p7 = 0, r7 = NOW + 24 * H, models = {}, lines }: Fields = {}): Account => ({
  agent, id, active, disabled, status: 'ok', age: 30,
  five: p5 === null ? null : { pct: p5, resetsAt: r5 },
  seven: p7 === null ? null : { pct: p7, resetsAt: r7 },
  models,
  ...(lines ? { lines } : {}),
});

void test('model pick: a level with two models spreads starts by remaining quota per hour until reset, including critical', () => {
  // Gemini Neon: 45% left (50% used, 95 line) over 15h = 3.0/h.
  // Claude Opus: 55% left (40% used, 95 line) over 25h = 2.2/h.
  const usage: Usage = {
    state: 'on',
    agents: [
      { agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [acct('antigravity', 'signed-in', { p5: null, p7: null, models: { 'gemini-4-neon-high': { five: { pct: 10, resetsAt: NOW + 3 * H }, seven: { pct: 50, resetsAt: NOW + 15 * H } } } })] },
      { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [acct('claude', '1', { p5: 20, p7: 40, r7: NOW + 25 * H })] },
    ],
  };
  const levels = { critical: [OPUS, NEON], high: [SONNET], low: [HAIKU], medium: [HAIKU] };
  const started: Record<string, number> = {};
  const first = pickModel({ risk: 'critical', levels, usage, lines: LINES, started, now: NOW });
  assert.equal(first.picked?.candidate.model, 'gemini-4-neon-high');
  assert.ok(first.picked);
  started[first.picked.bucketKey] = 1;
  // After one start on Neon (3.0 / 2 = 1.5 < Opus 2.2), the next critical start spreads to Claude Opus.
  const second = pickModel({ risk: 'critical', levels, usage, lines: LINES, started, now: NOW });
  assert.equal(second.picked?.candidate.model, 'opus');
  assert.deepEqual(second.picked?.account, { id: '1', active: true });
});

void test('model pick: a 30-day window ranks its account by the room per hour until it resets, and a full one takes no start', () => {
  const codex = (pct: number): Account => ({ ...acct('codex', '1', { p5: null, p7: null }), others: [{ pct, resetsAt: NOW + 100 * H, minutes: 43_200 }] });
  const pick = (pct: number) => pickModel({ risk: 'medium', levels: { medium: [CODEX, OPUS] }, lines: LINES, now: NOW, usage: { state: 'on', agents: [
    { agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [codex(pct)] },
    { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [acct('claude', '1', { p7: 45, r7: NOW + 100 * H })] },
  ] } });
  // 95 - 10 over 100 h (0.85) is ahead of Claude's 95 - 45 over 100 h (0.5); 95 - 60 (0.35) is behind it.
  assert.deepEqual([10, 60].map((pct) => pick(pct).picked?.candidate.agent), ['codex', 'claude']);
  assert.equal(pick(10).picked?.pace, 0.85);
  assert.deepEqual(pick(95).skipped.map((s) => s.candidate.agent), ['codex']);
});

void test('model pick: Antigravity\'s grades list its Claude models beside Gemini, each scored against its own agy usage bucket', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model-pick-agy-'));
  try {
    mkdirSync(join(dir, 'config', 'cedarloom'), { recursive: true });
    writeFileSync(join(dir, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ agents: ['claude', 'antigravity'] }));
    const { models } = resolveConfig({ project: null, env: { HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'), PATH: '' } });
    // By default improve runs the frontier grade, light standard and judge fast.
    const onAgy = (role: 'improve' | 'light' | 'judge') => models[role].candidates.filter((c) => c.agent === 'antigravity');
    const levels = { critical: onAgy('improve'), high: onAgy('light'), low: onAgy('judge'), medium: onAgy('judge') };
    type Left = [fraction: number, reset: string];
    type Group = [weekly: Left, five: Left];
    const bucket = (window: string, ...[remaining_fraction, reset_time]: Left) => ({ window, remaining_fraction, reset_time });
    const group = (name: string, listed: string, ...[weekly, five]: Group) => ({ name, description: `Models within this group: ${listed}`, buckets: [bucket('weekly', ...weekly), bucket('5h', ...five)] });
    const modelsText = ['gemini-4-neon-high\tGemini 4 Neon (High)', 'gemini-helium-high\tGemini Helium (High)', 'gemini-helium-medium\tGemini Helium (Medium)', 'claude-opus-5-5-high\tClaude Opus 5.5 (High)', 'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)'].join('\n');
    const usage = (gemini: Group, claude: Group): Usage => {
      const groups = [group('Gemini Models', 'Gemini 4 Neon, Gemini Helium', ...gemini), group('Claude and GPT models', 'Claude Opus 5.5, Claude Sonnet 5.5', ...claude)];
      return { state: 'on', agents: [{ agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [parseAgyUsage(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups } } }), modelsText)] }] };
    };
    const picked = (risk: Risk, u: Usage) => pickModel({ risk, levels, usage: u, lines: LINES, now: NOW }).picked?.candidate.model;
    // Weekly room under the 95 line over the hours to its reset: low 40 points over 96 hours (0.42/h), high 85 over 48 (1.77/h), with
    // its 5-hour window unused (reset 1970). spent: the 5-hour window at 0% remaining.
    const low: Group = [[0.45, '2026-12-20T12:00:00Z'], [0.9, '2026-12-16T16:00:00Z']];
    const high: Group = [[0.9, '2026-12-18T12:00:00Z'], [1, '1970-01-01T00:00:00Z']];
    const spent = ([weekly]: Group): Group => [weekly, [0, '2026-12-16T13:00:00Z']];
    assert.notEqual(bucketKeyOf(usage(low, high), NEON), bucketKeyOf(usage(low, high), AGY_OPUS));
    assert.equal(picked('critical', usage(low, high)), 'claude-opus-5-5-high');
    assert.equal(picked('high', usage(low, high)), 'claude-sonnet-5-5-high');
    assert.equal(picked('critical', usage(high, low)), 'gemini-4-neon-high');
    assert.equal(picked('high', usage(high, low)), 'gemini-helium-high');
    // A spent 5-hour window skips its group, however much weekly room it has left.
    assert.equal(picked('critical', usage(spent(high), low)), 'claude-opus-5-5-high');
    assert.equal(picked('critical', usage(low, spent(high))), 'gemini-4-neon-high');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test('model pick: of several accounts, it picks the best non-active account even when the active account is full', () => {
  const lines = { fiveHour: 90, weekly: 95 };
  const accounts = [
    acct('claude', '1', { p5: 95, p7: 96, r7: NOW + 72 * H, lines }),
    acct('claude', '2', { active: false, p5: 10, p7: 25, r7: NOW + 12 * H, lines }),
    acct('claude', '3', { active: false, p5: 10, p7: 25, r7: NOW + 144 * H, lines }),
  ];
  const usage: Usage = { state: 'on', agents: [{ agent: 'claude', reader: 'pool/acc', state: 'read', accounts }] };
  const res = pickModel({ risk: 'critical', levels: { critical: [OPUS] }, usage, lines: LINES, now: NOW });
  assert.equal(res.picked?.candidate.model, 'opus');
  // Account 2 resets in 12h (70/12 = 5.83/h) vs account 3 in 144h (70/144 = 0.49/h).
  assert.deepEqual(res.picked?.account, { id: '2', active: false });
});

void test('model pick: a critical job never picks a model only a lower level lists', () => {
  const usage: Usage = {
    state: 'on',
    agents: [
      { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [acct('claude', '1', { p5: 10, p7: 10, models: { opus: { five: null, seven: { pct: 96, resetsAt: NOW + 24 * H } } } })] },
      { agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [acct('codex', 'c1', { p5: 95, p7: 96 })] },
    ],
  };
  // critical lists Opus and Codex (both limited); high lists Sonnet and medium lists Haiku (both have room).
  const levels = { critical: [OPUS, CODEX], high: [SONNET], low: [HAIKU], medium: [HAIKU] };
  const res = pickModel({ risk: 'critical', levels, usage, lines: LINES, now: NOW });
  assert.equal(res.picked, null);
  // Meanwhile a high job picks Sonnet cleanly.
  const elev = pickModel({ risk: 'high', levels, usage, lines: LINES, now: NOW });
  assert.equal(elev.picked?.candidate.model, 'sonnet');
});

void test('model pick: with every candidate limited the job waits, and a full Fable bucket follows models.fableFallback', () => {
  const fableFull: Usage = {
    state: 'on',
    agents: [
      {
        agent: 'claude',
        reader: 'pool/acc',
        state: 'read',
        accounts: [
          acct('claude', '1', { p5: 20, p7: 30, models: { fable: { five: null, seven: { pct: 96, resetsAt: NOW + 24 * H } } } }),
          acct('claude', '2', { active: false, p5: 10, p7: 20, models: { fable: { five: null, seven: { pct: 98, resetsAt: NOW + 48 * H } } } }),
        ],
      },
    ],
  };
  assert.equal(isFableFull(fableFull, LINES, {}, NOW), true);
  const levels = { critical: [FABLE], high: [SONNET], low: [HAIKU], medium: [HAIKU] };

  // Default fableFallback ("wait"): waits rather than running another model.
  const waiting = pickModel({ risk: 'critical', levels, usage: fableFull, lines: LINES, fableFallback: 'wait', now: NOW });
  assert.equal(waiting.picked, null);

  // Same-level fableFallback (Opus, not exclusive to a lower level): runs Opus on account 2 (75/24h > account 1's 65/24h).
  const fallback = pickModel({ risk: 'critical', levels, usage: fableFull, lines: LINES, fableFallback: OPUS, now: NOW });
  assert.equal(fallback.picked?.candidate.model, 'opus');
  assert.deepEqual(fallback.picked?.account, { id: '2', active: false });

  // Lower-level-only fableFallback (Sonnet, listed only in high): refused at critical.
  const lowerBlocked = pickModel({ risk: 'critical', levels, usage: fableFull, lines: LINES, fableFallback: SONNET, now: NOW });
  assert.equal(lowerBlocked.picked, null);

  // When one account still has Fable room, Fable itself is picked and fallback is not used.
  const oneAccountFree: Usage = {
    state: 'on',
    agents: [
      {
        agent: 'claude',
        reader: 'pool/acc',
        state: 'read',
        accounts: [
          acct('claude', '1', { p5: 20, p7: 30, models: { fable: { five: null, seven: { pct: 96, resetsAt: NOW + 24 * H } } } }),
          acct('claude', '2', { active: false, p5: 10, p7: 20, models: { fable: { five: null, seven: { pct: 40, resetsAt: NOW + 12 * H } } } }),
        ],
      },
    ],
  };
  const keepFable = pickModel({ risk: 'critical', levels, usage: oneAccountFree, lines: LINES, fableFallback: OPUS, now: NOW });
  assert.equal(keepFable.picked?.candidate.model, 'fable');
  assert.deepEqual(keepFable.picked?.account, { id: '2', active: false });

  // Every candidate paused in limits.json -> waits.
  const allPaused = pickModel({ risk: 'critical', levels: { critical: [OPUS, NEON] }, usage: { state: 'off', why: 'off' }, lines: LINES, paused: { claude: NOW + H, antigravity: NOW + H }, now: NOW });
  assert.equal(allPaused.picked, null);
});

void test('model pick: user config resolves per-risk build, review, verify and fableFallback, and refuses lower-level fableFallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model-pick-cfg-'));
  try {
    const cfgDir = join(dir, 'config', 'cedarloom');
    mkdirSync(cfgDir, { recursive: true });
    const env = { HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'), PATH: '' };
    writeFileSync(join(cfgDir, 'cedarloom.json'), JSON.stringify({
      models: {
        build: { low: [HAIKU], medium: [HAIKU], high: [SONNET], critical: [FABLE, NEON] },
        review: { low: [[HAIKU]], medium: [[HAIKU]], high: [[SONNET]], critical: [[OPUS], [NEON]] },
        verify: { low: [HAIKU], medium: [HAIKU], high: [SONNET], critical: [OPUS] },
        fableFallback: OPUS,
      },
    }));
    const resolved = resolveConfig({ project: null, env });
    assert.deepEqual(resolved.models.levels.build.medium.candidates.map((c) => c.model), ['haiku']);
    assert.deepEqual(resolved.models.levels.build.high.candidates.map((c) => c.model), ['sonnet']);
    assert.deepEqual(resolved.models.levels.build.critical.candidates.map((c) => c.model), ['fable', 'gemini-4-neon-high']);
    assert.equal(resolved.models.levels.build.critical.byRisk, true);
    assert.equal(resolved.models.levels.review.critical.length, 2);
    assert.deepEqual(resolved.models.levels.verify.critical.candidates.map((c) => c.model), ['opus']);
    assert.deepEqual(resolved.models.fableFallback, OPUS);

    // Lower-level-only fableFallback is refused at config load.
    writeFileSync(join(cfgDir, 'cedarloom.json'), JSON.stringify({
      models: {
        build: { low: [HAIKU], medium: [HAIKU], high: [SONNET], critical: [FABLE] },
        fableFallback: SONNET,
      },
    }));
    assert.throws(() => resolveConfig({ project: null, env }), /only in a lower risk level/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test('model pick: the highest risk label is the class, and there is none without one', () => {
  assert.equal(labelRisk(['bug', 'CL:Risk:Medium'], ['cl:risk']), 'medium');
  assert.equal(labelRisk(['cl:risk:critical', 'cl:risk:medium'], ['cl:risk']), 'critical');
  assert.equal(labelRisk(['level:high', 'cl:risk:critical'], ['level']), 'high');
  assert.equal(labelRisk(['cl:risk:none', 'cl:riskless'], ['cl:risk']), null);
});

void test('model pick: an account held at its limit takes no start, and all held counts as full', () => {
  const fable = { fable: { five: null, seven: { pct: 10, resetsAt: NOW + 24 * H } } };
  const usage: Usage = { state: 'on', agents: [
    // The held account shows the most room, as its reading is older than its limit, which ends with its 5-hour window.
    { agent: 'claude', reader: 'pool/acc', state: 'read', accounts: [acct('claude', '1', { r5: NOW + 5 * H, models: fable }), acct('claude', '2', { active: false, p7: 60, models: fable })] },
    { agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [acct('codex', '1')] },
  ] };
  const pick = (u: Usage, paused = {}) => pickModel({ risk: 'critical', levels: { critical: [FABLE] }, usage: u, lines: LINES, paused, fableFallback: CODEX, now: NOW });
  const until = NOW + 5 * H;

  const one = heldBy(usage, { 'claude@1': until }, NOW, () => true);
  assert.equal(isFableFull(one.usage, LINES, one.paused, NOW), false);
  assert.deepEqual(pick(one.usage, one.paused).picked?.account, { id: '2', active: false });

  // A start that picks its account, and one that runs on the signed-in account alone.
  for (const picks of [true, false]) {
    const all = heldBy(usage, { 'claude@1': until, 'claude@2': until }, NOW, () => picks);
    assert.equal(isFableFull(all.usage, LINES, all.paused, NOW), true);
    assert.deepEqual(pick(all.usage, all.paused).ordered.map((o) => o.candidate.model), ['gpt-6.2-sol']);
  }
  // Also without the pause.
  const all = heldBy(usage, { 'claude@1': until, 'claude@2': until }, NOW, () => true);
  assert.deepEqual(pick(all.usage).ordered.map((o) => o.candidate.model), ['gpt-6.2-sol']);

  // An unread agent is not full, and its candidate stays with an unknown pace.
  const unread: Usage = { state: 'on', agents: [{ agent: 'claude', reader: 'pool/acc', state: 'unknown', why: 'test' }] };
  assert.equal(isFableFull(unread, LINES, {}, NOW), false);
  assert.deepEqual(pick(unread).ordered.map((o) => [o.candidate.model, o.pace]), [['fable', null]]);
});
