// What is active in an agent session: its plugins, skills, agents, hooks and MCP servers with versions and scopes, its CLI, model
// and effort (docs/monitor.md#inventory). Names, versions, scopes and counts only: no URL, command, argument, environment value,
// path or prompt text (inventory/items.mts). Each distinct inventory is one file of the state folder, inventories/<hash>.json, which the
// session's line in sessions.jsonl, a job's ended event and a line of bench.jsonl name.
// Usage: node inventory.mts show [<hash> | --session <id> | --job <id> | --bench <started>] [--hash-projects] [--json]   (default: the newest session's)
//        node inventory.mts diff <hash> <hash> [--json]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, utimesSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { printableJson } from '@cedarloom/shared/child';
import { program } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { stateFolder } from '@cedarloom/shared/state';
import { antigravity } from './inventory/antigravity.mts';
import { claude, MANAGED as CLAUDE } from './inventory/claude.mts';
import { codex, MANAGED as CODEX } from './inventory/codex.mts';
import { copilot, MANAGED as COPILOT } from './inventory/copilot.mts';
import { chain, effort, items, type Items, LISTS, model, type PluginItem, real, type Setup, version } from './inventory/items.mts';
import { MANAGED as OPENCODE, opencode } from './inventory/opencode.mts';

// unread: the places of the files that did not parse, whose items are missing.
export type Inventory = Pick<Items, (typeof LISTS)[number] | 'unread'> & { schema_version: 1; host: { agent: Agent; version: string | null; model: string | null; effort: string | null } };

// The reader of each host and the folder of its machine-wide config, which Antigravity has none of.
const READERS: Record<Agent, { read: (into: Items, setup: Setup) => void; managed: string }> = {
  claude: { read: claude, managed: CLAUDE },
  codex: { read: codex, managed: CODEX },
  antigravity: { read: antigravity, managed: '' },
  opencode: { read: opencode, managed: OPENCODE },
  copilot: { read: copilot, managed: COPILOT },
};

