import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type AgentSamples, burn, type Burn, type Candidate, nextUsageSamples, parseUsageSamples, routed, snapshotOf, type Snapshot, type Usage, usageTerms } from '../src/account-usage.mts';
import { parseAgyUsage } from '@cedarloom/hosts/agent/antigravity';
import { quick } from '../../shared/test/quick.mts';
import { parseCswap, parseCswapConfig } from '@cedarloom/providers/accounts/cswap';
import type { Account, AgentUsage, Windows } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import { parseCodexAuth, parseCodexRateLimits } from '@cedarloom/hosts/agent/codex';

const H = 3_600_000, DAY = 24 * H, NOW = Date.parse('2026-12-02T12:00:00Z');
type Fields = { active?: boolean; p5?: number; r5?: number | null; p7?: number; r7?: number; status?: string; age?: number; models?: Record<string, Windows> };
const account = (number: number, { active = false, p5 = 0, r5 = NOW + 4 * H, p7 = 0, r7 = NOW + 2 * H + 3.5 * DAY, status = 'ok', age = 60, models = {} }: Fields = {}): Account =>
  ({ agent: 'claude', id: String(number), active, disabled: false, status, age, five: { pct: p5, resetsAt: r5 }, seven: { pct: p7, resetsAt: r7 }, models });
const claude = (...accounts: Account[]): AgentUsage => ({ agent: 'claude', reader: 'cswap', state: 'read', accounts });
const read = (...accounts: Account[]): Usage => ({ state: 'on', agents: [claude(...accounts)] });
const NO_BURN: Burn = { b5: null, b7: null };
const OPUS: Candidate = { agent: 'claude', model: 'opus' };
// The user config's default lines on every agent, and cswap's as its defaults set them.
const LINES = { claude: { fiveHour: 90, weekly: 95 }, codex: { fiveHour: 90, weekly: 95 }, antigravity: { fiveHour: 90, weekly: 95 }, opencode: { fiveHour: 90, weekly: 95 }, copilot: { fiveHour: 90, weekly: 95 } };
const CSWAP = { threshold: 90, weeklyThreshold: 95 };
// [by, value] of each usage term, for a start on candidate.
const terms = (usage: Usage, rate = NO_BURN, candidate = OPUS, lines = LINES) => usageTerms(usage, rate, candidate, NOW, lines).terms.map((t) => [t.by, t.value]);

void test('account usage: room in the 5-hour pool for one worker\'s burn over the look-ahead admits one, a point less none', () => {
  // At 10 points per worker-hour, a worker needs 20 points over the 2-hour look-ahead; the account stops at 90.
  assert.deepEqual(terms(read(account(1, { active: true, p5: 70 })), { b5: 10, b7: null }), [['usage-5h', 1]]);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 71 })), { b5: 10, b7: null }), [['usage-5h', 0]]);
  // A window with no reset time yet, and one that resets within the look-ahead, count as unused.
  assert.deepEqual(terms(read(account(1, { active: true, r5: null })), { b5: 10, b7: null }), [['usage-5h', 4]]);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 85, r5: NOW + H })), { b5: 10, b7: null }), [['usage-5h', 4]]);
  // Without a measured burn, room only gates.
  assert.deepEqual(terms(read(account(1, { active: true, p5: 70 }))), []);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 90 }), account(2, { p5: 95 }))), [['usage-5h', 0]]);
});

