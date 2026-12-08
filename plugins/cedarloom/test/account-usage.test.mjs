import assert from 'node:assert/strict';
import { test } from 'node:test';
import { burn, nextUsageSamples, parseCswap, parseUsageSamples, snapshotOf, usageOf, usageTerms } from '../skills/coordinate/account-usage.mts';

const H = 3_600_000, DAY = 24 * H, NOW = Date.parse('2026-12-02T12:00:00Z');
const account = (number, { active = false, p5 = 0, r5 = NOW + 4 * H, p7 = 0, r7 = NOW + 2 * H + 3.5 * DAY, status = 'ok', age = 60, models = {} } = {}) =>
  ({ number, active, status, age, five: { pct: p5, resetsAt: r5 }, seven: { pct: p7, resetsAt: r7 }, models });
const read = (...accounts) => ({ state: 'read', accounts });
const NO_BURN = { b5: null, b7: null };
// [by, value] of each usage term, for a start on model.
const terms = (usage, rate = NO_BURN, model = null) => usageTerms(usage, rate, model, NOW).terms.map((t) => [t.by, t.value]);

test('account usage: room in the 5-hour pool for one worker\'s burn over the look-ahead admits one, a point less none', () => {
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

test('account usage: each account\'s 7-day room is its distance to the 95 line, at least 0, and the week is not paced', () => {
  // The week reset an hour ago: 81 points of room at 1 per worker-hour over the 2-hour look-ahead admit 40.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 14, r7: NOW - H + 7 * DAY })), { b5: null, b7: 1 }), [['usage-7d', 40]]);
  // At 92 the account still has 3 points: one worker at 1 per worker-hour, none at 2.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 92 })), { b5: null, b7: 1 }), [['usage-7d', 1]]);
  assert.deepEqual(terms(read(account(1, { active: true, p7: 92 })), { b5: null, b7: 2 }), [['usage-7d', 0]]);
  // Rooms 35, 0 and 75: an account past the line holds no other.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 60 }), account(2, { p7: 100 }), account(3, { p7: 20 })), { b5: null, b7: 1 }), [['usage-7d', 55]]);
  // Every account at its line: the earliest 7-day reset is named.
  const used = usageTerms(read(account(1, { active: true, p7: 95 }), account(2, { p7: 100, r7: NOW + 5 * H })), NO_BURN, null, NOW).terms;
  assert.deepEqual(used.map((t) => [t.by, t.value]), [['usage-7d', 0], ['usage-5h', 0]]);
  assert.match(used[0].reason, /17:00Z/);
  // Account 2 is at its 5-hour line until after the look-ahead, so its 95 points of weekly room do not count: 1 point at 1 per worker-hour admits none.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 94 }), account(2, { p5: 100 })), { b5: 10, b7: 1 }), [['usage-7d', 0], ['usage-5h', 4]]);
  // Its 5-hour window resets within the look-ahead: its weekly room counts again.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 94 }), account(2, { p5: 100, r5: NOW + H })), { b5: null, b7: 1 }), [['usage-7d', 48]]);
  // An account at its 7-day line leaves the 5-hour pool: two accounts of 90 points at 45 per worker-hour leave room for 2 workers over 2 hours, not 3.
  assert.deepEqual(terms(read(account(1, { p7: 95 }), account(2, { active: true }), account(3)), { b5: 45, b7: null }), [['usage-5h', 2]]);
});

test('account usage: a stale active reading is unknown, a stale or signed-out other account is dropped, a login or a pending switch holds every start', () => {
  const stale = usageTerms(read(account(1, { active: true, age: 3600 })), NO_BURN, null, NOW);
  assert.deepEqual([stale.terms, Boolean(stale.lead)], [[], true]);
  // Account 2 would add 90 points of 5-hour room if it counted.
  for (const other of [account(2, { age: 3600 }), account(2, { status: 'relogin_required' })]) assert.deepEqual(terms(read(account(1, { active: true, p5: 70 }), other), { b5: 10, b7: null }), [['usage-5h', 1]]);
  assert.deepEqual(terms(read(account(1, { active: true, status: 'no_credentials', age: 0 }))), [['account', 0]]);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 90 }), account(2))), [['account', 0]]);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 99 }), account(2, { p5: 95 }))), [['usage-5h', 0]]);
  // Account 2's 70 points of weekly room would admit 35 workers, which would run on account 1 past its 7-day line until cswap switches.
  assert.deepEqual(terms(read(account(1, { active: true, p7: 95 }), account(2, { p7: 25 })), { b5: null, b7: 1 }), [['account', 0], ['usage-7d', 35]]);
});

