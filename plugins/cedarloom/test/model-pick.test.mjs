import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '../core/config.mts';
import { parseAgyUsage } from '../providers/agent/antigravity.mts';
import { parseCswap, parseCswapConfig } from '../providers/accounts/cswap.mts';
import { bucketKeyOf, isFableFull, pickModel } from '../watcher/model-pick.mts';
import { issueRisk } from '../watcher/ready.mts';

const H = 3_600_000, DAY = 24 * H, NOW = Date.parse('2026-12-16T12:00:00Z');
const LINES = { claude: { fiveHour: 90, weekly: 95 }, codex: { fiveHour: 90, weekly: 95 }, antigravity: { fiveHour: 90, weekly: 95 } };
const OPUS = { agent: 'claude', model: 'opus', effort: 'high' };
const FABLE = { agent: 'claude', model: 'fable', effort: 'high' };
const SONNET = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const HAIKU = { agent: 'claude', model: 'haiku', effort: 'medium' };
const NEON = { agent: 'antigravity', model: 'gemini-4-neon-high' };
const AGY_OPUS = { agent: 'antigravity', model: 'claude-opus-5-5-high' };
const CODEX = { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' };

const acct = (agent, id, { active = true, disabled = false, p5 = 0, r5 = NOW + 4 * H, p7 = 0, r7 = NOW + 24 * H, models = {}, lines } = {}) => ({
  agent, id, active, disabled, status: 'ok', age: 30,
  five: p5 === null ? null : { pct: p5, resetsAt: r5 },
  seven: p7 === null ? null : { pct: p7, resetsAt: r7 },
  models,
  ...(lines ? { lines } : {}),
});

test('model pick: a level with two models spreads starts by remaining quota per hour until reset, including critical', () => {
  // Gemini Neon: 45% left (50% used, 95 line) over 15h = 3.0/h.
  // Claude Opus: 55% left (40% used, 95 line) over 25h = 2.2/h.
  const usage = {
    state: 'on',
    agents: [
      { agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [acct('antigravity', 'signed-in', { p5: null, p7: null, models: { 'gemini-4-neon-high': { five: { pct: 10, resetsAt: NOW + 3 * H }, seven: { pct: 50, resetsAt: NOW + 15 * H } } } })] },
      { agent: 'claude', reader: 'cswap', state: 'read', accounts: [acct('claude', '1', { p5: 20, p7: 40, r7: NOW + 25 * H })] },
    ],
  };
  const levels = { critical: [OPUS, NEON], elevated: [SONNET], routine: [HAIKU] };
  const started = {};
  const first = pickModel({ risk: 'critical', levels, usage, lines: LINES, started, now: NOW });
  assert.equal(first.picked?.candidate.model, 'gemini-4-neon-high');
  started[first.picked.bucketKey] = 1;
  // After one start on Neon (3.0 / 2 = 1.5 < Opus 2.2), the next critical start spreads to Claude Opus.
  const second = pickModel({ risk: 'critical', levels, usage, lines: LINES, started, now: NOW });
  assert.equal(second.picked?.candidate.model, 'opus');
  assert.deepEqual(second.picked?.account, { id: '1', active: true });
});

test('model pick: Antigravity model families (Gemini vs Claude and GPT) act as separate quota buckets', () => {
  const usageJson = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Gemini Models', description: 'Models within this group: Gemini 4 Neon, Gemini 4 Hydrogen', buckets: [{ window: 'weekly', remaining_fraction: 0.45, reset_time: '2026-12-20T12:00:00Z' }, { window: '5h', remaining_fraction: 0.9, reset_time: '2026-12-16T16:00:00Z' }] },
          { name: 'Claude and GPT models', description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5', buckets: [{ window: 'weekly', remaining_fraction: 0.9, reset_time: '2026-12-18T12:00:00Z' }, { window: '5h', remaining_fraction: 1.0, reset_time: '2026-12-16T17:00:00Z' }] },
        ],
      },
    },
  });
  const modelsText = 'gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n';
  const agyAccount = parseAgyUsage(usageJson, modelsText);
  const usage = { state: 'on', agents: [{ agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [agyAccount] }] };
  assert.notEqual(bucketKeyOf(usage, NEON), bucketKeyOf(usage, AGY_OPUS));
  const levels = { critical: [NEON, AGY_OPUS] };
  const started = {};
  // Claude-and-GPT bucket has 85 points / 48h (1.77/h) vs Gemini 40 points / 96h (0.42/h): picks claude-opus-5-5-high first.
  const first = pickModel({ risk: 'critical', levels, usage, lines: LINES, started, now: NOW });
  assert.equal(first.picked?.candidate.model, 'claude-opus-5-5-high');
  // When Claude-and-GPT 5h bucket is exhausted (0% remaining), it is skipped and Gemini Neon runs.
  const exhaustedJson = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Gemini Models', description: 'Models within this group: Gemini 4 Neon', buckets: [{ window: 'weekly', remaining_fraction: 0.45, reset_time: '2026-12-20T12:00:00Z' }, { window: '5h', remaining_fraction: 0.9, reset_time: '2026-12-16T16:00:00Z' }] },
          { name: 'Claude and GPT models', description: 'Models within this group: Claude Opus 5.5', buckets: [{ window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-23T12:00:00Z' }, { window: '5h', remaining_fraction: 0, reset_time: '2026-12-16T13:00:00Z' }] },
        ],
      },
    },
  });
  const usageExhausted = { state: 'on', agents: [{ agent: 'antigravity', reader: 'agy usage', state: 'read', accounts: [parseAgyUsage(exhaustedJson, modelsText)] }] };
  const second = pickModel({ risk: 'critical', levels, usage: usageExhausted, lines: LINES, now: NOW });
  assert.equal(second.picked?.candidate.model, 'gemini-4-neon-high');
});

