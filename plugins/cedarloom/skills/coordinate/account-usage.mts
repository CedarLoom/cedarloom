// What the accounts' usage allows (host-capacity.mts): reads `cswap list --json` and `cswap config list --json`, keeps paired readings in usage-samples.json to measure how many points one worker burns per hour, and gives the usage terms of the host limit.

// A worker started now must be able to finish within this look-ahead; a reading older than STALE_S does not count.
export const LOOK_AHEAD_MS = 2 * 3_600_000;
const STALE_S = 15 * 60;
const BURN_KEPT = 200, BURN_MIN = 5, PAIR_MIN_MS = 10 * 60_000, PAIR_MAX_MS = 60 * 60_000;
const WEEK_MS = 7 * 24 * 3_600_000;
// cswap's default `autoswitch.threshold`; `autoswitch.weeklyThreshold` has none and follows the 5-hour line.
const DEFAULT_LINE = 90;
const LOGIN = ['relogin_required', 'no_credentials'];

export type Window = { pct: number; resetsAt: number | null };
// models: the account's per-model windows by lower-case model name.
// disabled: held out of rotation with `cswap disable` (off); a row without the flag is on.
// line5, line7: where cswap switches away from the account on its 5-hour and its weekly window.
export type Account = { number: number; active: boolean; disabled: boolean; status: string; age: number; five: Window | null; seven: Window | null; models: Record<string, Window>; line5: number; line7: number };
// cswap's global lines (`autoswitch.threshold`, `autoswitch.weeklyThreshold`); null where unset.
export type SwitchConfig = { threshold: number | null; weeklyThreshold: number | null };
// What cswap printed: `cswap list --json`, and `cswap config list --json` or null when that failed.
export type CswapText = { list: string; config: string | null };
export type Usage = { state: 'off'; why: string } | { state: 'unknown'; why: string } | { state: 'read'; accounts: Account[] };
export type Snapshot = { at: number; working: number; accounts: Record<string, { p5: number; r5: number | null; p7: number; r7: number | null }> };
export type BurnSample = { at: number; workerHours: number; points5: number; points7: number };
export type UsageSamples = { reading: Snapshot | null; samples: BurnSample[] };
export type Burn = { b5: number | null; b7: number | null };
export type UsageTerm = { value: number; by: 'usage-5h' | 'usage-7d' | 'model-window' | 'account'; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const percent = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
const clock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;

// cswap's global switch lines from `cswap config list --json` (schemaVersion 1); a setting that is missing or not a percentage is null. A broken document throws.
function parseCswapConfig(text: string): SwitchConfig {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('cswap config printed no JSON'); }
  if (!isObject(doc) || doc['schemaVersion'] !== 1 || !Array.isArray(doc['settings'])) throw new Error('cswap config printed no settings of schemaVersion 1');
  const settings: unknown[] = doc['settings'];
  const line = (key: string) => {
    const entry = settings.find((s) => isObject(s) && s['key'] === key);
    const value = isObject(entry) ? entry['value'] : null;
    return percent(value) ? value : null;
  };
  return { threshold: line('autoswitch.threshold'), weeklyThreshold: line('autoswitch.weeklyThreshold') };
}

