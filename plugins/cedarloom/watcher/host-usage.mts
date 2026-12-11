// One usage reader per host, each without a model turn: per account its host, an id (never an address), each window's used percent
// and reset time, and the per-model windows the reading has. Claude Code: `cswap list --json` with the lines of `cswap config list
// --json`, both of which only read, else
// the signed-in account through Claude Code's get_usage control request. Codex: `codex-auth list --json
// --skip-api`, else the signed-in account through `codex app-server`. Antigravity: `agy usage --json` with `agy models`. A host whose
// program is missing or whose call fails reads unknown.
// Usage: node host-usage.mts <claude | codex | antigravity>...   prints the readings of those hosts as one JSON array.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { program } from '../hooks/git-program.mts';

export const HOSTS = ['claude', 'codex', 'antigravity'] as const;
export type Host = (typeof HOSTS)[number];
export type Window = { pct: number; resetsAt: number | null };
export type Windows = { five: Window | null; seven: Window | null };
// The used percent at which an account stops taking starts: fiveHour for its 5-hour windows, weekly for its 7-day windows, the model
// windows' included.
export type Lines = { fiveHour: number; weekly: number };
// active: the account a start runs on; disabled: held out of rotation by the switcher; status: ok, or why the reading does not count;
// age: seconds since the reading; models: the windows of one model, by its lower-case name as a candidate names it; lines: the
// account's own lines where the reader gives them (cswap), else the host's lines of the user config apply.
export type Account = Windows & { host: Host; id: string; active: boolean; disabled: boolean; status: string; age: number; models: Record<string, Windows>; lines?: Lines };
// hold: the reader's lines are unreadable, so the host's starts wait.
export type HostUsage = { host: Host; reader: string; state: 'read'; accounts: Account[] } | { host: Host; reader: string; state: 'unknown'; why: string; hold?: true };