void test('account usage: each account\'s 7-day room is its distance to the 95 line, at least 0, and the week is not paced', () => {
  // The week reset an hour ago: 81 points of room at 1 per worker-hour over the 2-hour look-ahead admit 40.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 14, r7: NOW - H + 7 * DAY })), { b5: null, b7: 1 }), [['usage-7d', 40]]);
  // At 92 the account still has 3 points: one worker at 1 per worker-hour, none at 2.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 92 })), { b5: null, b7: 1 }), [['usage-7d', 1]]);
  assert.deepEqual(terms(read(account(1, { active: true, p7: 92 })), { b5: null, b7: 2 }), [['usage-7d', 0]]);
  // Rooms 35, 0 and 75: an account past the line holds no other.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 60 }), account(2, { p7: 100 }), account(3, { p7: 20 })), { b5: null, b7: 1 }), [['usage-7d', 55]]);
  // Every account at its line: the earliest 7-day reset is named.
  const used = usageTerms(read(account(1, { active: true, p7: 95 }), account(2, { p7: 100, r7: NOW + 5 * H })), NO_BURN, OPUS, NOW, LINES).terms;
  assert.deepEqual(used.map((t) => [t.by, t.value]), [['usage-7d', 0], ['usage-5h', 0]]);
  assert.match(used[0]?.reason ?? '', /17:00Z/);
  // Account 2 is at its 5-hour line until after the look-ahead, so its 95 points of weekly room do not count: 1 point at 1 per worker-hour admits none.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 94 }), account(2, { p5: 100 })), { b5: 10, b7: 1 }), [['usage-7d', 0], ['usage-5h', 4]]);
  // Its 5-hour window resets within the look-ahead: its weekly room counts again.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 94 }), account(2, { p5: 100, r5: NOW + H })), { b5: null, b7: 1 }), [['usage-7d', 48]]);
  // An account at its 7-day line leaves the 5-hour pool: two accounts of 90 points at 45 per worker-hour leave room for 2 workers over 2 hours, not 3.
  assert.deepEqual(terms(read(account(1, { p7: 95 }), account(2, { active: true }), account(3)), { b5: 45, b7: null }), [['usage-5h', 2]]);
});

void test('account usage: a stale reading is unknown, a stale or signed-out other account is dropped, a login holds every start, and another account\'s room admits', () => {
  const stale = usageTerms(read(account(1, { active: true, age: 3600 })), NO_BURN, OPUS, NOW, LINES);
  assert.deepEqual([stale.terms, stale.numbers.length], [[], 1]);
  // Account 2 would add 90 points of 5-hour room if it counted.
  for (const other of [account(2, { age: 3600 }), account(2, { status: 'relogin_required' })]) assert.deepEqual(terms(read(account(1, { active: true, p5: 70 }), other), { b5: 10, b7: null }), [['usage-5h', 1]]);
  assert.deepEqual(terms(read(account(1, { active: true, status: 'no_credentials', age: 0 }))), [['account', 0]]);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 90 }), account(2))), []);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 99 }), account(2, { p5: 95 }))), [['usage-5h', 0]]);
  assert.deepEqual(terms(read(account(1, { active: true, p7: 95 }), account(2, { p7: 25 })), { b5: null, b7: 1 }), [['usage-7d', 35]]);
});

void test('account usage: an account that is off (cswap disable) adds no room unless it is the active one, and a row without the flag is on', () => {
  const row = (number: number, active: boolean, p5: number, disabled: boolean) => ({ number, active, ...(disabled ? { disabled: true } : {}), usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: { pct: p5, resetsAt: '2026-12-02T16:00:00Z' }, sevenDay: { pct: 0, resetsAt: '2026-12-06T02:00:00Z' } } });
  const parsed = (...rows: object[]) => parseCswap(JSON.stringify({ schemaVersion: 1, accounts: rows }), CSWAP);
  // Account 2 would add 90 points of 5-hour room if it counted: 110 points at 10 per worker-hour over 2 hours admit 5.
  assert.deepEqual(terms(read(...parsed(row(1, true, 70, false), row(2, false, 0, true))), { b5: 10, b7: null }), [['usage-5h', 1]]);
  assert.deepEqual(terms(read(...parsed(row(1, true, 70, false), row(2, false, 0, false))), { b5: 10, b7: null }), [['usage-5h', 5]]);
  assert.deepEqual(terms(read(...parsed(row(1, true, 70, true))), { b5: 10, b7: null }), [['usage-5h', 1]]);
  // The burn reading keeps it: cswap may switch away from it between two readings, and its points then still count.
  assert.deepEqual(Object.keys(snapshotOf(claude(...parsed(row(1, true, 70, false), row(2, false, 0, true))), 3, NOW)?.accounts ?? {}), ['1', '2']);
});