// The accounts of `cswap list --json` (schemaVersion 1). Only number, active, disabled, status, reading age, the usage windows and the account's own `threshold` are read, so no address reaches a file or the report. Anything else throws. Each account's lines resolve as cswap's engine does: its own threshold, else config's, else 90 for 5 hours; config's weekly line, else that 5-hour line, for the week.
export function parseCswap(text: string, config: SwitchConfig | null = null): Account[] {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('cswap printed no JSON'); }
  if (!isObject(doc) || doc['schemaVersion'] !== 1) throw new Error('cswap printed another schemaVersion than 1');
  const accounts = doc['accounts'];
  if (!Array.isArray(accounts)) throw new Error('cswap printed no accounts');
  const window = (w: unknown): Window | null => {
    if (w === undefined || w === null) return null;
    if (!isObject(w) || !percent(w['pct'])) throw new Error('cswap printed a window without a percentage');
    const at = w['resetsAt'] === undefined || w['resetsAt'] === null ? null : Date.parse(String(w['resetsAt']));
    if (at !== null && Number.isNaN(at)) throw new Error('cswap printed a window with an unreadable reset time');
    return { pct: w['pct'], resetsAt: at };
  };
  return accounts.map((a: unknown) => {
    if (!isObject(a) || !whole(a['number']) || typeof a['active'] !== 'boolean' || typeof a['usageStatus'] !== 'string') throw new Error('cswap printed an account without number, active or usageStatus');
    const age = a['usageAgeSeconds'];
    const usage = isObject(a['usage']) ? a['usage'] : {};
    const models: Record<string, Window> = {};
    for (const s of Array.isArray(usage['scoped']) ? usage['scoped'] : []) {
      if (!isObject(s) || typeof s['name'] !== 'string') throw new Error('cswap printed a model window without a name');
      models[s['name'].toLowerCase()] = window(s) as Window;
    }
    const line5 = (percent(a['threshold']) ? a['threshold'] : null) ?? config?.threshold ?? DEFAULT_LINE;
    const account = { number: a['number'], active: a['active'], disabled: a['disabled'] === true, status: a['usageStatus'], age: typeof age === 'number' && Number.isFinite(age) && age >= 0 ? age : Infinity, five: window(usage['fiveHour']), seven: window(usage['sevenDay']), models, line5, line7: config?.weeklyThreshold ?? line5 };
    if (account.status === 'ok' && (!account.five || !account.seven)) throw new Error(`cswap printed account ${account.number} as ok without its 5-hour and 7-day windows`);
    return account;
  });
}

// The usage reading: off when usage is turned off or cswap is not installed (run gives null), unknown when its list fails or prints what parseCswap refuses. A config it cannot read leaves cswap's global lines at 90.
export function usageOf(enabled: 'auto' | false, run: () => CswapText | null): Usage {
  if (enabled === false) return { state: 'off', why: 'usage.enabled is false' };
  let text: CswapText | null;
  try { text = run(); } catch (e) { return { state: 'unknown', why: (e as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? 'cswap ran past 5 s' : 'cswap failed' }; }
  if (text === null) return { state: 'off', why: 'cswap not installed' };
  let config: SwitchConfig | null = null;
  try { config = text.config === null ? null : parseCswapConfig(text.config); } catch { /* an unreadable config leaves the default lines */ }
  try { return { state: 'read', accounts: parseCswap(text.list, config) }; } catch (e) { return { state: 'unknown', why: (e as Error).message }; }
}

// The accounts whose reading counts: status ok, at most STALE_S old, with both windows.
const usable = (accounts: Account[]) => accounts.filter((a) => a.status === 'ok' && a.age <= STALE_S && a.five && a.seven);

// This precheck's reading for the burn, by account number; null unless the active account's reading counts.
export function snapshotOf(usage: Usage, working: number, at: number): Snapshot | null {
  if (usage.state !== 'read' || !usable(usage.accounts).some((a) => a.active)) return null;
  return { at, working, accounts: Object.fromEntries(usable(usage.accounts).map((a) => [String(a.number), { p5: a.five?.pct ?? 0, r5: a.five?.resetsAt ?? null, p7: a.seven?.pct ?? 0, r7: a.seven?.resetsAt ?? null }])) };
}

// usage-samples.json; a missing, empty or corrupt file gives null, so the burn is unknown.
export function parseUsageSamples(text: string | null): UsageSamples | null {
  let doc: unknown;
  try { doc = JSON.parse(text ?? ''); } catch { return null; }
  if (!isObject(doc) || !Array.isArray(doc['samples'])) return null;
  const reset = (v: unknown) => v === null || whole(v);
  const { reading, samples } = doc;
  const validReading = reading === null || (isObject(reading) && whole(reading['at']) && whole(reading['working']) && isObject(reading['accounts'])
    && Object.entries(reading['accounts']).every(([n, a]) => /^\d+$/.test(n) && isObject(a) && percent(a['p5']) && percent(a['p7']) && reset(a['r5']) && reset(a['r7'])));
  const validSamples = samples.every((s: unknown) => isObject(s) && whole(s['at']) && [s['workerHours'], s['points5'], s['points7']].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0));
  return validReading && validSamples ? { reading: reading as Snapshot | null, samples: samples as BurnSample[] } : null;
}

