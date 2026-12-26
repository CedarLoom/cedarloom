// The accounts provider `cswap/cswap`: what CedarLoom's `accounts` capability asks (`read`, `check`, `pick` and `wrap`), answered
// from cswap's JSON (`schemaVersion` 1). It never switches the active account or writes a cswap setting. An account's address
// never leaves this module: only its number, alias, state and usage do.
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { isObject, isPercent, type Json, masked, payload, type Run, slotOf } from './extension.mts';

type Window = { pct: number; resetsAt: number | null };
type Windows = { five: Window | null; seven: Window | null };
type Lines = { fiveHour: number; weekly: number };
/** One account of a reading, as CedarLoom's accounts schema holds it; `held`: CedarLoom holds the account at its limit. */
export type Account = Windows & {
  agent: 'claude';
  id: string;
  name?: string;
  active: boolean;
  disabled: boolean;
  kind?: 'api-key';
  status: string;
  age: number;
  models: Record<string, Windows>;
  lines?: Lines;
  held?: true;
};
/** `profiles`: true from a CedarLoom that takes the session profile folders; another one refuses a reading that names them. */
export type ReadInput = { agent: string; profiles?: true };
export type Reading = { agent: string; state: 'read'; accounts: Account[]; profiles?: string[] } | { agent: string; state: 'unknown'; why: string; hold?: true };
export type Check = { state: 'read'; accounts: { id: string; status: string }[] } | { state: 'skipped' | 'failed'; text: string };
export type PickInput = { usage: { agent: string; accounts: Account[] }; options: { model?: string; lines?: Lines; now?: number; running?: Record<string, number> } };
export type Picked = { account: { id: string; active: boolean } | null };
type GlobalLines = { fiveHour: number; weekly: number | null };

const CLAUDE_ONLY = 'cswap supports claude only';
const HOUR_MS = 3_600_000;
const WEEK_HOURS = 7 * 24;
// A reading older than this many seconds does not count for a pick, as CedarLoom counts it.
const STALE_S = 15 * 60;
// The age of an account cswap gives none for: it reads as stale, and past what a date holds, so CedarLoom shows no time.
const NO_AGE = Number.MAX_SAFE_INTEGER;

const isLine = (value: unknown): value is number => isPercent(value) && value >= 1;
const reason = (error: unknown): string => masked(error instanceof Error ? error.message : String(error)).slice(0, 400);

// The switch lines of `cswap config list --json`: `autoswitch.threshold`, and `autoswitch.weeklyThreshold`, null while unset.
function globalLines(text: string): GlobalLines {
  const settings = payload(text, 'config')['settings'];
  if (!Array.isArray(settings)) throw new Error('cswap config printed no settings');
  const value = (key: string): unknown => settings.find((s): s is Json => isObject(s) && s['key'] === key)?.['value'];
  const fiveHour = value('autoswitch.threshold');
  const weekly = value('autoswitch.weeklyThreshold') ?? null;
  if (!isLine(fiveHour) || !(weekly === null || isLine(weekly))) throw new Error('cswap config printed no autoswitch.threshold or weeklyThreshold from 1 to 100');
  return { fiveHour, weekly };
}

// A reset time in milliseconds; null when cswap gives none, or one at or before 1970 for a window that has not started.
function resetOf(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(at)) throw new Error('cswap list printed an unreadable reset time');
  return at > 0 ? at : null;
}

function windowOf(value: unknown): Window | null {
  if (value === undefined || value === null) return null;
  if (!isObject(value) || !isPercent(value['pct'])) throw new Error('cswap list printed a window without a percentage');
  return { pct: value['pct'], resetsAt: resetOf(value['resetsAt']) };
}

// The model names CedarLoom's accounts schema takes: it refuses a whole reading that names another.
const MODEL = /^[a-z0-9][a-z0-9._:/-]{0,127}$/;

// A scoped window is the 7-day window of its model. One whose name is not in the form of a model name is left out: no start asks for it.
function modelsOf(scoped: unknown): Record<string, Windows> {
  const windows: unknown[] = Array.isArray(scoped) ? scoped : [];
  return Object.fromEntries(
    windows.flatMap((w) => {
      if (!isObject(w) || typeof w['name'] !== 'string') throw new Error('cswap list printed a model window without a name');
      const model = w['name'].toLowerCase();
      return MODEL.test(model) ? [[model, { five: null, seven: windowOf(w) }]] : [];
    }),
  );
}

