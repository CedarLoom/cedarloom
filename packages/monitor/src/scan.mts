// The usage scan: counts the tools, skills, subagents, tool errors, repeated tool calls and tokens in the session transcripts of
// Claude Code, Codex, Antigravity and OpenCode per agent, repository, project, session and day, with their time and, with --ccusage,
// their cost. READERS holds one reader per host (scan/).
// Usage: node scan.mts [--since 24h|7d|30d|all|<n>h|<n>d|<date>] [--agent claude|codex|antigravity|opencode] [--project <name>] [--worktree <path>] [--temp <path>] [--by <group>] [--ccusage <file>] [--spans] [--hash-projects] [--json] | --help
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { contextMarkdown, type ContextRows } from './context.mts';
import { prices, sessionCosts } from './cost.mts';
import { hookSettings, USAGE_REPO, usageRepo } from '@cedarloom/config/config';
import { skippedProfiles, stateFolder } from '@cedarloom/shared/state';
import { HASH, type Inventory, load } from './inventory.mts';
import { antigravity } from './scan/antigravity.mts';
import { claude } from './scan/claude.mts';
import { codex } from './scan/codex.mts';
import { lines, parsed } from './scan/files.mts';
import { type By, type Group, GROUPS, groupsOf, pluginOf, serverOf } from './scan/groups.mts';
import { opencode } from './scan/opencode.mts';
import { telemetry } from './scan/otel.mts';
import { addSpent, type CallRow, type Kind, NAME, type Reader, scanOf, sumOf, type Tokens, type Usage, zero } from './scan/usage.mts';

const HELP = `Usage scan: counts what your agents used, from the session transcripts of Claude Code in \${CLAUDE_CONFIG_DIR:-~/.claude}/projects,
each sandboxed job's private home and the projects folder of each session profile your accounts provider named, Codex in \${CODEX_HOME:-~/.codex}/sessions and Antigravity in ~/.gemini/antigravity-cli, both also in each job's private home, and OpenCode in
\${XDG_DATA_HOME:-~/.local/share}/opencode.

node scan.mts [--since <period>] [--agent <agent>] [--project <name>] [--worktree <path>] [--temp <path>] [--by <group>] [--ccusage <file>] [--spans] [--hash-projects] [--json]
  --since          24h, 7d (default), 30d, all, <n>h, <n>d or a date such as 2026-11-01
  --agent          only the sessions of claude, codex, antigravity or opencode
  --project        only the sessions whose repository or folder name contains <name> (any case), or whose label is <name>
  --worktree       only the sessions whose working folder is <path>, as the watcher reads a worker's tokens
  --temp           also the sessions whose working folder is <path> or below it, on any agent, their rows marked as a reviewer's
  --by             the tokens, time and cost per plugin, skill, subagent, mcp (server), model, account or inventory in place of the table
  --ccusage        the ccusage script that prices the sessions, which cedarloom report names; empty: it is not installed
  --spans          with --json, each tool call's start and end as spans, so calls that ran side by side can be counted once
  --hash-projects  label each repository and project with a short hash of its name instead of the name
  --json           print the counts as JSON instead of the Markdown table of the top tools, skills and subagents
It reads transcripts, and sessions.jsonl, the inventories and the telemetry of the CedarLoom state folder and writes nothing. The output holds agent, plugin and MCP
server names, names, counts, days, last use times, durations, costs in US dollars, session ids, inventory hashes, model names, hashed account ids, repository and project labels, token totals and CI-watch times only, and with
monitor.context on token sums, call counts and rewrite causes per group and tool result sizes in characters.
It runs while monitor.scripts is on in the user config cedarloom.json, as it is by default.`;