void test('account usage: cswap names an account by its alias, and drops an alias that holds an @, as it may be an email address', () => {
  const row = (number: number, alias?: string) => ({ number, active: false, ...(alias === undefined ? {} : { alias }), usageStatus: 'no_data' });
  const names = parseCswap(JSON.stringify({ schemaVersion: 1, accounts: [row(1, 'work'), row(2, 'me@example.com'), row(3, ''), row(4)] }), CSWAP).map((a) => a.name);
  assert.deepEqual(names, ['work', undefined, undefined, undefined]);
});

void test('account usage: a candidate whose model window is at its line on every account waits, and its window on one account with room admits it', () => {
  const window = (pct: number) => ({ opus: { five: null, seven: { pct, resetsAt: null } } });
  assert.deepEqual(terms(read(account(1, { active: true, models: window(95) }))), [['model-window', 0]]);
  assert.deepEqual(terms(read(account(1, { active: true, models: window(95) })), NO_BURN, { agent: 'claude', model: 'sonnet' }), []);
  assert.deepEqual(terms(read(account(1, { active: true, models: window(95) }), account(2, { models: window(40) }))), []);
  assert.deepEqual(terms(read(account(1, { active: true }))), []);
  // Account 1 has agent room but a full opus window; account 2 has opus room but is at its 7-day line: no account can run opus.
  assert.deepEqual(terms(read(account(1, { active: true, models: window(96) }), account(2, { p7: 97, models: window(40) }))), [['model-window', 0]]);
  // An account with room and no opus window of its own can run it.
  assert.deepEqual(terms(read(account(1, { active: true, models: window(96) }), account(2))), []);
});