test('model pick: multi-account cswap picks the best non-active account even when the active account is full', () => {
  const cfg = parseCswapConfig(JSON.stringify({ schemaVersion: 1, settings: [{ key: 'autoswitch.threshold', value: 90 }, { key: 'autoswitch.weeklyThreshold', value: 95 }] }));
  const accounts = parseCswap(JSON.stringify({
    schemaVersion: 1,
    accounts: [
      { number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 95, resetsAt: '2026-12-16T17:00:00Z' }, sevenDay: { pct: 96, resetsAt: '2026-12-19T12:00:00Z' } } },
      { number: 2, active: false, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 10, resetsAt: '2026-12-16T17:00:00Z' }, sevenDay: { pct: 25, resetsAt: '2026-12-17T00:00:00Z' } } },
      { number: 3, active: false, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 10, resetsAt: '2026-12-16T17:00:00Z' }, sevenDay: { pct: 25, resetsAt: '2026-12-22T12:00:00Z' } } },
    ],
  }), cfg);
  const usage = { state: 'on', agents: [{ agent: 'claude', reader: 'cswap', state: 'read', accounts }] };
  const res = pickModel({ risk: 'critical', levels: { critical: [OPUS] }, usage, lines: LINES, now: NOW });
  assert.equal(res.picked?.candidate.model, 'opus');
  // Account 2 resets in 12h (70/12 = 5.83/h) vs account 3 in 144h (70/144 = 0.49/h).
  assert.deepEqual(res.picked?.account, { id: '2', active: false });
});

test('model pick: a critical job never picks a model only a lower level lists', () => {
  const usage = {
    state: 'on',
    agents: [
      { agent: 'claude', reader: 'cswap', state: 'read', accounts: [acct('claude', '1', { p5: 10, p7: 10, models: { opus: { five: null, seven: { pct: 96, resetsAt: NOW + 24 * H } } } })] },
      { agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [acct('codex', 'c1', { p5: 95, p7: 96 })] },
    ],
  };
  // critical lists Opus and Codex (both limited); elevated lists Sonnet and routine lists Haiku (both have room).
  const levels = { critical: [OPUS, CODEX], elevated: [SONNET], routine: [HAIKU] };
  const res = pickModel({ risk: 'critical', levels, usage, lines: LINES, now: NOW });
  assert.equal(res.picked, null);
  // Meanwhile an elevated job picks Sonnet cleanly.
  const elev = pickModel({ risk: 'elevated', levels, usage, lines: LINES, now: NOW });
  assert.equal(elev.picked?.candidate.model, 'sonnet');
});