const SCHEMA_VERSION = 15;
// Every key the output may hold; the output is checked against it before it is printed.
const ALLOWED = new Set(['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'skipped_folders', 'usage', 'calls', 'tokens', 'agent', 'project', 'repo', 'session', 'day', 'kind', 'name', 'count', 'errors', 'repeats', 'ci_waits', 'spans', 'last_used', 'model', 'account', 'subagent', 'subagent_type', 'reviewer', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'startup', 'cache_rewrites', 'tool_results', 'role', 'resend', 'flagged', 'cause', 'largest', 'total', 'inventories', 'inventory', 'wall_ms', 'plugin', 'mcp_server', 'cost_usd', 'estimated', 'groups', 'unpriced_tokens', 'telemetry', 'requests', 'request_ms', 'hooks', 'hook_ms', 'plugins']);
const READERS: Reader[] = [claude, codex, antigravity, opencode];
const NAMES = new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(READERS.map((reader) => HOSTS[reader.agent].name));
const AGENTS: string[] = READERS.map((reader) => reader.agent);

class Refused extends Error {}

function since(value: string) {
  if (value === 'all') return 0;
  const span = /^(\d+)([hd])$/.exec(value);
  const from = span ? Date.now() - Number(span[1]) * (span[2] === 'h' ? 3_600_000 : 86_400_000) : /^\d{4}-\d\d-\d\d/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(new Date(from).getTime())) throw new Refused(`--since takes 24h, 7d, 30d, all, <n>h, <n>d or a date such as 2026-11-01, not ${value}`);
  return from;
}

// scores: count each tool's repeated calls (features.scores); context: measure what fills each session's context (monitor.context).
async function scan(args: string[], scores: boolean, context: boolean) {
  const { values } = parseArgs({ args, options: { since: { type: 'string', default: '7d' }, agent: { type: 'string' }, project: { type: 'string' }, worktree: { type: 'string' }, temp: { type: 'string' }, by: { type: 'string' }, ccusage: { type: 'string' }, spans: { type: 'boolean' }, 'hash-projects': { type: 'boolean' }, json: { type: 'boolean' } } });
  if (values.agent !== undefined && !AGENTS.includes(values.agent)) throw new Refused(`--agent takes ${AGENTS.join(', ')}, not ${values.agent}`);
  if (values.by !== undefined && !(GROUPS as readonly string[]).includes(values.by)) throw new Refused(`--by takes ${GROUPS.join(', ')}, not ${values.by}`);
  const from = since(values.since);
  const filter = values.project?.toLowerCase();
  if (values.temp !== undefined && !isAbsolute(values.temp)) throw new Refused(`--temp takes an absolute path, not ${values.temp}`);
  const scanned = scanOf({ agent: values.agent, worktree: values.worktree, temp: values.temp, from, scores, context, spans: values.spans });
  const { usage, tokens, cwds, below, measured } = scanned;
  // An agent whose transcripts are read: --agent's, and with --temp each, for its sessions below that folder.
  for (const reader of READERS) if (scanned.wanted(reader.agent) || values.temp !== undefined) await reader.read(scanned);
  const told = await telemetry(scanned);

  // A session's repository: its line in sessions.jsonl, else the one of its last working folder that is still a git work tree.
  const recorded = await recordedSessions();
  const repoOfFolder = new Map<string, string | null | undefined>();
  const repoOf = (session: string) => {
    if (recorded.repos.has(session)) return recorded.repos.get(session)!;
    for (const cwd of (cwds.get(session) ?? []).toReversed()) {
      if (!repoOfFolder.has(cwd)) repoOfFolder.set(cwd, usageRepo(cwd));
      const repo = repoOfFolder.get(cwd);
      if (repo !== undefined) return repo;
    }
    return null;
  };
  const shown = (text: string) => (values['hash-projects'] ? createHash('sha256').update(text).digest('hex').slice(0, 12) : text);
  // --project keeps a session whose repository or folder name contains the text, or whose label is the text.
  const kept = (folder: string, repo: string | null) => !filter || [folder, repo].some((n) => n !== null && (n.toLowerCase().includes(filter) || shown(n) === values.project));
  for (const finish of scanned.finish) finish((project, session) => kept(project, repoOf(session)));
  const sorted = <T extends Usage | Tokens>(map: Map<string, T>) => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([, { agent, project, ...row }]) => {
    const repo = repoOf(row.session);
    return kept(project, repo) ? [{ agent, project: shown(project), repo: repo === null ? null : shown(repo), ...row }] : [];
  });
  // A reviewer's session: its first working folder is below --temp.
  const marked = <T extends { session: string }>(row: T) => ({ ...row, reviewer: below(cwds.get(row.session)?.[0]) });
  const used = sorted(usage).map(marked);
  const spent = sorted(tokens).map(marked);
  // What was active in a session, for the plugin of an item its name does not tell; undefined where none was recorded or it is gone.
  const setups = new Map<string, Inventory | undefined>();
  const setupOf = (session: string) => {
    const hash = recorded.inventories.get(session);
    if (hash === undefined) return undefined;
    if (!setups.has(hash)) try { setups.set(hash, load(hash)); } catch { setups.set(hash, undefined); }
    return setups.get(hash);
  };
  // Each row's cost: its tokens per model at what the session's cost on that model comes to per token.
  const costs = values.ccusage === undefined ? undefined : sessionCosts(values.ccusage, new Set(spent.map((r) => r.agent)), from);
  const priced = costs && prices(costs);
  const price = (row: { agent: Agent; session: string }, model: string) => priced?.(row.agent, scanned.parts.get(`${row.agent}\0${row.session}`) ?? [row.session], model) ?? null;
  const usageRows = used.map(({ by, usd, ...row }) => {
    let cost: number | null = usd ?? 0;
    if (usd === undefined) for (const [model, n] of by) {
      const found = price(row, model);
      cost = found && cost !== null ? cost + found.rate * n : null;
    }
    const setup = setupOf(row.session), server = row.kind === 'tool' ? serverOf(row.agent, row.name, setup) : null;
    return { ...row, plugin: pluginOf(row.agent, row.kind, row.name, setup), ...(server === null ? {} : { mcp_server: server }), cost_usd: usd !== undefined || costs?.sessions[row.agent] ? cost : null, estimated: usd === undefined };
  });
  const tokenRows = spent.map(({ usd, ...row }) => {
    if (usd !== undefined) return { ...row, cost_usd: usd, estimated: false };
    const found = price(row, row.model);
    return { ...row, cost_usd: found && found.rate * sumOf(row), estimated: !found?.own };
  });
  const unpriced = new Set(tokenRows.filter((r) => r.cost_usd === null && sumOf(r) > 0 && costs?.sessions[r.agent]).map((r) => r.model));
  const without = [...costs?.failed ?? [], ...(unpriced.size ? [`ccusage has no price for ${[...unpriced].sort().join(', ')}`] : [])];
  if (without.length) console.error(`scan: some costs are left out: ${without.join('; ')}`);
  const keptCells = scanned.cells.filter((c) => kept(c.project, repoOf(c.session)));
  const groups = values.by === undefined ? undefined : groupsOf(values.by as By, keptCells, used, { setupOf, inventoryOf: (session) => recorded.inventories.get(session) ?? null, price });
  // Per agent, repository, kind and name: call count, errors, distinct sessions, last use and attributed tokens.
  const callsMap = new Map<string, { row: CallRow; seen: Set<string> }>();
  for (const r of usageRows) {
    const key = [r.agent, r.repo ?? '', r.repo === null ? '0' : '1', r.kind, r.name].join('\0');
    let entry = callsMap.get(key);
    if (!entry) {
      entry = { row: { agent: r.agent, repo: r.repo, kind: r.kind, name: r.name, count: 0, errors: 0, sessions: 0, last_used: r.last_used, wall_ms: 0, plugin: null, cost_usd: 0, estimated: true, ...zero() }, seen: new Set() };
      callsMap.set(key, entry);
    }
    entry.row.count += r.count;
    entry.row.errors += r.errors;
    entry.row.wall_ms += r.wall_ms;
    // Another session's inventory may name what the first one's does not.
    entry.row.plugin ??= r.plugin;
    if (r.mcp_server !== undefined) entry.row.mcp_server ??= r.mcp_server;
    entry.row.cost_usd = entry.row.cost_usd === null || r.cost_usd === null ? null : entry.row.cost_usd + r.cost_usd;
    entry.seen.add(`${r.agent}\0${r.project}\0${r.session}`);
    entry.row.sessions = entry.seen.size;
    if (r.last_used > entry.row.last_used) entry.row.last_used = r.last_used;
    addSpent(entry.row, r);
  }
  const callRows = [...callsMap].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, { row }]) => row);
  // The CI watches of each session, for the cache rewrites a CI wait caused.
  const waits = new Map<string, [number, number][]>();
  for (const row of usage.values()) for (const [a, b] of row.ci_waits ?? []) (waits.get(row.session) ?? waits.set(row.session, []).get(row.session)!).push([Date.parse(a), Date.parse(b)]);
  const contextRows = measured?.rows((project, session) => {
    const repo = repoOf(session);
    return kept(project, repo) ? { project: shown(project), repo: repo === null ? null : shown(repo) } : null;
  }, (t) => ((t.role === 'session' || t.role === 'worker') && below(cwds.get(t.session)?.[0]) ? 'reviewer' : t.role), (session) => waits.get(session) ?? []);
  const counted = new Set([...usageRows, ...tokenRows].map((row) => row.session));
  // What the telemetry of a counted session says of it.
  const telemetryRows = told.flatMap(({ agent, session, ...sums }) => {
    const row = tokenRows.find((r) => r.agent === agent && r.session === session);
    return row ? [{ agent, project: row.project, repo: row.repo, session, ...sums }] : [];
  });
  const report = {
    schema_version: SCHEMA_VERSION,
    since: values.since === 'all' ? null : new Date(from).toISOString(),
    files: scanned.read.filter(([folder, session]) => kept(folder, repoOf(session))).length,
    sessions: new Set([...usageRows, ...tokenRows].map((row) => `${row.agent}\0${row.project}\0${row.session}`)).size,
    skipped_lines: scanned.skipped,
    skipped_folders: scanned.wanted('claude') ? skippedProfiles() : [],
    usage: usageRows,
    calls: callRows,
    tokens: tokenRows,
    inventories: [...recorded.inventories].filter(([session]) => counted.has(session)).map(([session, inventory]) => ({ session, inventory })),
    ...(groups ? { groups } : {}),
    ...(telemetryRows.length ? { telemetry: telemetryRows } : {}),
    ...contextRows,
  };
  check(report);
  console.log(values.json ? JSON.stringify(report, null, 2) : groups ? groupTable(values.by as By, report.since, groups) : markdown(report));
}

