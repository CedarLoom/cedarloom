// The agent provider of Claude Code (contract.mts): its models, efforts and permission modes, its worker's command line, its
// usage-limit end and its usage reader. The reader takes `cswap list --json` with the lines of `cswap config list --json`, both of
// which only read, else the signed-in account through Claude Code's get_usage control request.
import { program } from '../../hooks/git-program.mts';
import { counted } from '../../watcher/account-usage.mts';
import type { Account, AgentUsage, Window, Windows, Worker, WorkerProvider } from './contract.mts';
import { call, converse, failed, iso, isObject, json, lastJson, line, nextClock, percent, reading, text, unknown } from './usage.mts';

// Rank for "never lower": the model first, then the effort. An effort below medium is refused on every agent.
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['medium', 'high', 'xhigh', 'max'];
// Claude Code's permission modes (https://code.claude.com/docs/en/permission-modes) without plan, which does no work headless; the
// session providers accept the same list.
export const WORKER_MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];

const flags = ({ mode, model, effort }: Worker) => [...(mode === undefined ? [] : ['--permission-mode', mode]), ...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : ['--effort', effort])];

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

// The answer of Claude Code's get_usage control request: the signed-in account's plan rate limits, the windows the status line
// shows as rate_limits. A weekly_scoped limit is the 7-day window of its model.
export function parseClaudeUsage(answer: unknown): Account {
  const limits = isObject(answer) && answer['rate_limits_available'] === true ? answer['rate_limits'] : undefined;
  if (!isObject(limits)) throw new Error('claude has no plan rate limits for the signed-in account');
  const window = (w: unknown, key: string): Window | null => {
    if (w === undefined || w === null) return null;
    if (!isObject(w) || !percent(w[key])) throw new Error('claude sent a window without a percentage');
    return { pct: w[key], resetsAt: iso(w['resets_at'], 'claude') };
  };
  const models: Record<string, Windows> = {};
  for (const l of Array.isArray(limits['limits']) ? limits['limits'] : []) {
    // A limit scoped to a surface rather than a model is no model's window.
    if (!isObject(l) || l['kind'] !== 'weekly_scoped' || !isObject(l['scope']) || !isObject(l['scope']['model'])) continue;
    const model = l['scope']['model']['display_name'];
    if (typeof model !== 'string' || !model) throw new Error('claude sent a model window without a name');
    models[model.toLowerCase()] = { five: null, seven: window(l, 'percent') };
  }
  const five = window(limits['five_hour'], 'utilization'), seven = window(limits['seven_day'], 'utilization');
  return { agent: 'claude', id: 'signed-in', active: true, disabled: false, status: five && seven ? 'ok' : 'no_data', age: 0, five, seven, models };
}

// A Claude Code session that reads only the user's settings, runs no hook, MCP server or model turn and keeps no transcript answers
// the get_usage control request. It gets the whole environment, as the workers do, so it reads the sign-in they use.
const USAGE_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}'];
const claudeUsage = (file: string) => converse(file, USAGE_ARGS, process.env, 'claude', { type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } }, (message) => {
  const response = message['type'] === 'control_response' && isObject(message['response']) && message['response']['request_id'] === 'usage' ? message['response'] : undefined;
  if (!response) return undefined;
  if (response['subtype'] !== 'success') throw new Error('claude refused the usage read');
  return response['response'] ?? null;
});

async function readUsage(): Promise<AgentUsage> {
  const cswap = program('cswap');
  if (cswap) {
    // cswap's lines are the owner's: while they are unreadable, Claude's starts wait rather than run on other lines.
    const held = (e: unknown): AgentUsage => ({ agent: 'claude', reader: 'cswap', state: 'unknown', why: `its lines unreadable: ${failed(e, 'cswap')}`, hold: true });
    const [config, list] = await Promise.allSettled([call(cswap, ['config', 'list', '--json']), call(cswap, ['list', '--json'])]);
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
  const file = program('claude');
  return file ? reading('claude', 'claude get_usage', async () => [parseClaudeUsage(await claudeUsage(file))]) : unknown('claude', 'claude get_usage', 'neither cswap nor claude on PATH');
}

export const claude = {
  program: 'claude',
  worker: true,
  flags,
  args: (w, how, text, extra = []) => [...(how === 'print' ? ['-p', '--output-format', 'json'] : []), ...flags(w), ...extra, text],
  prompt: (text) => text,
  // The last result object, with is_error and "You've hit your [session|weekly|usage|<model>] limit · resets 2pm" (or "3:45pm", "Mon
  // 12:00am"); a spend or credit limit is none. Only this error record counts, never the model's own text. A time zone name after the
  // time other than this machine's gives no reset, which the watcher then takes from elsewhere.
  limitOf: (output, at) => {
    const r = lastJson(output, (v) => v['type'] === 'result');
    const said = r?.['is_error'] === true ? text(r['result']) : '';
    if (!/^You['’]ve hit your (?:(?:session|weekly|usage|opus|sonnet|haiku|fable) )?limit\b/i.test(said)) return null;
    const m = /\bresets (?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat) )?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b(?:\s*\(([^)]+)\))?/i.exec(said);
    const local = !m?.[5] || m[5] === Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { resetsAt: m && local ? nextClock(at, Number(m[2]), Number(m[3] ?? 0), m[4] as string, m[1]) : null };
  },
  readUsage,
  // A branch's hooks refuse a Codex worker only.
  refuseBranchHooks: () => {},
} satisfies WorkerProvider;