test('model pick: with every candidate limited the job waits, and a full Fable bucket follows models.fableFallback', () => {
  const fableFull = {
    state: 'on',
    agents: [
      {
        agent: 'claude',
        reader: 'cswap',
        state: 'read',
        accounts: [
          acct('claude', '1', { p5: 20, p7: 30, models: { fable: { five: null, seven: { pct: 96, resetsAt: NOW + 24 * H } } } }),
          acct('claude', '2', { active: false, p5: 10, p7: 20, models: { fable: { five: null, seven: { pct: 98, resetsAt: NOW + 48 * H } } } }),
        ],
      },
    ],
  };
  assert.equal(isFableFull(fableFull, LINES, {}, NOW), true);
  const levels = { critical: [FABLE], elevated: [SONNET], routine: [HAIKU] };

  // Default fableFallback ("wait"): waits rather than running another model.
  const waiting = pickModel({ risk: 'critical', levels, usage: fableFull, lines: LINES, fableFallback: 'wait', now: NOW });
  assert.equal(waiting.picked, null);

  // Same-level fableFallback (Opus, not exclusive to a lower level): runs Opus on account 2 (75/24h > account 1's 65/24h).
  const fallback = pickModel({ risk: 'critical', levels, usage: fableFull, lines: LINES, fableFallback: OPUS, now: NOW });
  assert.equal(fallback.picked?.candidate.model, 'opus');
  assert.deepEqual(fallback.picked?.account, { id: '2', active: false });

  // Lower-level-only fableFallback (Sonnet, listed only in elevated): refused at critical.
  const lowerBlocked = pickModel({ risk: 'critical', levels, usage: fableFull, lines: LINES, fableFallback: SONNET, now: NOW });
  assert.equal(lowerBlocked.picked, null);

  // When one account still has Fable room, Fable itself is picked and fallback is not used.
  const oneAccountFree = {
    state: 'on',
    agents: [
      {
        agent: 'claude',
        reader: 'cswap',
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

test('model pick: user config resolves per-risk build, review, verify and fableFallback, and refuses lower-level fableFallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model-pick-cfg-'));
  try {
    const cfgDir = join(dir, 'config', 'cedarloom');
    mkdirSync(cfgDir, { recursive: true });
    const env = { HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'), PATH: '' };
    writeFileSync(join(cfgDir, 'cedarloom.json'), JSON.stringify({
      models: {
        build: { routine: [HAIKU], elevated: [SONNET], critical: [FABLE, NEON] },
        review: { routine: [[HAIKU]], elevated: [[SONNET]], critical: [[OPUS], [NEON]] },
        verify: { routine: [HAIKU], elevated: [SONNET], critical: [OPUS] },
        fableFallback: OPUS,
      },
    }));
    const resolved = resolveConfig({ project: null, env });
    assert.deepEqual(resolved.models.levels.build.routine.candidates.map((c) => c.model), ['haiku']);
    assert.deepEqual(resolved.models.levels.build.elevated.candidates.map((c) => c.model), ['sonnet']);
    assert.deepEqual(resolved.models.levels.build.critical.candidates.map((c) => c.model), ['fable', 'gemini-4-neon-high']);
    assert.equal(resolved.models.levels.build.critical.byRisk, true);
    assert.equal(resolved.models.levels.review.critical.length, 2);
    assert.deepEqual(resolved.models.levels.verify.critical.candidates.map((c) => c.model), ['opus']);
    assert.deepEqual(resolved.models.fableFallback, OPUS);

    // Lower-level-only fableFallback is refused at config load.
    writeFileSync(join(cfgDir, 'cedarloom.json'), JSON.stringify({
      models: {
        build: { routine: [HAIKU], elevated: [SONNET], critical: [FABLE] },
        fableFallback: SONNET,
      },
    }));
    assert.throws(() => resolveConfig({ project: null, env }), /only in a lower risk level/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('model pick: issueRisk extracts highest Risk class and defaults to elevated', () => {
  assert.equal(issueRisk('**Why:** Risk: routine (typo fix).'), 'routine');
  assert.equal(issueRisk('**Why:** Risk: **critical** (auth).'), 'critical');
  assert.equal(issueRisk('**Why:** Risk: routine, upgraded to Risk: elevated.'), 'elevated');
  assert.equal(issueRisk('No risk class named here.'), 'elevated');
});