// The burn samples after this precheck's reading: a kept reading 10 to 60 minutes old with workers at both ends pairs with it into one sample, summed over the accounts, so a switch between readings changes nothing. A window whose reset time moved on reset in between: its points before the reset are unknown, so that pair gives no sample. A cswap reading may be older than the reset time it names, so the clock does not tell a reset. A younger reading stays for a later pair.
export function nextUsageSamples(kept: UsageSamples, now: Snapshot): UsageSamples {
  const old = kept.reading;
  if (old && now.at - old.at < PAIR_MIN_MS) return kept;
  if (!old || now.at - old.at > PAIR_MAX_MS || old.working < 1 || now.working < 1) return { reading: now, samples: kept.samples };
  const moved = (was: number | null, is: number | null) => was !== null && is !== null && is - was > PAIR_MAX_MS;
  const pairs = Object.entries(now.accounts).flatMap(([n, a]) => (old.accounts[n] ? [[old.accounts[n], a] as const] : []));
  if (pairs.some(([b, a]) => moved(b.r5, a.r5) || moved(b.r7, a.r7))) return { reading: now, samples: kept.samples };
  let points5 = 0, points7 = 0;
  for (const [b, a] of pairs) {
    points5 += Math.max(0, a.p5 - b.p5);
    points7 += Math.max(0, a.p7 - b.p7);
  }
  const workerHours = ((old.working + now.working) / 2) * ((now.at - old.at) / 3_600_000);
  return { reading: now, samples: [...kept.samples, { at: now.at, workerHours, points5, points7 }].slice(-BURN_KEPT) };
}

// Percentage points of each window one worker uses per hour: a ratio of sums over the kept samples, unknown below BURN_MIN samples or without points.
export function burn(samples: BurnSample[]): Burn {
  if (samples.length < BURN_MIN) return { b5: null, b7: null };
  const hours = samples.reduce((s, x) => s + x.workerHours, 0);
  const rate = (points: number) => (hours > 0 && points > 0 ? points / hours : null);
  return { b5: rate(samples.reduce((s, x) => s + x.points5, 0)), b7: rate(samples.reduce((s, x) => s + x.points7, 0)) };
}