test('account usage: an account that is off (cswap disable) adds no room unless it is the active one, and a row without the flag is on', () => {
  const row = (number, active, p5, disabled) => ({ number, active, ...(disabled ? { disabled: true } : {}), usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: { pct: p5, resetsAt: '2026-12-02T16:00:00Z' }, sevenDay: { pct: 0, resetsAt: '2026-12-06T02:00:00Z' } } });
  const parsed = (...rows) => ({ state: 'read', accounts: parseCswap(JSON.stringify({ schemaVersion: 1, accounts: rows })) });
  // Account 2 would add 90 points of 5-hour room if it counted: 110 points at 10 per worker-hour over 2 hours admit 5.
  assert.deepEqual(terms(parsed(row(1, true, 70, false), row(2, false, 0, true)), { b5: 10, b7: null }), [['usage-5h', 1]]);
  assert.deepEqual(terms(parsed(row(1, true, 70, false), row(2, false, 0, false)), { b5: 10, b7: null }), [['usage-5h', 5]]);
  assert.deepEqual(terms(parsed(row(1, true, 70, true)), { b5: 10, b7: null }), [['usage-5h', 1]]);
  // The burn reading keeps it: cswap may switch away from it between two readings, and its points then still count.
  assert.deepEqual(Object.keys(snapshotOf(parsed(row(1, true, 70, false), row(2, false, 0, true)), 3, NOW).accounts), ['1', '2']);
});

test('account usage: a start on a model whose own window is at the 7-day line waits while other starts pass, and Codex starts use no account', () => {
  const capped = read(account(1, { active: true, models: { [MODEL]: { pct: 95, resetsAt: null } } }));
  assert.deepEqual(terms(capped, NO_BURN, MODEL), [['model-window', 0]]);
  assert.deepEqual(terms(capped, NO_BURN, OTHER), []);
  assert.deepEqual(terms(read(account(1, { active: true })), NO_BURN, MODEL), []);
  assert.deepEqual(terms(read(account(1, { active: true, p5: 90 })), NO_BURN, 'codex'), []);
});
// The model names come from cswap's scoped windows; the gate matches any of them.
const MODEL = 'model-a', OTHER = 'model-b';

test('account usage: cswap missing, failing, timing out or printing anything but schemaVersion 1 leaves usage off or unknown', () => {
  assert.equal(usageOf('auto', () => null).state, 'off');
  assert.equal(usageOf(false, () => { throw new Error('not run'); }).state, 'off');
  assert.equal(usageOf('auto', () => { throw Object.assign(new Error('exit 1'), { status: 1 }); }).state, 'unknown');
  assert.equal(usageOf('auto', () => { throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }); }).state, 'unknown');
  for (const text of ['{"schemaVersion": 1, "accounts": [', '{"schemaVersion": 2, "accounts": []}', '{"schemaVersion": 1, "accounts": [{"number": 1, "active": true, "usageStatus": "ok"}]}']) assert.equal(usageOf('auto', () => text).state, 'unknown', text);
  for (const lead of [usageTerms(usageOf('auto', () => '{'), NO_BURN, null, NOW).lead]) assert.ok(lead);
});

test('account usage: the burn reading keeps account numbers and percentages only', () => {
  const text = JSON.stringify({ schemaVersion: 1, activeAccountNumber: 2, accounts: [
    { number: 2, email: 'someone@example.com', organizationName: 'Example Org', alias: 'main', active: true, usageStatus: 'ok', usageAgeSeconds: 30, usage: { fiveHour: { pct: 33, resetsAt: '2026-12-02T14:00:00Z' }, sevenDay: { pct: 61, resetsAt: '2026-12-06T12:00:00Z' }, scoped: [{ name: 'Model-A', pct: 19, resetsAt: '2026-12-06T12:00:00Z' }] } },
  ] });
  const snapshot = snapshotOf({ state: 'read', accounts: parseCswap(text) }, 3, NOW);
  assert.deepEqual(snapshot, { at: NOW, working: 3, accounts: { 2: { p5: 33, r5: Date.parse('2026-12-02T14:00:00Z'), p7: 61, r7: Date.parse('2026-12-06T12:00:00Z') } } });
  assert.doesNotMatch(JSON.stringify(nextUsageSamples({ reading: null, samples: [] }, snapshot)), /example|main/i);
});

test('account usage: paired readings give the burn, leaving out resets, short or long gaps and readings without workers', () => {
  const at = (minutes, working, accounts) => ({ at: NOW + minutes * 60_000, working, accounts });
  const a = (p5, p7, r5 = NOW + 4 * H, r7 = NOW + 3 * DAY) => ({ p5, r5, p7, r7 });
  const start = { reading: at(0, 2, { 1: a(10, 20), 2: a(0, 5) }), samples: [] };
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
  assert.deepEqual(burn(Array(5).fill({ ...sample, points7: 0 })), { b5: 10, b7: null });
  for (const text of [null, '', '{', '{"reading":null,"samples":[{"at":1,"workerHours":-1,"points5":0,"points7":0}]}', '{"reading":{"at":1,"working":1,"accounts":{"x":{}}},"samples":[]}']) assert.equal(parseUsageSamples(text), null, String(text));
});