/** An account's own unreadable line, which holds the starts as unreadable global lines do. */
class LinesError extends Error {}

// As cswap switches: the 5-hour line is the account's own, else the global one; the weekly line the global one, else its 5-hour line.
function linesOf(entry: Json, global: GlobalLines): Lines {
  const own = entry['threshold'] ?? null;
  if (own !== null && !isLine(own)) throw new LinesError(`cswap list printed account ${String(entry['number'])} with a threshold outside 1 to 100`);
  const fiveHour = own ?? global.fiveHour;
  return { fiveHour, weekly: global.weekly ?? fiveHour };
}

// An alias that holds an @ is dropped, as it may be an address.
const nameOf = (alias: unknown): { name?: string } => (typeof alias === 'string' && alias !== '' && !alias.includes('@') ? { name: alias.slice(0, 200) } : {});
const ageOf = (age: unknown): number => (typeof age === 'number' && Number.isFinite(age) && age >= 0 ? age : NO_AGE);

type Entry = { id: string; status: string; json: Json };

function entriesOf(text: string): Entry[] {
  const accounts = payload(text, 'list')['accounts'];
  if (!Array.isArray(accounts)) throw new Error('cswap list printed no accounts');
  return accounts.map((json: unknown) => {
    if (!isObject(json) || !Number.isSafeInteger(json['number']) || typeof json['usageStatus'] !== 'string') throw new Error('cswap list printed an account without number or usageStatus');
    return { id: String(json['number']), status: json['usageStatus'], json };
  });
}

function accountOf({ id, status, json }: Entry, global: GlobalLines): Account {
  if (typeof json['active'] !== 'boolean') throw new Error('cswap list printed an account without active');
  const usage = isObject(json['usage']) ? json['usage'] : {};
  // An ok account without a 7-day window cannot be read, so it shows no window and counts for no start. One that lacks only
  // its 5-hour window has not started it.
  const unreadable = status === 'ok' && !windowOf(usage['sevenDay']);
  const five = unreadable ? null : (windowOf(usage['fiveHour']) ?? (status === 'ok' ? { pct: 0, resetsAt: null } : null));
  const seven = unreadable ? null : windowOf(usage['sevenDay']);
  return {
    agent: 'claude',
    id,
    ...nameOf(json['alias']),
    active: json['active'],
    disabled: json['disabled'] === true,
    ...(status === 'api_key' ? { kind: 'api-key' as const } : {}),
    status: unreadable ? 'unreadable' : status,
    age: ageOf(json['usageAgeSeconds']),
    five,
    seven,
    models: modelsOf(usage['scoped']),
    lines: linesOf(json, global),
  };
}

/**
 * The folders that hold one Claude Code config folder per session profile, those that exist; never a profile's own folder, whose
 * name holds the account's address. CedarLoom runs this program without `XDG_DATA_HOME`, so cswap's calls here and these folders
 * both follow the default data folder.
 */
export const profileFolders = (home = homedir(), platform: NodeJS.Platform = process.platform): string[] =>
  [...(platform === 'linux' ? [join(home, '.local', 'share', 'claude-swap', 'sessions')] : []), join(home, '.claude-swap-backup', 'sessions')].filter((folder) => existsSync(folder));

/**
 * Every account cswap stores, with its usage windows and switch lines. The lines are the owner's: while they are unreadable, or
 * cswap is not on PATH, the reading holds Claude's starts rather than run them on other lines or another account.
 */