void test('account usage: routed: urgency, a grade goes first to the room that resets soonest, summed over the accounts a start can reach', () => {
  // An account of agent with its 5-hour and 7-day used percent and hours to its 7-day reset; models: its model windows.
  const acct = (agent: Agent, id: string, { active = true, p5 = 0, p7 = 0, hours = 24, models = {} }: Pick<Fields, 'active' | 'p5' | 'p7' | 'models'> & { hours?: number } = {}): Account => ({ agent, id, active, disabled: false, status: 'ok', age: 0, five: { pct: p5, resetsAt: NOW + 4 * H }, seven: { pct: p7, resetsAt: NOW + hours * H }, models });
  const reading = (agent: Agent, ...accounts: Account[]): AgentUsage => ({ agent, reader: 'test', state: 'read', accounts });
  const CLAUDE: Candidate = { agent: 'claude', model: 'opus' }, CODEX: Candidate = { agent: 'codex', model: 'gpt-5.5' }, AGY: Candidate = { agent: 'antigravity', model: 'gemini-pro' };
  const order = (agents: AgentUsage[], { graded = true, critical = false, started = {} } = {}, candidates = [CLAUDE, CODEX, AGY]) => routed(candidates, { graded, critical, usage: { state: 'on', agents }, started, now: NOW }).map((c) => c.agent);
  // Claude 60 % left for 144 hours (0.42 a hour), Codex 40 % for 12 (3.33); Antigravity's model group 30 % for 48 (0.63) but its
  // 5-hour window used up, so it goes last.
  const claude = reading('claude', acct('claude', 'a', { p7: 40, hours: 144 }));
  const codex = reading('codex', acct('codex', 'c', { p7: 60, hours: 12 }));
  const agy = reading('antigravity', acct('antigravity', 'g', { models: { 'gemini-pro': { five: { pct: 100, resetsAt: NOW + H }, seven: { pct: 70, resetsAt: NOW + 48 * H } } } }));
  assert.deepEqual(order([claude, codex, agy]), ['codex', 'claude', 'antigravity']);
  // With room in its 5-hour window, Antigravity's 0.63 goes before Claude's 0.42.
  const agyFree = reading('antigravity', acct('antigravity', 'g', { models: { 'gemini-pro': { five: { pct: 10, resetsAt: NOW + H }, seven: { pct: 70, resetsAt: NOW + 48 * H } } } }));
  assert.deepEqual(order([claude, codex, agyFree]), ['codex', 'antigravity', 'claude']);
  // A second Claude account, not signed in, 50 % left for 10 hours, adds 5 a hour: Claude goes first.
  assert.deepEqual(order([reading('claude', acct('claude', 'a', { p7: 40, hours: 144 }), acct('claude', 'b', { active: false, p7: 50, hours: 10 })), codex, agy]), ['claude', 'codex', 'antigravity']);
  // The tighter window counts: Claude's 7-day window 94 % used for 24 hours (0.25) beside an Opus window 20 % used stays after Codex.
  assert.deepEqual(order([reading('claude', acct('claude', 'a', { p7: 94, models: { opus: { five: null, seven: { pct: 20, resetsAt: NOW + 24 * H } } } })), codex, agy]), ['codex', 'claude', 'antigravity']);
  // One start on Codex this poll halves its 3.33, still first; nine leave 0.33, after Claude's 0.42.
  assert.deepEqual(order([claude, codex, agy], { started: { codex: 1 } }), ['codex', 'claude', 'antigravity']);
  assert.deepEqual(order([claude, codex, agy], { started: { codex: 9 } }), ['claude', 'codex', 'antigravity']);
  // An agent without a reading keeps its place; a strict list keeps its order; critical work keeps the first first, then the others
  // by urgency.
  assert.deepEqual(order([codex, agy]), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(order([claude, codex, agy], { graded: false }), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(order([claude, codex, agy], { critical: true }, [CLAUDE, AGY, CODEX]), ['claude', 'codex', 'antigravity']);
});

void test('account usage: Codex at 95 % of its 5-hour window adds no room, and an agent without a reading starts by the other terms', () => {
  const window = (usedPercent: number, windowDurationMins: number, resetsAt: number) => ({ usedPercent, windowDurationMins, resetsAt });
  const codex = parseCodexRateLimits({ rateLimitsByLimitId: { codex: { limitId: 'codex', normalModelSlug: null, primary: window(95, 300, NOW / 1000 + 3 * 3600), secondary: window(20, 10080, NOW / 1000 + 3 * 86400) } }, accountId: 'acct-1' });
  const usage: Usage = { state: 'on', agents: [{ agent: 'codex', reader: 'codex app-server', state: 'read', accounts: [codex] }] };
  assert.deepEqual(terms(usage, NO_BURN, { agent: 'codex', model: 'gpt-5.5' }), [['usage-5h', 0]]);
  const unknown = usageTerms(usage, NO_BURN, OPUS, NOW, LINES);
  assert.deepEqual([unknown.terms, unknown.numbers.length], [[], 1]);
});

void test('account usage: with cswap a Claude account stops at cswap\'s lines and its own threshold, and an agent without them at the user config\'s', () => {
  const config = (threshold: number, weekly: number | null) => parseCswapConfig(JSON.stringify({ schemaVersion: 1, path: '/x/settings.json', settings: [{ key: 'autoswitch.threshold', value: threshold, isSet: true }, { key: 'autoswitch.weeklyThreshold', value: weekly, isSet: weekly !== null }] }));
  const row = (p5: number, p7: number, extra = {}) => ({ number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 30, ...extra, usage: { fiveHour: { pct: p5, resetsAt: '2026-12-02T18:00:00Z' }, sevenDay: { pct: p7, resetsAt: '2026-12-06T02:00:00Z' } } });
  const cswap = (lines: Parameters<typeof parseCswap>[1], ...rows: object[]) => read(...parseCswap(JSON.stringify({ schemaVersion: 1, accounts: rows }), lines));
  // A weekly line of 98 lets an account at 96 % of its week start; 95 does not.
  assert.deepEqual(terms(cswap(config(95, 98), row(0, 96))), []);
  assert.deepEqual(terms(cswap(config(95, 95), row(0, 96))), [['usage-7d', 0], ['usage-5h', 0]]);
  // A 5-hour line of 95 lets an account at 92 % start; without a weekly line the week stops at 95 too.
  assert.deepEqual(terms(cswap(config(95, null), row(92, 0))), []);
  assert.deepEqual(terms(cswap(config(95, null), row(0, 95))), [['usage-7d', 0], ['usage-5h', 0]]);
  // The account's own threshold (cswap threshold 1 85) replaces autoswitch.threshold.
  assert.deepEqual(terms(cswap(config(95, null), row(92, 0, { threshold: 85 }))), [['usage-5h', 0]]);
  assert.throws(() => config(0, null), /autoswitch.threshold/);
  // A cswap that prints no weeklyThreshold has none set.
  assert.deepEqual(parseCswapConfig(JSON.stringify({ schemaVersion: 1, settings: [{ key: 'autoswitch.threshold', value: 95 }] })), { threshold: 95, weeklyThreshold: null });
  // Codex without cswap: a user config 5-hour line of 80 holds an account at 85 %.
  const codex: Usage = { state: 'on', agents: [{ agent: 'codex', reader: 'codex-auth', state: 'read', accounts: [{ ...account(1, { active: true, p5: 85 }), agent: 'codex' }] }] };
  const gpt: Candidate = { agent: 'codex', model: 'gpt-5.5' };
  assert.deepEqual(terms(codex, NO_BURN, gpt, { ...LINES, codex: { fiveHour: 80, weekly: 95 } }), [['usage-5h', 0]]);
  assert.deepEqual(terms(codex, NO_BURN, gpt), []);
});

void test('account usage: the burn reading keeps account numbers, percentages and lines only', () => {
  const text = JSON.stringify({ schemaVersion: 1, activeAccountNumber: 2, accounts: [
    { number: 2, email: 'someone@example.com', organizationName: 'Example Org', alias: 'main', active: true, usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: { pct: 33, resetsAt: '2026-12-02T14:00:00Z' }, sevenDay: { pct: 61, resetsAt: '2026-12-06T12:00:00Z' }, scoped: [{ name: 'Model-A', pct: 19, resetsAt: '2026-12-06T12:00:00Z' }] } },
  ] });
  const snapshot = snapshotOf(claude(...parseCswap(text, CSWAP)), 3, NOW);
  assert.deepEqual(snapshot, { at: NOW, working: 3, accounts: { 2: { p5: 33, r5: Date.parse('2026-12-02T14:00:00Z'), p7: 61, r7: Date.parse('2026-12-06T12:00:00Z'), lines: { fiveHour: 90, weekly: 95 } } } });
  assert.doesNotMatch(JSON.stringify(nextUsageSamples({ reading: null, samples: [] }, snapshot)), /example|main/i);
});

void test('account usage: paired readings give the burn, leaving out resets, short or long gaps and readings without workers', () => {
  const at = (minutes: number, working: number, accounts: Snapshot['accounts']): Snapshot => ({ at: NOW + minutes * 60_000, working, accounts });
  const a = (p5: number, p7: number, r5 = NOW + 4 * H, r7 = NOW + 3 * DAY) => ({ p5, r5, p7, r7 });
  const start: AgentSamples = { reading: at(0, 2, { 1: a(10, 20), 2: a(0, 5) }), samples: [] };
  // 30 minutes with 2 workers: one worker-hour. Account 1 used 5 points of each window, account 2, active after a switch, 5 more.
  assert.deepEqual(nextUsageSamples(start, at(30, 2, { 1: a(15, 25), 2: a(5, 10) })).samples, [{ at: NOW + 30 * 60_000, workerHours: 1, points5: 10, points7: 10 }]);
  // Account 1's 5-hour window reset at minute 10, so its reset time moved on: the pair gives no sample. A reading taken before that reset and read after it names the old reset time and still pairs.
  const reset = { ...start, reading: at(0, 2, { 1: a(10, 20, NOW + 10 * 60_000) }) };
  const after = at(30, 2, { 1: a(2, 25, NOW + 10 * 60_000 + 5 * H) });
  assert.deepEqual(nextUsageSamples(reset, after), { reading: after, samples: [] });
  assert.deepEqual(nextUsageSamples(reset, at(30, 2, { 1: a(12, 25, NOW + 10 * 60_000) })).samples, [{ at: NOW + 30 * 60_000, workerHours: 1, points5: 2, points7: 5 }]);
  // Under 10 minutes the old reading stays; over 60, or without workers at one end, it is replaced with no sample.
  assert.deepEqual(nextUsageSamples(start, at(5, 2, { 1: a(12, 21) })), start);
  for (const next of [at(61, 2, { 1: a(30, 30) }), at(30, 0, { 1: a(30, 30) })]) assert.deepEqual(nextUsageSamples(start, next), { reading: next, samples: [] });
  const sample = { at: NOW, workerHours: 1, points5: 10, points7: 2 };
  assert.deepEqual(burn([sample, sample, sample, sample]), { b5: null, b7: null });
  assert.deepEqual(burn([sample, sample, sample, sample, { ...sample, points7: 0 }]), { b5: 10, b7: 1.6 });
  assert.deepEqual(burn(Array.from({ length: 5 }, () => ({ ...sample, points7: 0 }))), { b5: 10, b7: null });
  for (const text of [null, '', '{', '{"claude":{"reading":null,"samples":[{"at":1,"workerHours":-1,"points5":0,"points7":0}]}}', '{"claude":{"reading":{"at":1,"working":1,"accounts":{"x":{}}},"samples":[]}}', '{"other":{"reading":null,"samples":[]}}']) assert.equal(parseUsageSamples(text), null, String(text));
  assert.deepEqual(parseUsageSamples('{"codex":{"reading":null,"samples":[]}}'), { codex: { reading: null, samples: [] } });
});

void test('account usage: agy usage gives each listed model its group\'s windows and name, Gemini Models and Claude and GPT models apart, an unstarted 5-hour bucket reads 0 without a reset, and no matched model is refused', () => {
  const bucket = (window: string, remaining_fraction: number, reset_time: string) => ({ window, remaining_fraction, reset_time });
  const usage = JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', description: 'Models within this group: Gemini 4 Neon, Orchestrator (Neon)', buckets: [bucket('weekly', 0.75, '2026-12-08T12:00:00Z'), bucket('5h', 1, '1970-01-01T00:00:00Z')] },
    { name: 'Claude and GPT models', description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5', buckets: [bucket('weekly', 0.5, '2026-12-10T12:00:00Z'), bucket('5h', 0.25, '2026-12-07T15:00:00Z')] },
  ] } } });
  const models = 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\nclaude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\n';
  const gemini = { five: { pct: 0, resetsAt: null }, seven: { pct: 25, resetsAt: Date.parse('2026-12-08T12:00:00Z') }, group: 'Gemini Models' };
  const claude = { five: { pct: 75, resetsAt: Date.parse('2026-12-07T15:00:00Z') }, seven: { pct: 50, resetsAt: Date.parse('2026-12-10T12:00:00Z') }, group: 'Claude and GPT models' };
  assert.deepEqual(parseAgyUsage(usage, models).models, { 'gemini-4-neon-high': gemini, 'gemini-pro-orchestrator-neon': gemini, 'claude-opus-5-5-high': claude, 'claude-sonnet-5-5-high': claude });
  assert.throws(() => parseAgyUsage(usage, 'other-model\tOther\n'));
  quick(() => assert.throws(() => parseAgyUsage(usage, `other-model\t${'('.repeat(200_000)}x\n`), /matched no model/));
});

void test('account usage: codex-auth gives every account by its key with its windows and reading age, and never its email', () => {
  const text = JSON.stringify({ schema_version: 1, command: 'list', accounts: [
    { number: 1, account_key: 'user-a::account-1', email: 'someone@example.com', active: true, usage: { source: 'cache', updated_at: NOW / 1000 - 120, primary: { used_percent: 95, window_minutes: 300, resets_at: NOW / 1000 + 3600 }, secondary: { used_percent: 20, window_minutes: 10080, resets_at: NOW / 1000 + 86400 } } },
    { number: 2, account_key: 'user-b::account-2', email: 'other@example.com', active: false, usage: { source: 'none', primary: null, secondary: null } },
  ] });
  const [one, two] = parseCodexAuth(text, NOW);
  assert.deepEqual(one, { agent: 'codex', id: 'user-a::account-1', active: true, disabled: false, status: 'ok', age: 120, five: { pct: 95, resetsAt: NOW + 3600 * 1000 }, seven: { pct: 20, resetsAt: NOW + 86400 * 1000 }, models: {} });
  assert.deepEqual([two?.status, two?.age], ['no_data', Infinity]);
  assert.doesNotMatch(JSON.stringify([one, two]), /example/);
});
