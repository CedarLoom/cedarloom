// The cswap accounts provider (docs/providers/accounts.md): reads Claude Code's account pool via `cswap list --json` and its
// thresholds via `cswap config list --json`, picks the best worker account by weekly pace and wraps non-active worker launches via
// `cswap run <n> --require-session --`, never switching the global default login or exposing email addresses.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { program } from '../../core/git.mts';
import { counted, LOOK_AHEAD_MS } from '../../watcher/account-usage.mts';
import type { Account, AgentUsage, Window, Windows, WorkerAgent } from '../agent/contract.mts';
import { call, env, failed, iso, isObject, json, line, percent, unknown } from '../agent/usage.mts';
import type { AccountLoginCheck, AccountsProvider, PickedAccount, PickOptions, WrappedCommand } from './contract.mts';

const CHECK_MS = 5_000;
const WEEK_HOURS = 7 * 24;

// A valid cswap account slot number: a positive base-10 integer string with no leading zero or sign.
export const CSWAP_ACCOUNT = /^[1-9]\d*$/;
export function cswapAccount(value: string): string {
  if (!CSWAP_ACCOUNT.test(value)) throw new Error('usage: --account must be a positive account number');
  return value;
}

// cswap's switch lines from `cswap config list --json` (schemaVersion 1): autoswitch.threshold, and autoswitch.weeklyThreshold, null
// while unset or not printed.
export type CswapLines = { threshold: number; weeklyThreshold: number | null };
export function parseCswapConfig(text: string): CswapLines {
  const doc = json(text, 'cswap config');
  const settings = isObject(doc) && doc['schemaVersion'] === 1 && Array.isArray(doc['settings']) ? doc['settings'] : null;
  if (!settings) throw new Error('cswap config printed no settings of schemaVersion 1');
  const value = (key: string) => settings.find((s: unknown) => isObject(s) && s['key'] === key)?.['value'];
  const threshold = value('autoswitch.threshold'), weekly = value('autoswitch.weeklyThreshold') ?? null;
  if (!line(threshold) || !(weekly === null || line(weekly))) throw new Error('cswap config printed no autoswitch.threshold or weeklyThreshold from 1 to 100');
  return { threshold, weeklyThreshold: weekly };
}

// `cswap list --json` (schemaVersion 1): every account it stores. Only number, active, disabled, status, reading age, the usage
// windows and the threshold that `cswap threshold` sets for one account are read; a scoped window is the 7-day window of its model.
// An account's 5-hour line is its own threshold, else autoswitch.threshold; its weekly line is autoswitch.weeklyThreshold, else its
// 5-hour line, as cswap switches. An unreadable threshold throws an error marked lines, as unreadable lines hold the starts.
export function parseCswap(text: string, cswapLines: CswapLines): Account[] {
  const doc = json(text, 'cswap');
  if (!isObject(doc) || doc['schemaVersion'] !== 1) throw new Error('cswap printed another schemaVersion than 1');
  const accounts = doc['accounts'];
  if (!Array.isArray(accounts)) throw new Error('cswap printed no accounts');
  const window = (w: unknown): Window | null => {
    if (w === undefined || w === null) return null;
    if (!isObject(w) || !percent(w['pct'])) throw new Error('cswap printed a window without a percentage');
    return { pct: w['pct'], resetsAt: iso(w['resetsAt'], 'cswap') };
  };
  return accounts.map((a: unknown) => {
    if (!isObject(a) || !Number.isSafeInteger(a['number']) || typeof a['active'] !== 'boolean' || typeof a['usageStatus'] !== 'string') throw new Error('cswap printed an account without number, active or usageStatus');
    const age = a['usageAgeSeconds'];
    const usage = isObject(a['usage']) ? a['usage'] : {};
    const models: Record<string, Windows> = {};
    for (const s of Array.isArray(usage['scoped']) ? usage['scoped'] : []) {
      if (!isObject(s) || typeof s['name'] !== 'string') throw new Error('cswap printed a model window without a name');
      models[s['name'].toLowerCase()] = { five: null, seven: window(s) };
    }
    const own = a['threshold'];
    if (own !== undefined && !line(own)) throw Object.assign(new Error(`cswap printed account ${String(a['number'])} with a threshold outside 1 to 100`), { lines: true });
    const fiveHour = own ?? cswapLines.threshold;
    const account: Account = { agent: 'claude', id: String(a['number']), active: a['active'], disabled: a['disabled'] === true, status: a['usageStatus'], age: typeof age === 'number' && Number.isFinite(age) && age >= 0 ? age : Infinity, five: window(usage['fiveHour']), seven: window(usage['sevenDay']), models, lines: { fiveHour, weekly: cswapLines.weeklyThreshold ?? fiveHour } };
    if (account.status === 'ok' && (!account.five || !account.seven)) throw new Error(`cswap printed account ${account.id} as ok without its 5-hour and 7-day windows`);
    return account;
  });
}