// The usage terms of the host limit, each a total of workers, and the lead of the report when usage is unknown. model: the start's model, whose own window on the active account (cswap's scoped windows) gates it; null for the agent's default; codex for a Codex start, which no account pays for. A 5-hour room is clamped at 0 per account, since auto-switch leaves an account past its stop.
export function usageTerms(usage: Usage, rate: Burn, weeklyReservePct: number, model: string | null, now: number): { terms: UsageTerm[]; lead: string | null; numbers: string[] } {
  if (model === 'codex') return { terms: [], lead: null, numbers: ['usage: not for a Codex start'] };
  if (usage.state === 'off') return { terms: [], lead: null, numbers: [`usage: off (${usage.why})`] };
  if (usage.state === 'unknown') return { terms: [], lead: `usage unknown: ${usage.why}`, numbers: [] };
  const active = usage.accounts.find((a) => a.active);
  if (!active) return { terms: [], lead: 'usage unknown: no active account', numbers: [] };
  if (LOGIN.includes(active.status)) return { terms: [{ value: 0, by: 'account', reason: `account ${active.number} needs a login (${active.status})` }], lead: null, numbers: [] };
  if (active.status !== 'ok' || active.age > STALE_S || !active.five || !active.seven) return { terms: [], lead: `usage unknown: account ${active.number} reads ${active.status === 'ok' ? `${Math.round(active.age)} s old` : active.status}`, numbers: [] };
  const target = 100 - weeklyReservePct, until = now + LOOK_AHEAD_MS, hours = LOOK_AHEAD_MS / 3_600_000;
  // An account that is off (cswap disable) is never switched to, so its room admits no start and waits for no switch; the active one still runs starts.
  const pool = usable(usage.accounts).filter((a) => a.active || !a.disabled).map((a) => ({ a, five: a.five as Window, seven: a.seven as Window }));
  const terms: UsageTerm[] = [];
  // An account's weekly cap: the target, or its weekly line where cswap switches away from it below that.
  const cap = (a: Account) => Math.min(target, a.line7);
  // A start runs on the active account, so one at its limit, or past both the weekly target and its weekly line where cswap switches away, waits for the switch while another account below its lines has room.
  const spent = active.five.pct >= 99 || active.seven.pct >= 99 ? 'at its limit' : active.seven.pct >= Math.max(target, active.line7) ? 'at its weekly target' : null;
  if (spent && pool.some(({ a, five, seven }) => !a.active && five.pct < a.line5 && seven.pct < cap(a))) terms.push({ value: 0, by: 'account', reason: `switch pending: account ${active.number} is ${spent} while others have room` });
  // An account at or past its weekly line is no switch target, so its 5-hour room counts for nothing. A 5-hour window that resets within the look-ahead counts as unused; a week without a reset time starts now.
  const room5 = pool.filter(({ a, seven }) => seven.pct < cap(a)).reduce((s, { a, five }) => s + Math.max(0, a.line5 - (five.resetsAt !== null && five.resetsAt <= until ? 0 : five.pct)), 0);
  const elapsed = (w: Window) => Math.min(1, Math.max(0, 1 - ((w.resetsAt ?? now + WEEK_MS) - until) / WEEK_MS));
  // Each account's 7-day room is its pace line less its use, at least 0, so one account's overrun holds no other; the line never passes the account's cap, so an account at or past it adds none.
  const pace = (a: Account, w: Window) => Math.min(target * elapsed(w), cap(a)) - w.pct;
  const room7 = pool.reduce((s, { a, seven }) => s + Math.max(0, pace(a, seven)), 0);
  const resets = pool.map(({ five }) => five.resetsAt).filter((t): t is number => t !== null);
  // When room comes back: an account below its cap once its own pace line, rising target points a week, passes its use; one at or past its cap at its 7-day reset. A week without a reset time starts anew at each reading, so it names no time.
  const back = pool.flatMap(({ a, seven }) => (seven.resetsAt === null ? [] : [seven.pct < cap(a) ? now + (-pace(a, seven) / target) * WEEK_MS : seven.resetsAt]));
  // The 7-day terms come first, so an account past the weekly target, which also leaves no 5-hour room, names the week. A window whose burn is unknown only gates. A reading may be older than the reset it names, so the time is at least now.
  if (room7 <= 0) terms.push({ value: 0, by: 'usage-7d', reason: `every account at or over its 7-day pace${back.length ? `, room again about ${clock(Math.max(now, Math.min(...back)))}` : ''}` });
  else if (rate.b7 !== null) terms.push({ value: Math.floor(room7 / (rate.b7 * hours)), by: 'usage-7d', reason: `7-day room ${room7.toFixed(0)} points at ${rate.b7.toFixed(1)} per worker-hour` });
  if (room5 <= 0) terms.push({ value: 0, by: 'usage-5h', reason: `every account at its stop${resets.length ? `, earliest reset ${clock(Math.min(...resets))}` : ''}` });
  else if (rate.b5 !== null) terms.push({ value: Math.floor(room5 / (rate.b5 * hours)), by: 'usage-5h', reason: `5-hour room ${room5.toFixed(0)} points at ${rate.b5.toFixed(1)} per worker-hour` });
  const own = model === null ? undefined : active.models[model];
  if (own && own.pct >= target) terms.push({ value: 0, by: 'model-window', reason: `the ${model} window of account ${active.number} is at ${own.pct}` });
  const shown = (b: number | null) => (b === null ? 'unknown' : b.toFixed(1));
  return { terms, lead: null, numbers: [`usage: ${pool.length} accounts, 5-hour room ${room5.toFixed(0)}, 7-day room ${room7.toFixed(0)}, burn ${shown(rate.b5)}/${shown(rate.b7)} per worker-hour`] };
}