export async function read(run: Run, { agent, profiles }: ReadInput, folders = profileFolders): Promise<Reading> {
  if (agent !== 'claude') return { agent, state: 'unknown', why: CLAUDE_ONLY };
  const [config, list] = await Promise.allSettled([run(['config', 'list', '--json']), run(['list', '--json'])]);
  const held = (error: unknown): Reading => ({ agent, state: 'unknown', why: `its lines unreadable: ${reason(error)}`, hold: true });
  let global: GlobalLines;
  try {
    if (config.status === 'rejected') throw config.reason;
    global = globalLines(config.value);
  } catch (error) {
    return held(error);
  }
  try {
    if (list.status === 'rejected') throw list.reason;
    const accounts = entriesOf(list.value).map((entry) => accountOf(entry, global));
    return { agent, state: 'read', accounts, ...(profiles ? { profiles: folders() } : {}) };
  } catch (error) {
    return error instanceof LinesError ? held(error) : { agent, state: 'unknown', why: reason(error) };
  }
}

/** Each account's login state, for `cedarloom doctor`. */
export async function check(run: Run, { agent }: { agent: string }): Promise<Check> {
  if (agent !== 'claude') return { state: 'skipped', text: CLAUDE_ONLY };
  try {
    return { state: 'read', accounts: entriesOf(await run(['list', '--json'])).map(({ id, status }) => ({ id, status })) };
  } catch (error) {
    return { state: 'failed', text: reason(error) };
  }
}

// A window past its reset counts as unused.
const usedAt = (now: number, w: Window): number => (w.resetsAt !== null && w.resetsAt <= now ? 0 : w.pct);
// The hours to a window's reset: at least one, and a whole week when the reset is unknown or past.
const hoursTo = (now: number, { resetsAt }: Window): number => (resetsAt !== null && resetsAt > now ? Math.max(1, (resetsAt - now) / HOUR_MS) : WEEK_HOURS);
// Whether a start may take the account: its reading is ok and fresh, CedarLoom does not hold it, and it is active or switched on.
const counts = (a: Account): boolean => a.status === 'ok' && a.age <= STALE_S && a.held !== true && (a.active || !a.disabled);

type Candidate = { id: string; active: boolean; score: number; fiveRoom: number };

// The tighter of the account's week and the model's week.
function weekOf({ seven, models }: Account, now: number, model = ''): Window | null {
  const scoped = models[model.toLowerCase()]?.seven;
  return seven && scoped && usedAt(now, scoped) > usedAt(now, seven) ? scoped : seven;
}

// An account's weekly pace for a start: the room below its weekly line over the hours to that window's reset, shared among the
// workers already on it. Null when it is at a line or does not count.
function candidateOf(account: Account, options: PickInput['options'], now: number): Candidate | null {
  const { id, active, five } = account;
  const lines = account.lines ?? options.lines;
  const week = weekOf(account, now, options.model);
  if (!counts(account) || !lines || !five || !week) return null;
  const fiveRoom = lines.fiveHour - usedAt(now, five);
  const weeklyRoom = lines.weekly - usedAt(now, week);
  if (fiveRoom <= 0 || weeklyRoom <= 0) return null;
  return { id, active, score: weeklyRoom / hoursTo(now, week) / (1 + (options.running?.[id] ?? 0)), fiveRoom };
}

/** The account with the highest weekly pace, ties by 5-hour room, then number; null when none has room, so the start waits. */
export function pick({ usage, options }: PickInput): Picked {
  const now = options.now ?? Date.now();
  const candidates = usage.agent === 'claude' ? usage.accounts.flatMap((account) => candidateOf(account, options, now) ?? []) : [];
  const [best] = candidates.toSorted((x, y) => y.score - x.score || y.fiveRoom - x.fiveRoom || Number(x.id) - Number(y.id));
  return { account: best ? { id: best.id, active: best.active } : null };
}

const isProgram = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * The command that runs Claude Code with `args` in the account's own session profile; the active account stays as it is. An
 * interactive one, which a person runs later, also runs once the account is the active one, where cswap refuses `--require-session`.
 */
export function wrap({ account, args, interactive }: { account: string; args: string[]; interactive?: true }, path = process.env['PATH'] ?? ''): { file: string; args: string[] } {
  const slot = slotOf(account);
  const file = path
    .split(delimiter)
    .filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, 'cswap'))
    .find((candidate) => isProgram(candidate));
  if (file === undefined) throw new Error('cswap is in no absolute folder of PATH');
  return { file, args: ['run', slot, ...(interactive ? [] : ['--require-session']), '--', ...args] };
}
