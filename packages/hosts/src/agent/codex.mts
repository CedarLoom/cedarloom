// The agent provider of Codex (contract.mts): its efforts, its worker's command line and the branch hooks that refuse a worker, its
// usage-limit end, its usage reader, its model list, its reviewer's run line and whether it runs every CedarLoom hook. The usage reader
// takes `codex-auth list --json --skip-api`, else the signed-in account through `codex app-server`. The model list is the app
// server's model/list, hidden models included, page by page; the server answers only while its stdin stays open.
// Whether Codex runs every CedarLoom hook: the plugin's hooks are on and trusted for its folder as it is now. Orca starts Codex
// without --dangerously-bypass-hook-trust, and Codex runs no untrusted hook, the guard's neither: it runs the tool call anyway or, from
// 0.173.0 where the plugin's files changed since they were trusted, refuses it:
// its start refuses a Codex worker unless this holds. The plain and terminal providers start Codex with that flag, which runs every
// enabled hook without stored trust: they refuse a Codex worker only while the hooks are off. `cedarloom config compare` runs this
// script for its hooks row.
// Usage: node codex.mts: prints {"trusted": true|false|null, "fix": "..."} for CODEX_HOME, else ~/.codex.
import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { codex as host } from '../codex.mts';
import { PLUGIN_ID as ID } from '../host.mts';
import { codexVersions } from '@cedarloom/shared/codex-cache';
import { program } from '@cedarloom/shared/git';
import { guardProblem } from './guard-probe.mts';
import type { Account, AgentUsage, Windows, WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { startShortAnswers } from '../short-answers.mts';
import { blank, boundedReset, call, converse, env, firstSession, isObject, json, lastJson, MONTHS, LIST_MS, percent, reading, seconds, SESSION_ID, sessions, text, TEXT_PREFIX, nextClock, toolCall, unknown } from './usage.mts';

// trusted: null where the plugin or its hooks file is not read. fix: what to do, empty when trusted.
type Trust = { trusted: boolean | null; fix: string };

// A line without its comment; a # inside a quoted string stays.
const uncommented = (line: string) => line.replace(/("[^"]*"|'[^']*')|#.*/g, (_, quoted?: string) => quoted ?? '');

// The tables of Codex's config.toml, none while it has no such file; a string value keeps double quotes around it.
export function codexTables(): Map<string, Record<string, string>> {
  const file = join(host.stateFolder(process.env), 'config.toml');
  try { return tomlTables(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw new Error(`${file}: not read: ${(e as Error).message}`);
  }
}

// The tables of a TOML file, each as its header text and its key = value lines.
// shortcut: reads only one-line `key = value` pairs, enough for Codex's plugin and hook tables; a value it misses reads as unset, so a
// trust written in another TOML form fails closed, and hooksOn refuses a CedarLoom hook's state in another form.
export function tomlTables(text: string): Map<string, Record<string, string>> {
  const tables = new Map<string, Record<string, string>>();
  let at: Record<string, string> = {};
  // The quotes that close a multi-line string an earlier line opened: its lines are no keys or headers.
  let open: string | undefined;
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (open !== undefined) {
      if (open === "'''" ? line.includes(open) : /(?<!\\)"""/.test(line)) open = undefined;
      continue;
    }
    if (line.startsWith('[')) {
      // A header this pattern misses, an array of tables among them, keeps the keys below it out of every table read.
      const header = /^\[((?:[^[\]"']|"[^"]*"|'[^']*')+)\]$/.exec(uncommented(line).trim())?.[1]?.trim();
      at = {};
      if (header !== undefined) tables.set(header, (at = tables.get(header) ?? at));
      continue;
    }
    // A bare or quoted key; a string value in double quotes, whichever quotes it had, so a string reads apart from a boolean; else the
    // value up to a comment.
    const pair = /^(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))/.exec(line);
    if (pair) at[pair[1] ?? pair[2] ?? pair[3] ?? ''] = pair[6] ?? `"${pair[4] ?? pair[5] ?? ''}"`;
    // A multi-line string this line opens as a value or an array element and does not close; none in a comment.
    const code = uncommented(line);
    const multi = /[=[,]\s*("""|''')/.exec(code)?.[1];
    if (multi !== undefined && code.split(multi).length === 2) open = multi;
  }
  return tables;
}

// Codex's fingerprint of a plugin folder (plugin_fingerprint.rs in codex-rs/hooks): a plugin hook's trust holds while its
// trusted_content_hash equals it, so any change to the folder, a plugin update included, needs trust again. null where Codex cannot
// fingerprint the folder and does not run the hooks.
function fingerprint(root: string): string | null {
  const hash = createHash('sha256').update('codex-plugin-bundle-v1');
  const length = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  try {
    const pending = [root];
    for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
      const name = Buffer.from(relative(root, path));
      if (path !== root && /^(__pycache__|\.venv)$|\.(pyc|egg-info)$/.test(basename(path))) continue;
      hash.update(length(name.length)).update(name);
      // Opened without following a link or waiting on a FIFO, so the entry hashed is the entry checked.
      const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = fstatSync(fd);
        if (stat.isDirectory()) {
          hash.update('directory');
          pending.push(...readdirSync(path).sort((a, b) => Buffer.compare(Buffer.from(b), Buffer.from(a))).map((entry) => join(path, entry)));
        } else if (stat.isFile() && path !== root) {
          const bytes = readFileSync(fd);
          if (bytes.length !== stat.size) return null;
          hash.update('file').update(length(stat.size)).update(bytes);
        } else return null;
      } finally { closeSync(fd); }
    }
  } catch { return null; }
  return `sha256:${hash.digest('hex')}`;
}

// The plugin folder Codex loads.
function pluginFolder(codexHome: string): string | undefined {
  const cache = join(codexHome, 'plugins', 'cache', 'cedarloom', 'cedarloom');
  const [version] = codexVersions(cache);
  return version === undefined ? undefined : join(cache, version);
}

// Whether Codex runs the CedarLoom hooks at all, stored trust aside: the plugin installed and enabled, its hooks file read, the hooks
// and plugins features on and no CedarLoom hook disabled. A Trust where one fails, else the plugin folder, the hooks' state keys and
// the config's tables. systemConfig: Codex's system config, whose features apply too.
function hooksOn(codexHome: string, systemConfig: string): Trust | { folder: string; keys: string[]; tables: Map<string, Record<string, string>> } {
  const folder = pluginFolder(codexHome);
  if (folder === undefined) return { trusted: null, fix: `install the cedarloom plugin in Codex (no plugin folder in ${codexHome})` };
  let hooks: Record<string, { hooks?: unknown[] }[]> = {};
  try {
    // Opened without following a link or waiting on a FIFO, as the fingerprint opens it.
    const fd = openSync(join(folder, 'hooks', 'codex.json'), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (fstatSync(fd).isFile()) hooks = (JSON.parse(readFileSync(fd, 'utf8')) as { hooks?: typeof hooks }).hooks ?? {};
    } finally { closeSync(fd); }
  } catch { /* not read */ }
  // Codex names a trusted plugin hook <plugin id>:<hooks file>:<event in snake case>:<group>:<hook>.
  const keys = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g, i) => (g.hooks ?? []).map((_, k) => `hooks.state."${ID}:hooks/codex.json:${event.replace(/(?<=.)([A-Z])/g, '_$1').toLowerCase()}:${i}:${k}"`)));
  if (!keys.length) return { trusted: null, fix: `hooks/codex.json not read in ${folder}: codex plugin remove ${ID} && codex plugin add ${ID}` };
  const configFile = join(codexHome, 'config.toml');
  let text = '';
  try { text = readFileSync(configFile, 'utf8'); } catch { /* no config: nothing trusted */ }
  let system = '';
  try { system = readFileSync(systemConfig, 'utf8'); } catch { /* none */ }
  // Codex's hooks or plugins feature off, in any table or profile, runs no plugin hook.
  // shortcut: matches the key in any table, so an unrelated key of that name and value refuses too.
  if (`${system}\n${text}`.split('\n').some((line) => /(^|[\s{,.])["']?(hooks|codex_hooks|plugins)["']?\s*=\s*false\b/.test(uncommented(line)))) {
    return { trusted: false, fix: `turn Codex's hooks and plugins features on: codex features enable hooks && codex features enable plugins, and remove any profile's false value from ${configFile}` };
  }
  // Codex also reads a hook's state from an inline table, a dotted key, a header in single quotes or a key with escapes, which
  // tomlTables misses, so a CedarLoom hook named on any other line than its plain [hooks.state."<hook>"] header fails closed.
  const unescaped = (code: string) => code.replace(/\\u([0-9a-fA-F]{4})|\\U([0-9a-fA-F]{8})/g, (_, short?: string, long?: string) => { const n = parseInt(short ?? long ?? '', 16); return n > 0x10ffff ? '\ufffd' : String.fromCodePoint(n); });
  if (text.split('\n').some((line) => { const code = uncommented(line).trim(), read = unescaped(code); return read.includes(`${ID}:hooks/codex.json`) && (read !== code || !/^\[hooks\.state\."[^"]+"\]$/.test(code)); })) {
    return { trusted: false, fix: `write each CedarLoom hook's state as a [hooks.state."<hook>"] table in ${configFile}, or set it again in Codex: /hooks` };
  }
  const tables = tomlTables(text);
  if (tables.get(`plugins."${ID}"`)?.['enabled'] !== 'true') return { trusted: false, fix: `set enabled = true under [plugins."${ID}"] in ${configFile}` };
  // Codex skips a state entry whose value has another type, so enabled must be absent or a bare true.
  if (!keys.every((k) => [undefined, 'true'].includes(tables.get(k)?.['enabled']))) return { trusted: false, fix: 'turn the CedarLoom hooks on in Codex: /hooks' };
  return { folder, keys, tables };
}

// What to do before Codex runs the CedarLoom hooks in a worker started with --dangerously-bypass-hook-trust, which needs no stored
// trust: empty when hooksOn holds.
function codexHooksOff(codexHome: string, systemConfig = '/etc/codex/config.toml'): string {
  const on = hooksOn(codexHome, systemConfig);
  return 'fix' in on ? on.fix : '';
}

// Whether Codex runs every CedarLoom hook without --dangerously-bypass-hook-trust: hooksOn holds and each hook is trusted for the
// plugin folder as it is now.
export function codexHooks(codexHome: string, systemConfig = '/etc/codex/config.toml'): Trust {
  const on = hooksOn(codexHome, systemConfig);
  if ('fix' in on) return on;
  const { folder, keys, tables } = on;
  const content = fingerprint(folder);
  // A hook without trusted_content_hash counts as untrusted, though Codex may still trust it from an older record: this fails closed.
  // Codex skips a state entry whose value has another type, so the hashes must be strings.
  // shortcut: trusted_hash counts as any non-empty string, not against Codex's hash of the hook's TOML form, so a Codex update that
  // changes that form goes unseen; ask Codex (app-server hooks/list) if that misleads.
  const trusted = content !== null && keys.every((k) => {
    const state = tables.get(k) ?? {};
    return /^".+"$/.test(state['trusted_hash'] ?? '') && state['trusted_content_hash'] === `"${content}"`;
  });
  return trusted ? { trusted, fix: '' } : { trusted, fix: 'trust the CedarLoom hooks in Codex: /hooks' };
}

// Codex's setting for short answers, unless the user set their own.
const shortAnswers = () => { const s = startShortAnswers('codex'); return s === null ? [] : ['-c', `${s.key}="${s.value}"`]; };

// The CLI's own options for the worker's mode, model and effort, and short answers.
const flags = ({ mode, model, effort }: Worker) => [
  // auto: Codex's auto-reviewer answers approvals in the workspace-write sandbox, with the network a push and gh need.
  ...(mode === 'auto' ? ['--approve-for-me', '-c', 'sandbox_workspace_write.network_access=true'] : mode === 'bypassPermissions' ? ['--dangerously-bypass-approvals-and-sandbox'] : []),
  // Codex does not run an enabled plugin hook once its plugin's files changed since the user last trusted it, the guard's neither.
  '--dangerously-bypass-hook-trust',
  ...(model === undefined ? [] : ['-m', model]), ...(effort === undefined ? [] : ['-c', `model_reasoning_effort="${effort}"`]), ...shortAnswers(),
];

// The worker's first prompt from text: Codex's workspace-write sandbox keeps a linked worktree's git folder read-only, and its
// auto-reviewer approves a git write only when the worker asks for escalated permissions.
const prompt = (text: string) => `${text}\n\nIf the sandbox refuses a git command that writes (add, commit, push), as it keeps this worktree's git folder read-only, rerun it with escalated permissions.`;

// The entries of a checkout's .codex that can name hooks for Codex or turn its hooks off.
const CODEX_HOOK_FILES = ['hooks.json', 'hooks', 'config.toml'];

// Codex runs the call of a hook that cannot start, so a worker whose guard hook, in Codex's own plugin copy, would not run is refused;
// refuseHooksOff and refuseUntrustedHooks refuse a Codex without the plugin before this runs.
function refuseGuardDown() {
  const folder = pluginFolder(host.stateFolder(process.env));
  const problem = folder === undefined ? null : guardProblem(join(folder, 'hooks', 'guard', 'guard.mts'), ['--agent', 'codex']);
  if (problem) throw new Error(`a Codex worker would run its calls unguarded, as its guard hook does not run: ${problem}; cedarloom update repairs the install, cedarloom doctor shows it under hooks:codex`);
}

// With --dangerously-bypass-hook-trust, Codex would also run hooks the branch itself carries, unreviewed and outside its sandbox, and
// in a linked worktree those of the main checkout too; without it, a project config.toml can turn the CedarLoom hooks off. So a Codex
// worker does not start where either one's .codex is no folder or holds anything that can name hooks. Nothing is read: a config's text
// can hide a key in escapes, and a link could point anywhere.
// branch: the branch's worktree, or, where the session provider makes the worktree itself, its commit and a lister that prints git ls-tree -z
// of a tree-ish. Tree names compare case-folded, and any non-ASCII name in .codex refuses, since macOS checks out names that differ
// in case or by a ligature (conﬁg.toml) as one. main: the main checkout, the folder that holds the repository's common git folder.
function refuseBranchHooks(branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) {
  const there = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };
  const holds = (checkout: string) => {
    const dir = join(checkout, '.codex');
    return there(dir) && (!lstatSync(dir).isDirectory() || CODEX_HOOK_FILES.some((name) => there(join(dir, name))));
  };
  const inTree = ({ commit, lsTree }: { commit: string; lsTree: (tree: string) => string }) => {
    // Each entry of ls-tree -z: "<mode> <type> <object>\t<name>".
    const entries = (tree: string) => lsTree(tree).split('\0').filter(Boolean).map((entry) => {
      const [meta = '', name = ''] = entry.split('\t');
      const [, type, object = ''] = meta.split(' ');
      return { type, object, name: name.toUpperCase().toLowerCase() };
    });
    return entries(commit).some((e) => e.name === '.codex' && (e.type !== 'tree' || entries(e.object).some((c) => CODEX_HOOK_FILES.includes(c.name) || /[^\x20-\x7e]/.test(c.name))));
  };
  for (const [has, what] of [[typeof branch === 'string' ? holds(branch) : inTree(branch), 'the branch'], [holds(main), 'the main checkout']] as const) {
    if (has) throw new Error(`${what} has a .codex that is no folder, or .codex/hooks.json, .codex/hooks or .codex/config.toml, which could run hooks unreviewed in a Codex worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}

const FIVE_MIN = 300, SEVEN_MIN = 10_080;

// The windows of a Codex limit, told apart by their length in minutes: a paid plan has one of 5 hours and one of 7 days, a free plan one of 30 days.
function codexWindows(windows: unknown[], keys: { pct: string; minutes: string; resets: string }, what: string): Windows {
  const found = blank();
  for (const w of windows) {
    if (w === undefined || w === null) continue;
    if (!isObject(w) || !percent(w[keys.pct])) throw new Error(`${what} printed a window without a percentage`);
    const window = { pct: w[keys.pct] as number, resetsAt: seconds(w[keys.resets], what) };
    if (w[keys.minutes] === FIVE_MIN) found.five = window;
    else if (w[keys.minutes] === SEVEN_MIN) found.seven = window;
    else if (Number.isSafeInteger(w[keys.minutes]) && (w[keys.minutes] as number) > 0) (found.others ??= []).push({ ...window, minutes: w[keys.minutes] as number });
  }
  return found;
}

// Whether a reading has any window; an account without one gives no data.
const hasWindow = (w: Windows) => Boolean(w.five || w.seven || w.others?.length);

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
    const status = usage['source'] === 'none' || !hasWindow(windows) ? 'no_data' : 'ok';
    return { agent: 'codex' as const, id: a['account_key'], active: a['active'], disabled: false, status, age, ...windows, models: {} };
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
    else {
      const others = [...(own.others ?? []), ...(windows.others ?? []).filter((w) => !own.others?.some((o) => o.minutes === w.minutes))];
      own = { five: own.five ?? windows.five, seven: own.seven ?? windows.seven, ...(others.length ? { others } : {}) };
    }
  }
  const id = typeof result['accountId'] === 'string' && result['accountId'] ? result['accountId'] : 'signed-in';
  return { agent: 'codex', id, active: true, disabled: false, status: hasWindow(own) ? 'ok' : 'no_data', age: 0, ...own, models };
}

// codex app-server: initialize, then account/rateLimits/read.
const appServer = (file: string) => converse(file, ['app-server'], env(), 'codex app-server', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'cedarloom', version: '0' } } }, (message, send) => {
  if (message['error'] !== undefined && (message['id'] === 1 || message['id'] === 2)) throw new Error('codex app-server refused the rate limits read');
  if (message['id'] === 1) { send({ jsonrpc: '2.0', method: 'initialized' }); send({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read' }); }
  return message['id'] === 2 ? (message['result'] ?? null) : undefined;
});

async function readUsage(now: number): Promise<AgentUsage> {
  const auth = program('codex-auth'), file = program('codex');
  if (auth) return reading('codex', 'codex-auth', async () => parseCodexAuth(await call(auth, ['list', '--json', '--skip-api']), now));
  return file ? reading('codex', 'codex app-server', async () => [parseCodexRateLimits(await appServer(file))]) : unknown('codex', 'codex app-server', 'neither codex-auth nor codex on PATH');
}

function models(file: string): Promise<string[]> {
  const child = spawn(file, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const names: string[] = [];
  let id = 1;
  return new Promise<string[]>((done, fail) => {
    child.on('error', fail);
    child.stdin.on('error', fail);
    setTimeout(() => fail(new Error('codex app-server did not list the models in time')), LIST_MS).unref();
    child.on('exit', () => fail(new Error('codex app-server ended before it listed the models')));
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: { id?: number; result?: { data?: { model?: unknown }[]; nextCursor?: unknown }; error?: unknown };
      try { message = JSON.parse(line); } catch { return; }
      if (message.id !== id) return;
      if (message.error !== undefined || !message.result) return fail(new Error(`codex app-server: ${JSON.stringify(message.error)}`));
      if (id > 1) {
        for (const m of message.result.data ?? []) if (typeof m.model === 'string') names.push(m.model);
        if (typeof message.result.nextCursor !== 'string' || !message.result.nextCursor) return done(names);
      } else send({ jsonrpc: '2.0', method: 'initialized' });
      const cursor = id > 1 ? { cursor: message.result.nextCursor } : {};
      send({ jsonrpc: '2.0', id: ++id, method: 'model/list', params: { includeHidden: true, ...cursor } });
    });
    send({ jsonrpc: '2.0', id, method: 'initialize', params: { clientInfo: { name: 'cedarloom', version: '0' } } });
  }).finally(() => child.kill('SIGKILL'));
}

// Shared usage-limit patterns: "You've hit your usage limit[ for <model>]. ... try again at 2:00 PM." (or "at Dec 11th, 2026 2:00 PM").
const LIMIT = /You['’]ve\s+hit\s+your\s+usage\s+limit\b/;
const ANCHORED_LIMIT = new RegExp(`^${LIMIT.source}`);
const TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}${LIMIT.source}`, 'g');
const RESETS = /\bagain\s+at\s+(?:([A-Z][a-z]{2})\s+(\d{1,2})(?:st|nd|rd|th),\s+(\d{4})\s+)?(\d{1,2}):(\d{2})\s+([AP]M)\b/;

function limitMessage(said: string, at: number, anchored: boolean): { resetsAt: number | null } | null {
  let index = -1;
  if (anchored) {
    if (!ANCHORED_LIMIT.test(said)) return null;
    index = 0;
  } else {
    for (const hit of said.matchAll(TEXT_LIMIT)) index = hit.index;
    if (index < 0) return null;
  }
  const m = RESETS.exec(said.slice(index));
  const month = m?.[1] === undefined ? -1 : MONTHS.indexOf(m[1].toLowerCase());
  if (!m || (m[1] !== undefined && month < 0)) return { resetsAt: null };
  // A date: its clock time on that day, counted from the moment before it.
  const from = m[1] === undefined ? at : new Date(Number(m[3]), month, Number(m[2])).getTime() - 1;
  return { resetsAt: boundedReset(nextClock(from, Number(m[4]), Number(m[5]), m[6] as string), at) };
}

// A command, an MCP call or a subagent call as it starts; a message, a search, whose query comes at its end, and changed files as they
// end; and an error, the one a turn failed with too.
function said(event: Record<string, unknown>): string[] {
  if (event['type'] === 'error') return [text(event['message'])];
  if (event['type'] === 'turn.failed') return [isObject(event['error']) ? text(event['error']['message']) : ''];
  const item = event['item'];
  if (!isObject(item)) return [];
  if (event['type'] === 'item.started') {
    if (item['type'] === 'command_execution') return [toolCall('command', item['command'])];
    if (item['type'] === 'mcp_tool_call') return [toolCall(`${text(item['server'])}.${text(item['tool'])}`, item['arguments'])];
    if (item['type'] === 'collab_tool_call') return [toolCall(item['tool'], item['prompt'])];
  }
  if (event['type'] !== 'item.completed') return [];
  if (item['type'] === 'agent_message') return [text(item['text'])];
  if (item['type'] === 'error') return [text(item['message'])];
  if (item['type'] === 'web_search') return [toolCall('web_search', item['query'])];
  if (item['type'] === 'file_change' && Array.isArray(item['changes'])) return [toolCall('file_change', item['changes'].filter(isObject).map((c) => text(c['path'])).join(', '))];
  return [];
}

// Each run's thread.started event names its thread, a resumed run's the same one again.
const thread = (v: Record<string, unknown>) => (v['type'] === 'thread.started' ? v['thread_id'] : undefined);

export const codex = {
  program: host.program,
  token: host.token,
  models,
  reviewRun: (model, effort) => ['codex', 'exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '-m', model, ...(effort === undefined ? [] : ['-c', `model_reasoning_effort="${effort}"`]), '-'],
  // The text of its last agent_message.
  reviewAnswer: (output) => {
    const m = lastJson(output, (v) => v['type'] === 'item.completed' && (v['item'] as Record<string, unknown> | undefined)?.['type'] === 'agent_message')?.['item'] as Record<string, unknown> | undefined;
    return typeof m?.['text'] === 'string' ? m['text'] : null;
  },
  flags,
  args: (w, how, text) => [...(how === 'print' ? ['exec', '--json'] : []), ...flags(w), prompt(text)],
  prompt,
  // The last of its error, turn.failed and turn.completed events; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v['type'] === 'error' || v['type'] === 'turn.failed' || v['type'] === 'turn.completed');
    const said = e?.['type'] === 'error' ? text(e['message']) : text((e?.['error'] as Record<string, unknown> | undefined)?.['message']);
    return limitMessage(said, at, true);
  },
  said,
  limitInText: (output, at) => limitMessage(output, at, false),
  readUsage,
  // The thread of its thread.started event. A container worker's session and key are in the container's CODEX_HOME, which Codex on this
  // machine cannot resume.
  session: { id: (output) => firstSession(output, thread, SESSION_ID), open: (id) => ['resume', id], container: false },
  turns: (output) => sessions(output, thread, SESSION_ID).map((session) => ({ session, stopped: false })),
  // codex exec resume takes the options of exec, such as --approve-for-me, only before its name.
  resume: (w, session, text) => ['exec', '--json', ...flags(w), 'resume', session, prompt(text)],
  refuseBranchHooks,
  // Throws while Codex would run no CedarLoom hook, even with --dangerously-bypass-hook-trust, or its guard hook would not run.
  refuseHooksOff: () => {
    const fix = codexHooksOff(host.stateFolder(process.env));
    if (fix) throw new Error(`a Codex worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
    refuseGuardDown();
  },
  // Throws while Codex would not run a CedarLoom hook, or its guard hook would not run.
  refuseUntrustedHooks: () => {
    const { trusted, fix } = codexHooks(host.stateFolder(process.env));
    if (trusted !== true) throw new Error(`Codex would not run the CedarLoom hooks in a worker, the guard among them: ${fix}`);
    refuseGuardDown();
  },
} satisfies WorkerProvider;

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) console.log(JSON.stringify(codexHooks(host.stateFolder(process.env))));