// Each call ends within CALL_MS; the whole reading, run as its own process, within READ_MS.
const CALL_MS = 10_000, READ_MS = 20_000;
const FIVE_MIN = 300, SEVEN_MIN = 10_080;
const SELF = fileURLToPath(import.meta.url);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const percent = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
const line = (n: unknown): n is number => percent(n) && n >= 1;
const json = (text: string, what: string): unknown => { try { return JSON.parse(text); } catch { throw new Error(`${what} printed no JSON`); } };
// A reset time in Unix seconds, or null when absent; a time at or before 1970 means the window has not started.
const seconds = (v: unknown, what: string): number | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} printed an unreadable reset time`);
  return v > 0 ? v * 1000 : null;
};
const iso = (v: unknown, what: string): number | null => {
  if (v === undefined || v === null) return null;
  const at = Date.parse(String(v));
  if (Number.isNaN(at)) throw new Error(`${what} printed an unreadable reset time`);
  return at > 0 ? at : null;
};
const blank = (): Windows => ({ five: null, seven: null });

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
    const account: Account = { host: 'claude', id: String(a['number']), active: a['active'], disabled: a['disabled'] === true, status: a['usageStatus'], age: typeof age === 'number' && Number.isFinite(age) && age >= 0 ? age : Infinity, five: window(usage['fiveHour']), seven: window(usage['sevenDay']), models, lines: { fiveHour, weekly: cswapLines.weeklyThreshold ?? fiveHour } };
    if (account.status === 'ok' && (!account.five || !account.seven)) throw new Error(`cswap printed account ${account.id} as ok without its 5-hour and 7-day windows`);
    return account;
  });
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
  return { host: 'claude', id: 'signed-in', active: true, disabled: false, status: five && seven ? 'ok' : 'no_data', age: 0, five, seven, models };
}

// The 5-hour and 7-day windows of a Codex limit, told apart by their length in minutes.
function codexWindows(windows: unknown[], keys: { pct: string; minutes: string; resets: string }, what: string): Windows {
  const found = blank();
  for (const w of windows) {
    if (w === undefined || w === null) continue;
    if (!isObject(w) || !percent(w[keys.pct])) throw new Error(`${what} printed a window without a percentage`);
    const window = { pct: w[keys.pct] as number, resetsAt: seconds(w[keys.resets], what) };
    if (w[keys.minutes] === FIVE_MIN) found.five = window;
    else if (w[keys.minutes] === SEVEN_MIN) found.seven = window;
  }
  return found;
}

// `codex-auth list --json --skip-api` (schema_version 1): every account it stores, by account_key. Its email field is never read.
export function parseCodexAuth(text: string, now: number): Account[] {
  const doc = json(text, 'codex-auth');
  if (!isObject(doc) || doc['schema_version'] !== 1 || !Array.isArray(doc['accounts'])) throw new Error('codex-auth printed no accounts of schema_version 1');
  return doc['accounts'].map((a: unknown) => {
    if (!isObject(a) || typeof a['account_key'] !== 'string' || !a['account_key'] || typeof a['active'] !== 'boolean') throw new Error('codex-auth printed an account without account_key or active');
    const usage = isObject(a['usage']) ? a['usage'] : {};
    const windows = codexWindows([usage['primary'], usage['secondary']], { pct: 'used_percent', minutes: 'window_minutes', resets: 'resets_at' }, 'codex-auth');
    const updated = usage['updated_at'];
    const age = typeof updated === 'number' && Number.isFinite(updated) ? Math.max(0, now / 1000 - updated) : Infinity;
    const status = usage['source'] === 'none' || !windows.five || !windows.seven ? 'no_data' : 'ok';
    return { host: 'codex' as const, id: a['account_key'], active: a['active'], disabled: false, status, age, ...windows, models: {} };
  });
}

// The result of the app server's account/rateLimits/read: the signed-in account. A limit that names a model (normalModelSlug) is
// that model's windows; the others are the account's.
export function parseCodexRateLimits(result: unknown): Account {
  if (!isObject(result)) throw new Error('codex app-server sent no rate limits');
  const listed = isObject(result['rateLimitsByLimitId']) ? Object.values(result['rateLimitsByLimitId']) : [];
  const byId = listed.length ? listed : [result['rateLimits']];
  const keys = { pct: 'usedPercent', minutes: 'windowDurationMins', resets: 'resetsAt' };
  let own = blank();
  const models: Record<string, Windows> = {};
  for (const limit of byId) {
    if (!isObject(limit)) throw new Error('codex app-server sent a limit that is no object');
    const windows = codexWindows([limit['primary'], limit['secondary']], keys, 'codex app-server');
    if (typeof limit['normalModelSlug'] === 'string' && limit['normalModelSlug']) models[limit['normalModelSlug'].toLowerCase()] = windows;
    else own = { five: own.five ?? windows.five, seven: own.seven ?? windows.seven };
  }
  const id = typeof result['accountId'] === 'string' && result['accountId'] ? result['accountId'] : 'signed-in';
  return { host: 'codex', id, active: true, disabled: false, status: own.five && own.seven ? 'ok' : 'no_data', age: 0, ...own, models };
}

// `agy usage --json` with the "<slug>\t<name>" lines of `agy models`: the signed-in account. Each group's buckets are the windows of
// every model it lists, by the slug whose name is a listed name, or one with its "(Effort)" suffix.
export function parseAgyUsage(usageText: string, modelsText: string): Account {
  const doc = json(usageText, 'agy usage');
  const groups = isObject(doc) && isObject(doc['command']) && isObject(doc['command']['data']) ? doc['command']['data']['groups'] : undefined;
  if (!isObject(doc) || doc['status'] !== 'SUCCESS' || !Array.isArray(groups)) throw new Error('agy usage printed no groups');
  const slugs = modelsText.split('\n').flatMap((line) => { const m = /^(\S+)\t(.+)$/.exec(line); return m ? [{ slug: (m[1] as string).toLowerCase(), name: (m[2] as string).trim() }] : []; });
  const models: Record<string, Windows> = {};
  for (const g of groups) {
    if (!isObject(g) || !Array.isArray(g['buckets'])) throw new Error('agy usage printed a group without buckets');
    const windows = blank();
    for (const b of g['buckets']) {
      if (!isObject(b) || typeof b['remaining_fraction'] !== 'number' || !(b['remaining_fraction'] >= 0 && b['remaining_fraction'] <= 1)) throw new Error('agy usage printed a bucket without a remaining fraction');
      const window = { pct: (1 - b['remaining_fraction']) * 100, resetsAt: iso(b['reset_time'], 'agy usage') };
      if (b['window'] === '5h') windows.five = window;
      else if (b['window'] === 'weekly') windows.seven = window;
    }
    const listed = /Models within this group:\s*([^\n]*)/.exec(String(g['description'] ?? ''))?.[1]?.split(',').map((n) => n.trim()) ?? [];
    for (const { slug, name } of slugs) if (listed.includes(name) || listed.includes(name.replace(/\s*\([^)]*\)$/, ''))) models[slug] = windows;
  }
  if (!Object.keys(models).length) throw new Error('agy usage matched no model of agy models');
  return { host: 'antigravity', id: 'signed-in', active: true, disabled: false, status: 'ok', age: 0, five: null, seven: null, models };
}

// The child environment: the user's tools read their accounts under HOME and find their helpers on PATH.
const env = () => ({ LC_ALL: 'C', HOME: homedir(), PATH: process.env['PATH'] ?? '', ...(process.env['CODEX_HOME'] ? { CODEX_HOME: process.env['CODEX_HOME'] } : {}) });
const call = async (file: string, args: string[]) => (await promisify(execFile)(file, args, { encoding: 'utf8', env: env(), timeout: CALL_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true })).stdout;

// A program that answers JSON lines only while its stdin stays open: it gets the first line, and each line it prints goes to reply,
// which sends more lines, returns the answer, or throws to refuse. It runs in the home folder, so no project's settings apply.
function converse(file: string, args: string[], childEnv: NodeJS.ProcessEnv, name: string, first: object, reply: (message: Record<string, unknown>, send: (message: object) => void) => unknown): Promise<unknown> {
  const child = spawn(file, args, { cwd: homedir(), env: childEnv, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const lines = createInterface({ input: child.stdout });
  let timer: NodeJS.Timeout | undefined;
  return new Promise<unknown>((done, fail) => {
    child.on('error', fail);
    child.stdin.on('error', fail);
    timer = setTimeout(() => fail(new Error(`${name} ran past 10 s`)), CALL_MS);
    child.on('exit', () => fail(new Error(`${name} ended before it answered`)));
    lines.on('line', (line) => {
      let message: unknown;
      try { message = JSON.parse(line); } catch { return; }
      if (!isObject(message)) return;
      try { const answer = reply(message, send); if (answer !== undefined) done(answer); } catch (e) { fail(e); }
    });
    send(first);
  }).finally(() => {
    clearTimeout(timer);
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill('SIGKILL');
  });
}

// codex app-server: initialize, then account/rateLimits/read.
const appServer = (file: string) => converse(file, ['app-server'], env(), 'codex app-server', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'cedarloom', version: '0' } } }, (message, send) => {
  if (message['error'] !== undefined && (message['id'] === 1 || message['id'] === 2)) throw new Error('codex app-server refused the rate limits read');
  if (message['id'] === 1) { send({ jsonrpc: '2.0', method: 'initialized' }); send({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read' }); }
  return message['id'] === 2 ? (message['result'] ?? null) : undefined;
});

// A Claude Code session that reads only the user's settings, runs no hook, MCP server or model turn and keeps no transcript answers
// the get_usage control request. It gets the whole environment, as the workers do, so it reads the sign-in they use.
const CLAUDE_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}'];
const claudeUsage = (file: string) => converse(file, CLAUDE_ARGS, process.env, 'claude', { type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } }, (message) => {
  const response = message['type'] === 'control_response' && isObject(message['response']) && message['response']['request_id'] === 'usage' ? message['response'] : undefined;
  if (!response) return undefined;
  if (response['subtype'] !== 'success') throw new Error('claude refused the usage read');
  return response['response'] ?? null;
});

const failed = (e: unknown, name: string) => ((e as { code?: unknown }).code === 'ETIMEDOUT' || (e as { killed?: boolean }).killed ? `${name} ran past 10 s` : (e as Error).message.startsWith(name) ? (e as Error).message : `${name} failed`);

// The reading of one host. Never throws.
export async function readHost(host: Host, now = Date.now()): Promise<HostUsage> {
  const unknown = (reader: string, why: string): HostUsage => ({ host, reader, state: 'unknown', why });
  const reading = async (reader: string, read: () => Promise<Account[]>): Promise<HostUsage> => {
    try { return { host, reader, state: 'read', accounts: await read() }; } catch (e) { return unknown(reader, failed(e, reader.split(' ')[0] as string)); }
  };
  if (host === 'claude') {
    const cswap = program('cswap');
    if (cswap) {
      // cswap's lines are the owner's: while they are unreadable, Claude's starts wait rather than run on other lines.
      const held = (e: unknown): HostUsage => ({ host, reader: 'cswap', state: 'unknown', why: `its lines unreadable: ${failed(e, 'cswap')}`, hold: true });
      const [config, list] = await Promise.allSettled([call(cswap, ['config', 'list', '--json']), call(cswap, ['list', '--json'])]);
      let cswapLines: CswapLines;
      try {
        if (config.status === 'rejected') throw config.reason;
        cswapLines = parseCswapConfig(config.value);
      } catch (e) { return held(e); }
      try {
        if (list.status === 'rejected') throw list.reason;
        return { host, reader: 'cswap', state: 'read', accounts: parseCswap(list.value, cswapLines) };
      } catch (e) { return (e as { lines?: boolean }).lines ? held(e) : unknown('cswap', failed(e, 'cswap')); }
    }
    const claude = program('claude');
    return claude ? reading('claude get_usage', async () => [parseClaudeUsage(await claudeUsage(claude))]) : unknown('claude get_usage', 'neither cswap nor claude on PATH');
  }
  if (host === 'codex') {
    const auth = program('codex-auth'), codex = program('codex');
    if (auth) return reading('codex-auth', async () => parseCodexAuth(await call(auth, ['list', '--json', '--skip-api']), now));
    return codex ? reading('codex app-server', async () => [parseCodexRateLimits(await appServer(codex))]) : unknown('codex app-server', 'neither codex-auth nor codex on PATH');
  }
  const agy = program('agy');
  return agy ? reading('agy usage', async () => { const [usage, models] = await Promise.all([call(agy, ['usage', '--json']), call(agy, ['models'])]); return [parseAgyUsage(usage, models)]; }) : unknown('agy usage', 'agy not on PATH');
}

// The readings of hosts, each read in parallel in a process of its own so a synchronous caller waits at most READ_MS. Never throws.
export function readUsage(hosts: Host[]): HostUsage[] {
  if (!hosts.length) return [];
  try {
    const read = JSON.parse(execFileSync(process.execPath, [SELF, ...hosts], { encoding: 'utf8', cwd: homedir(), env: process.env, stdio: ['ignore', 'pipe', 'ignore'], timeout: READ_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true }));
    if (Array.isArray(read) && read.length === hosts.length) return read as HostUsage[];
  } catch { /* each host reads unknown below */ }
  return hosts.map((host) => ({ host, reader: 'host-usage.mts', state: 'unknown', why: 'the usage readers failed' }));
}

if (process.argv[1] === SELF) {
  const hosts = process.argv.slice(2);
  if (!hosts.length || !hosts.every((h): h is Host => (HOSTS as readonly string[]).includes(h))) {
    console.error('usage: node host-usage.mts <claude | codex | antigravity>...');
    process.exit(2);
  }
  console.log(JSON.stringify(await Promise.all(hosts.map((h) => readHost(h)))));
}