// cswap's room now among all its accounts (`cswap list --json`): the ones with a fresh reading, on, under both of their lines (`cswap
// config list --json` and their own threshold), and per model group the ones under their weekly line.
export function cswapRoom(listText: string, configText: string): { accounts: number; room: string[] } {
  const accounts = parseCswap(listText, parseCswapConfig(configText));
  const on = counted(accounts).filter((a) => !a.disabled);
  const weekly = (a: Account) => a.lines?.weekly ?? 0;
  const room = [`${on.filter((a) => (a.five?.pct ?? 100) < (a.lines?.fiveHour ?? 0) && (a.seven?.pct ?? 100) < weekly(a)).length} of ${accounts.length} under the lines`];
  for (const group of [...new Set(on.flatMap((a) => Object.keys(a.models)))]) room.push(`${group} ${on.filter((a) => (a.models[group]?.seven?.pct ?? 100) < weekly(a)).length} of ${accounts.length} under the line`);
  return { accounts: accounts.length, room };
}

async function read(agentName: WorkerAgent): Promise<AgentUsage> {
  if (agentName !== 'claude') return unknown(agentName, 'cswap', 'cswap supports claude only');
  const file = program('cswap');
  if (!file) return unknown('claude', 'cswap', 'cswap is not on PATH');
  // cswap's lines are the owner's: while they are unreadable, Claude's starts wait rather than run on other lines.
  const held = (e: unknown): AgentUsage => ({ agent: 'claude', reader: 'cswap', state: 'unknown', why: `its lines unreadable: ${failed(e, 'cswap')}`, hold: true });
  const [config, list] = await Promise.allSettled([call(file, ['config', 'list', '--json']), call(file, ['list', '--json'])]);
  let cswapLines: CswapLines;
  try {
    if (config.status === 'rejected') throw config.reason;
    cswapLines = parseCswapConfig(config.value);
  } catch (e) { return held(e); }
  try {
    if (list.status === 'rejected') throw list.reason;
    return { agent: 'claude', reader: 'cswap', state: 'read', accounts: parseCswap(list.value, cswapLines) };
  } catch (e) { return (e as { lines?: boolean }).lines ? held(e) : unknown('claude', 'cswap', failed(e, 'cswap')); }
}

// Login status check for `cedarloom doctor`: reads only account numbers and usageStatus, never email addresses or raw output.
async function check(agentName: WorkerAgent): Promise<AccountLoginCheck> {
  if (agentName !== 'claude') return { provider: 'cswap', state: 'skipped', text: 'cswap supports claude only' };
  const file = program('cswap');
  if (!file) return { provider: 'cswap', state: 'skipped', text: 'cswap is not on the PATH' };
  let stdout: string;
  try {
    stdout = (await promisify(execFile)(file, ['list', '--json'], { encoding: 'utf8', env: env(), timeout: CHECK_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true })).stdout;
  } catch (e) {
    const err = e as { code?: unknown; killed?: boolean };
    if (err.code === 'ETIMEDOUT' || err.killed) return { provider: 'cswap', state: 'failed', text: 'cswap list --json ran past 5 s' };
    return { provider: 'cswap', state: 'failed', text: typeof err.code === 'number' ? `cswap list --json failed with exit status ${err.code}` : 'cswap list --json failed' };
  }
  let listed: unknown;
  try {
    const doc = JSON.parse(stdout);
    listed = isObject(doc) ? doc['accounts'] : undefined;
  } catch { /* reported below */ }
  if (!Array.isArray(listed)) return { provider: 'cswap', state: 'failed', text: 'cswap list --json printed no accounts' };
  const accounts = listed
    .filter((a): a is Record<string, unknown> => isObject(a) && Number.isSafeInteger(a['number']) && typeof a['usageStatus'] === 'string')
    .map((a) => ({ id: String(a['number']), status: a['usageStatus'] as string }));
  return { provider: 'cswap', state: 'read', accounts };
}