// The version of agent's CLI: the one it names in the environment of what it starts (envVersion), else what --version prints. A program
// inside the session's repository (its root) is not run.
function cliVersion(agent: Agent, env: NodeJS.ProcessEnv, home: string, root: string): string | null {
  const own = HOSTS[agent].envVersion(env);
  if (own) return own;
  const file = program(HOSTS[agent].program, env['PATH']);
  const planted = file && root !== real(home) && real(file).startsWith(root + sep);
  const out = file && !planted && spawnSync(file, ['--version'], { cwd: home, env, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', windowsHide: true });
  return out ? version(/\d+\.\d+\.\d+[\w.+-]*/.exec(out.stdout ?? '')?.[0]) : null;
}

// The inventory of a session of agent in cwd. given: what the caller knows better than the config files: the model and effort the session
// started with, the CLI's version, the plugin folders loaded for it alone (--plugin-dir), and in a test the machine-wide config folder.
export function inventory(agent: Agent, cwd: string, given: { env?: NodeJS.ProcessEnv; model?: unknown; effort?: unknown; version?: string | null; loaded?: string[]; managed?: string } = {}): Inventory {
  const env = given.env ?? process.env;
  const into = items();
  const home = env['HOME'] || homedir();
  const dirs = chain(cwd);
  READERS[agent].read(into, { env, home, config: HOSTS[agent].stateFolder(env), dirs, loaded: given.loaded ?? [], managed: given.managed ?? READERS[agent].managed });
  const counts = new Map<string, Inventory['hooks'][number]>();
  for (const { event, source, plugin, count } of into.hooks) {
    const key = JSON.stringify([event, source, plugin]);
    counts.set(key, { event, source, plugin, count: (counts.get(key)?.count ?? 0) + count });
  }
  // Each list in one order and an item once, so the same setup gives the same text.
  const sorted = <T,>(list: T[]) => [...new Set(list.map((i) => JSON.stringify(i)))].sort().map((i) => JSON.parse(i) as T);
  return {
    schema_version: 1,
    host: { agent, version: given.version === undefined ? cliVersion(agent, env, home, dirs[0]!) : version(given.version), model: model(given.model) ?? into.model, effort: effort(given.effort) ?? into.effort },
    plugins: sorted(into.plugins), skills: sorted(into.skills), agents: sorted(into.agents), hooks: sorted([...counts.values()]), mcp_servers: sorted(into.mcp_servers), unread: sorted(into.unread),
  };
}

export const HASH = /^[0-9a-f]{12}$/;
const folder = (env?: NodeJS.ProcessEnv) => join(stateFolder(env), 'inventories');
// Keeps the inventory in the state folder of env and returns its hash. One kept already gets the time of now, by which the daily cleanup keeps it.
export function keep(found: Inventory, env?: NodeJS.ProcessEnv): string {
  const data = `${JSON.stringify(found)}\n`;
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 12);
  const file = join(folder(env), `${hash}.json`);
  try { utimesSync(file, new Date(), new Date()); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    mkdirSync(folder(env), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, data);
  }
  return hash;
}

class Refused extends Error {}
export function load(hash: string): Inventory {
  if (!HASH.test(hash)) throw new Refused('an inventory is named by its hash, 12 hex digits');
  try {
    const found = JSON.parse(readFileSync(join(folder(), `${hash}.json`), 'utf8')) as Inventory | null;
    if (![found?.plugins, found?.skills, found?.agents, found?.mcp_servers].every(Array.isArray)) throw new SyntaxError('no inventory');
    return found!;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Refused(`no inventory ${hash} in ${folder()}`);
    // Its message would quote the file's text.
    if (error instanceof SyntaxError) throw new Refused(`the inventory ${hash} is damaged`);
    throw error;
  }
}

// The lines of a JSON Lines file of the state folder, without those that do not parse.
function lines(...path: string[]): Record<string, unknown>[] {
  try {
    return readFileSync(join(stateFolder(), ...path), 'utf8').split('\n').flatMap((line) => { try { return line ? [JSON.parse(line) as Record<string, unknown>] : []; } catch { return []; } });
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}
// The hash the newest line of file that fits names. what says what was looked for.
function named(what: string, found: Record<string, unknown>[]): string {
  const hash = found.findLast((l) => typeof l['inventory'] === 'string')?.['inventory'];
  if (typeof hash !== 'string') throw new Refused(found.length ? `${what} recorded no inventory` : `no ${what} found`);
  return hash;
}

// The marketplaces whose plugins' names are public: the hosts' own and CedarLoom's.
const PUBLIC = ['claude-plugins-official', 'claude-code-plugins', 'openai-bundled', 'openai-curated', 'openai-curated-remote', 'antigravity-plugins-official', 'cedarloom', 'cedarloom-skills'];
// The inventory with each name hashed, as the usage scan hashes a repository's, but those of a public marketplace's plugin, of what such
// a plugin provides and of what the host brings along.
export function hashed(found: Inventory): Inventory {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
  const isPublic = (p: PluginItem) => p.marketplace !== null && PUBLIC.includes(p.marketplace);
  // An item names its plugin without the marketplace, so a name a private plugin shares is hashed.
  const open = new Set(found.plugins.map((p) => p.name).filter((name) => found.plugins.every((p) => p.name !== name || isPublic(p))));
  const by = <T extends { plugin: string | null }>(item: T) => (item.plugin === null || open.has(item.plugin) ? item : { ...item, plugin: hash(item.plugin) });
  const shown = <T extends { name: string; plugin: string | null }>(item: T, bundled = false) => ({ ...by(item), name: bundled || (item.plugin !== null && open.has(item.plugin)) ? item.name : hash(item.name) });
  return {
    ...found,
    plugins: found.plugins.map((p) => (isPublic(p) ? p : { ...p, name: hash(p.name), marketplace: p.marketplace === null ? null : hash(p.marketplace) })),
    skills: found.skills.map((s) => shown(s, s.source === 'bundled')), agents: found.agents.map((a) => shown(a, a.source === 'bundled')), hooks: found.hooks.map(by), mcp_servers: found.mcp_servers.map((s) => shown(s)),
  };
}

type Item = { kind: string; name: string; from: string };
type Change = Item & { field: string; before: unknown; after: unknown };
// An inventory's items by what names them, each with the fields that can change.
function byName(found: Inventory): Map<string, { item: Item; fields: Record<string, unknown> }> {
  const versions = new Map(found.plugins.map((p) => [p.name, p.version]));
  const from = (scope: string, plugin: string | null) => (plugin === null ? scope : `plugin ${plugin}`);
  const rows: [Item, Record<string, unknown>][] = [
    ...Object.entries(found.host).map(([field, value]): [Item, Record<string, unknown>] => [{ kind: 'host', name: field, from: found.host.agent }, { value }]),
    ...found.plugins.map((p): [Item, Record<string, unknown>] => [{ kind: 'plugin', name: p.name, from: p.marketplace ?? p.scope }, { version: p.version, scope: p.scope, enabled: p.enabled }]),
    // A skill with its plugin's version changes with the plugin, which says so once.
    ...found.skills.map((s): [Item, Record<string, unknown>] => [{ kind: 'skill', name: s.name, from: from(s.source, s.plugin) }, { version: s.plugin !== null && versions.get(s.plugin) === s.version ? null : s.version }]),
    ...found.agents.map((a): [Item, Record<string, unknown>] => [{ kind: 'agent', name: a.name, from: from(a.source, a.plugin) }, {}]),
    ...found.hooks.map((h): [Item, Record<string, unknown>] => [{ kind: 'hook', name: h.event, from: from(h.source, h.plugin) }, { count: h.count }]),
    ...found.mcp_servers.map((s): [Item, Record<string, unknown>] => [{ kind: 'mcp server', name: s.name, from: from(s.scope, s.plugin) }, { transport: s.transport }]),
  ];
  return new Map(rows.map(([item, fields]) => [[item.kind, item.name, item.from].join('\0'), { item, fields }]));
}
// What b holds that a does not, the other way round, and the fields that differ.
function diff(a: Inventory, b: Inventory): { added: Item[]; removed: Item[]; changed: Change[] } {
  const [before, after] = [byName({ ...a, host: { ...a.host, agent: b.host.agent } }), byName(b)];
  const only = (one: typeof before, other: typeof before) => [...one].filter(([key]) => !other.has(key)).map(([, { item }]) => item);
  const agent: Change[] = a.host.agent === b.host.agent ? [] : [{ kind: 'host', name: 'agent', from: b.host.agent, field: 'value', before: a.host.agent, after: b.host.agent }];
  const changed = [...after].flatMap(([key, { item, fields }]) => Object.entries(fields).flatMap(([field, value]) => {
    const old = before.get(key);
    return old && old.fields[field] !== value ? [{ ...item, field, before: old.fields[field], after: value }] : [];
  }));
  return { added: only(after, before), removed: only(before, after), changed: [...agent, ...changed] };
}

const label = ({ kind, name, from }: Item) => `${kind} ${name} (${from})`;
function text(hash: string, found: Inventory): string {
  const { host } = found;
  const part = (title: string, rows: string[]) => (rows.length ? [`${title}:`, ...rows.map((r) => `  ${r}`)] : [`${title}: none`]);
  const from = (scope: string, plugin: string | null) => (plugin === null ? scope : `plugin ${plugin}`);
  return [
    `inventory ${hash}`,
    `${HOSTS[host.agent].name} ${host.version ?? 'of an unknown version'}, model ${host.model ?? 'unknown'}, effort ${host.effort ?? 'unknown'}`,
    ...part('Plugins', found.plugins.map((p) => `${p.name}${p.marketplace === null ? '' : `@${p.marketplace}`} ${p.version ?? 'without a version'} (${p.scope}${p.enabled ? '' : ', off'})`)),
    ...part('Skills', found.skills.map((s) => `${s.name}${s.version === null ? '' : ` ${s.version}`} (${from(s.source, s.plugin)})`)),
    ...part('Agents', found.agents.map((a) => `${a.name} (${from(a.source, a.plugin)})`)),
    ...part('Hooks', found.hooks.map((h) => `${h.event} x${h.count} (${from(h.source, h.plugin)})`)),
    ...part('MCP servers', found.mcp_servers.map((s) => `${s.name} ${s.transport ?? 'unknown transport'} (${from(s.scope, s.plugin)})`)),
    ...(found.unread.length ? [`Not read: ${found.unread.join(', ')}`] : []),
  ].join('\n');
}

function main([command, ...rest]: string[]) {
  if (command === 'show') {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { session: { type: 'string' }, job: { type: 'string' }, bench: { type: 'string' }, 'hash-projects': { type: 'boolean' }, json: { type: 'boolean' } } });
    const { session, job, bench } = values;
    if ([positionals[0], session, job, bench].filter((v) => v !== undefined).length > 1 || positionals.length > 1) throw new Refused('name one inventory: a hash, --session, --job or --bench');
    const hash = positionals[0]
      ?? (job !== undefined ? named(`job ${job}`, lines('watcher', 'tasks.jsonl').filter((l) => l['event'] === 'ended' && l['job'] === job))
        : bench !== undefined ? named(`bench run ${bench}`, lines('bench.jsonl').filter((l) => l['started'] === bench))
          : named(session === undefined ? 'session' : `session ${session}`, lines('sessions.jsonl').filter((l) => session === undefined || l['session'] === session)));
    const found = values['hash-projects'] ? hashed(load(hash)) : load(hash);
    console.log(values.json ? printableJson({ hash, ...found }, 2) : text(hash, found));
  } else if (command === 'diff') {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
    const [a, b] = positionals;
    if (a === undefined || b === undefined || positionals.length > 2) throw new Refused('diff takes the hashes of two inventories');
    const found = diff(load(a), load(b));
    if (values.json) return console.log(printableJson({ schema_version: 1, a, b, ...found }, 2));
    const out = [...found.added.map((i) => `+ ${label(i)}`), ...found.removed.map((i) => `- ${label(i)}`), ...found.changed.map((c) => `~ ${label(c)}: ${c.field === 'value' ? '' : `${c.field} `}${String(c.before ?? 'none')} -> ${String(c.after ?? 'none')}`)];
    console.log(out.length ? out.join('\n') : 'no difference');
  } else throw new Refused('usage: inventory.mts show | diff, see --help');
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { main(process.argv.slice(2)); } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
    console.error(`inventory: ${error.message}`);
    process.exitCode = 1;
  }
}