// The repository and the inventory hash of each session the SessionStart hook recorded in sessions.jsonl of the state folder; the last
// line of a session wins, and a value that is no name or hash is skipped.
async function recordedSessions() {
  const repos = new Map<string, string>();
  const inventories = new Map<string, string>();
  for await (const text of lines(join(stateFolder(), 'sessions.jsonl'))) {
    const line = parsed(text) as { session?: unknown; repo?: unknown; inventory?: unknown } | undefined;
    if (typeof line?.session !== 'string' || !NAME.test(line.session)) continue;
    if (typeof line.inventory === 'string' && HASH.test(line.inventory)) inventories.set(line.session, line.inventory);
    if (typeof line.repo === 'string' && USAGE_REPO.test(line.repo)) repos.set(line.session, line.repo.toLowerCase());
  }
  return { repos, inventories };
}

// The privacy contract in code: a key outside the allowlist stops the output.
function check(value: unknown): void {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`scan: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}

const time = (ms: number | null) => (ms === null ? '-' : ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
const dollars = (usd: number | null) => (usd === null ? '-' : `$${usd.toFixed(2)}`);

// The table of cedarloom report --by: a row per group, and one for the tokens of none.
function groupTable(by: By, from: string | null, groups: Group[]) {
  const partly = groups.some((g) => g.cost_usd !== null && g.unpriced_tokens > 0);
  return [
    `Tokens, time and cost per ${by === 'mcp' ? 'MCP server' : by} (${from ? `since ${from}` : 'all time'}). Costs are estimates from public list prices, not a bill.`, '',
    '| Name | Input | Output | Cache write | Cache read | Time | Cost |', '| --- | --- | --- | --- | --- | --- | --- |',
    ...groups.map((g) => `| ${g.name ?? '(none)'} | ${g.input_tokens} | ${g.output_tokens} | ${g.cache_creation_input_tokens} | ${g.cache_read_input_tokens} | ${time(g.wall_ms)} | ${dollars(g.cost_usd)}${g.cost_usd !== null && g.unpriced_tokens > 0 ? ' +' : ''} |`),
    ...(partly ? ['', '+ the cost leaves out tokens of a model without a price.'] : []),
  ].join('\n');
}

// The table of cedarloom report: the ten most used names of each kind, with their agent, errors, time and cost, summed from the JSON rows alone.
function markdown(report: { since: string | null; files: number; sessions: number; skipped_lines: number; skipped_folders: string[]; usage: (Omit<Usage, 'by'> & { cost_usd: number | null })[] } & Partial<ContextRows>) {
  const scope = report.since ? `since ${report.since}` : 'all time';
  const folders = report.skipped_folders.length ? ` Session profile folders skipped: ${report.skipped_folders.length} (${[...new Set(report.skipped_folders)].join(', ')}).` : '';
  if (!report.usage.length) return `No tool, skill or subagent use in ${NAMES} transcripts (${scope}).${folders}`;
  const totals = new Map<string, { agent: Agent; kind: Kind; name: string; count: number; errors: number; wall_ms: number; cost_usd: number | null }>();
  for (const row of report.usage) {
    const key = `${row.agent}\0${row.kind}\0${row.name}`;
    const total = totals.get(key) ?? { agent: row.agent, kind: row.kind, name: row.name, count: 0, errors: 0, wall_ms: 0, cost_usd: 0 };
    total.count += row.count;
    total.errors += row.errors;
    total.wall_ms += row.wall_ms;
    total.cost_usd = total.cost_usd === null || row.cost_usd === null ? null : total.cost_usd + row.cost_usd;
    totals.set(key, total);
  }
  const lines = [`Agent usage (${scope}): ${report.sessions} sessions, ${report.files} transcript files, ${report.skipped_lines} unreadable lines skipped.${folders}`, '', '| Kind | Name | Agent | Uses | Errors | Time | Cost |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const kind of ['tool', 'skill', 'subagent'] as const) {
    const top = [...totals.values()].filter((t) => t.kind === kind).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.agent < b.agent ? -1 : 1)).slice(0, 10);
    for (const t of top) lines.push(`| ${kind} | ${t.name} | ${HOSTS[t.agent].name} | ${t.count} | ${t.errors} | ${time(t.wall_ms)} | ${dollars(t.cost_usd)} |`);
  }
  if (report.startup && report.cache_rewrites && report.tool_results) lines.push(...contextMarkdown({ startup: report.startup, cache_rewrites: report.cache_rewrites, tool_results: report.tool_results }, (agent) => HOSTS[agent as Agent].name));
  return lines.join('\n');
}

const args = process.argv.slice(2);
try {
  if (args.includes('--help')) console.log(HELP);
  else {
    const { features, monitor, error } = hookSettings();
    // A config that cannot be resolved runs no scan, as the monitor hook records no session then.
    if (error !== undefined) throw new Refused(`the config could not be resolved: ${error.split('\n')[0]}`);
    if (!monitor.scripts) throw new Refused('monitor.scripts is off: turn it on with cedarloom config set monitor.scripts true');
    await scan(args, features.scores, monitor.context);
  }
} catch (error) {
  const { code, syscall, path, message } = error as NodeJS.ErrnoException;
  const unread = syscall !== undefined && path !== undefined;
  if (!unread && !(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
  // The path on a line of its own: the watcher logs the first line, and a session profile's folder can hold an address.
  console.error(`scan: ${unread ? `a file or folder of the sessions could not be read (${code}, ${syscall}):\n${path}` : message}`);
  process.exitCode = 1;
}