// Picks the eligible cswap account with the highest weekly pace: weekly room below its weekly line divided by hours to its reset
// (at least 1h, or 168h when already reset or unknown), divided by one plus the workers already running on that account. Prefers
// accounts strictly under their 5-hour line at now, falling back to accounts whose 5-hour window resets within LOOK_AHEAD_MS only
// when none qualifies at now (matching usageTerms).
function pick(usage: AgentUsage, options?: PickOptions): PickedAccount | null {
  if (usage.state !== 'read' || usage.agent !== 'claude' || usage.reader !== 'cswap') return null;
  const now = options?.now ?? Date.now();
  const modelKey = options?.model?.toLowerCase();
  const effectivePct = (w: Window) => (w.resetsAt !== null && w.resetsAt <= now ? 0 : w.pct);
  const scored = (fiveGate: (a: Account, fivePct: number, fiveLine: number) => boolean) => {
    const candidates: { account: Account; score: number; fiveRoom: number; slot: number }[] = [];
    for (const a of counted(usage.accounts)) {
      if (!CSWAP_ACCOUNT.test(a.id) || (!a.active && a.disabled) || !a.five || !a.seven) continue;
      const lines = a.lines ?? options?.lines;
      if (!lines) continue;
      const fivePct = effectivePct(a.five);
      if (!fiveGate(a, fivePct, lines.fiveHour)) continue;
      const sevenPct = effectivePct(a.seven);
      if (sevenPct >= lines.weekly) continue;
      const modelSeven = modelKey ? a.models[modelKey]?.seven ?? null : null;
      const modelPct = modelSeven ? effectivePct(modelSeven) : -1;
      if (modelSeven && modelPct >= lines.weekly) continue;
      const tighter = modelSeven && modelPct > sevenPct ? modelSeven : a.seven;
      const weeklyRoom = lines.weekly - effectivePct(tighter);
      const hours = tighter.resetsAt !== null && tighter.resetsAt > now ? Math.max(1, (tighter.resetsAt - now) / 3_600_000) : WEEK_HOURS;
      const busy = Math.max(0, options?.running?.[a.id] ?? 0);
      candidates.push({
        account: a,
        score: (weeklyRoom / hours) / (1 + busy),
        fiveRoom: Math.max(0, lines.fiveHour - fivePct),
        slot: Number(a.id),
      });
    }
    candidates.sort((x, y) => (y.score - x.score) || (y.fiveRoom - x.fiveRoom) || (x.slot - y.slot));
    const best = candidates[0]?.account;
    return best ? { id: best.id, active: best.active } : null;
  };
  return scored((_a, fivePct, fiveLine) => fivePct < fiveLine)
    ?? scored((a) => a.five !== null && a.five.resetsAt !== null && a.five.resetsAt <= now + LOOK_AHEAD_MS);
}

// Wraps Claude Code arguments in `cswap run <n> --require-session --` using cswap resolved from an absolute folder of PATH.
function wrap(account: string, args: string[], path?: string): WrappedCommand {
  const id = cswapAccount(account);
  const file = program('cswap', path);
  if (!file) throw new Error('cswap is in no absolute folder of PATH');
  return { file, args: ['run', id, '--require-session', '--', ...args] };
}

export const cswap = {
  name: 'cswap',
  agents: ['claude'],
  read,
  check,
  pick,
  wrap,
} satisfies AccountsProvider;
