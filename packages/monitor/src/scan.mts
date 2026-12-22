// The usage scan: counts the tools, skills, subagents, tool errors, repeated tool calls and tokens in the session transcripts of
// Claude Code, Codex and Antigravity per agent, repository, project, session and day.
// Usage: node scan.mts [--since 24h|7d|30d|all|<n>h|<n>d|<date>] [--agent claude|codex|antigravity] [--project <name>] [--worktree <path>] [--temp <path>] [--hash-projects] [--json] | --help
import { createHash } from 'node:crypto';
import { closeSync, constants, createReadStream, type Dirent, fstatSync, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { accountHash } from './account.mts';
import { ContextScan, contextMarkdown, resultChars, type ContextRows } from './context.mts';
import { hookSettings, USAGE_REPO, usageRepo } from '@cedarloom/config/config';
import { antigravityFolders, claudeProjects, codexSessions, stateFolder } from '@cedarloom/shared/state';

const HELP = `Usage scan: counts what your agents used, from the session transcripts of Claude Code in \${CLAUDE_CONFIG_DIR:-~/.claude}/projects,
each sandboxed job's private home and each cswap session profile's own projects folder, Codex in \${CODEX_HOME:-~/.codex}/sessions and Antigravity in ~/.gemini/antigravity-cli, both also in each job's private home.

node scan.mts [--since <period>] [--agent <agent>] [--project <name>] [--worktree <path>] [--temp <path>] [--hash-projects] [--json]
  --since          24h, 7d (default), 30d, all, <n>h, <n>d or a date such as 2026-11-01
  --agent          only the sessions of claude, codex or antigravity
  --project        only the sessions whose repository or folder name contains <name> (any case), or whose label is <name>
  --worktree       only the sessions whose working folder is <path>, as the watcher reads a worker's tokens
  --temp           also the sessions whose working folder is <path> or below it, on any agent, their rows marked as a reviewer's
  --hash-projects  label each repository and project with a short hash of its name instead of the name
  --json           print the counts as JSON instead of the Markdown table of the top tools, skills and subagents
It reads transcripts and sessions.jsonl of the CedarLoom state folder and writes nothing. The output holds agent names, names, counts,
days, last use times, session ids, model names, hashed account ids, repository and project labels, token totals and CI-watch times only, and with
monitor.context on token sums, call counts and rewrite causes per group and tool result sizes in characters.
It runs while monitor.scripts is on in the user config cedarloom.json, as it is by default.`;

const SCHEMA_VERSION = 12;
// Every key the output may hold; the output is checked against it before it is printed.
const ALLOWED = new Set(['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'usage', 'calls', 'tokens', 'agent', 'project', 'repo', 'session', 'day', 'kind', 'name', 'count', 'errors', 'repeats', 'ci_waits', 'last_used', 'model', 'account', 'subagent', 'subagent_type', 'reviewer', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'startup', 'cache_rewrites', 'tool_results', 'role', 'resend', 'flagged', 'cause', 'largest', 'total']);
const TOKENS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;
const AGENTS = ['claude', 'codex', 'antigravity'] as const;
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
// A stored name is one word: never a path, a command or a sentence. Anything else is stored as `other`.
const NAME = /^[\w.:@-]{1,100}$/;
const name = (value: unknown) => (typeof value === 'string' && NAME.test(value) ? value : 'other');
// Claude Code's project folder name for a path, so that a project has the same label on every agent.
const folderOf = (path: string) => path.replace(/[^a-zA-Z0-9]/g, '-');
// A command that watches CI: the workflow's wait-checks.mts, gh run watch and gh pr checks --watch, after variable assignments or
// timeout <duration>.
const CI_WATCH = /^(?:\w+=\S*\s+|timeout\s+\S+\s+)*(?:node\s.*\bwait-checks\.m[jt]s\b|gh\s+run\s+watch\b|gh\s+pr\s+checks\b.*\s--watch\b)/;
// Whether a shell call watches CI in the foreground: one of its commands, split at ; && || | & and newlines outside quotes, watches
// CI, and no lone & after its pipeline sends it to the background. Quoted text, such as an echo's, runs nothing.
function watchesCi(command: string): boolean {
  const parts = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/[;&|\n]/g, ' ')).split(/(&&|\|\||[;|\n]|(?<![<>])&(?!>))/);
  const background = (i: number): boolean => (parts[i + 1] === '|' ? background(i + 2) : parts[i + 1] === '&');
  return parts.some((p, i) => i % 2 === 0 && CI_WATCH.test(p.trim().replace(/^[({!]\s*/, '')) && !background(i));
}

type Agent = (typeof AGENTS)[number];
type Kind = 'tool' | 'skill' | 'subagent';
type Spent = Record<(typeof TOKENS)[number], number>;
type Usage = { agent: Agent; project: string; session: string; day: string; kind: Kind; name: string; count: number; errors: number; last_used: string; repeats?: number; ci_waits?: [string, string][] } & Spent;
type CallRow = { agent: Agent; repo: string | null; kind: Kind; name: string; count: number; errors: number; sessions: number; last_used: string } & Spent;
// subagent_type: the type a subagent's transcript names (Claude Code's agentType, Codex's agent_role), where it names one.
type Tokens = { agent: Agent; project: string; session: string; day: string; model: string; account: string | null; subagent: boolean; subagent_type?: string } & Spent;
// The counts of one session: a tool call's rows (call: the tool's, with its input), and the tokens of a model response.
type Counter = { bump: (time: string, kind: Kind, n: string) => Usage; call: (time: string, tool: string, input: string) => Usage; spend: (day: string, model: string, used: Spent, account?: string | null) => void };
type Block = { type?: unknown; id?: unknown; name?: unknown; input?: Record<string, unknown>; text?: unknown; tool_use_id?: unknown; is_error?: unknown };
type Line = { type?: unknown; timestamp?: unknown; cwd?: unknown; accountUuid?: unknown; isMeta?: unknown; isCompactSummary?: unknown; sourceToolUseID?: unknown; agentId?: unknown; toolUseResult?: unknown; message?: { id?: unknown; model?: unknown; content?: unknown; usage?: Record<string, unknown> } };
type CodexLine = { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; id?: unknown; role?: unknown; content?: unknown; cwd?: unknown; source?: { subagent?: { thread_spawn?: { parent_thread_id?: unknown; agent_role?: unknown } } }; name?: unknown; call_id?: unknown; input?: unknown; arguments?: unknown; output?: unknown; model?: unknown; effort?: unknown; response_id?: unknown; usage?: Record<string, unknown> } };
type Step = { type?: unknown; status?: unknown; created_at?: unknown; model?: unknown; tool_calls?: unknown; content?: unknown; input_tokens?: unknown; output_tokens?: unknown; cache_read_tokens?: unknown };
type Call = { name?: unknown; args?: { TypeName?: unknown; Path?: unknown } };
type Database = typeof import('node:sqlite').DatabaseSync;

const zero = (): Spent => ({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
const addSpent = (target: Spent, used: Spent) => { for (const k of TOKENS) target[k] += used[k]; };
// Splits an assistant turn's integer tokens across its tool calls; the remainder goes one token each to the first calls, so the sum matches.
const splitSpent = (rows: (Spent | null)[], used: Spent) => {
  const n = rows.length;
  if (n === 0) return;
  for (const k of TOKENS) {
    const base = Math.floor(used[k] / n);
    const rem = used[k] % n;
    for (let i = 0; i < n; i++) {
      const row = rows[i];
      if (row) row[k] += base + (i < rem ? 1 : 0);
    }
  }
};
const hasTokens = (used: Spent) => TOKENS.some((k) => used[k] > 0);

// A small JSON object file, such as the sibling metadata of a Claude Code subagent transcript (agent-<id>.meta.json), read through no link or FIFO.
function readObject(file: string): { toolUseId?: unknown; agentType?: unknown; worktree?: unknown } | undefined {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65_536) return undefined;
    const data = parsed(readFileSync(fd, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : undefined;
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    return undefined;
  } finally {
    closeSync(fd);
  }
}

class Refused extends Error {}

// The lines of a file, read in chunks. node:readline would also split a line at a U+2028 or U+2029 inside a JSON string.
// A last line without its newline is still being written and is left out; a file removed or unreadable since the folder was listed ends early.
// A worker writes its own transcripts: a link or anything but a regular file, such as a FIFO that would hang the read, gives no lines.
async function* lines(file: string) {
  let rest = '';
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    return;
  }
  if (!fstatSync(fd).isFile()) return closeSync(fd);
  try {
    for await (const chunk of createReadStream('', { fd, encoding: 'utf8' })) {
      const parts = (chunk as string).split('\n');
      parts[0] = rest + parts[0];
      rest = parts.pop() ?? '';
      yield* parts;
    }
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
  }
}

// The files below dir, as paths relative to it, through real folders only: a link a worker planted is never followed.
function files(dir: string, base = ''): string[] {
  let found: Dirent[];
  try { found = readdirSync(join(dir, base), { withFileTypes: true }); } catch { return []; }
  return found.flatMap((d) => (d.isDirectory() ? files(dir, join(base, d.name)) : d.isFile() ? [join(base, d.name)] : []));
}

// A folder's entries in name order; none when it does not exist.
function entries(folder: string, recursive: boolean) {
  try {
    return readdirSync(folder, { encoding: 'utf8', recursive }).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return [];
  }
}

function since(value: string) {
  if (value === 'all') return 0;
  const span = /^(\d+)([hd])$/.exec(value);
  const from = span ? Date.now() - Number(span[1]) * (span[2] === 'h' ? 3_600_000 : 86_400_000) : /^\d{4}-\d\d-\d\d/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(new Date(from).getTime())) throw new Refused(`--since takes 24h, 7d, 30d, all, <n>h, <n>d or a date such as 2026-11-01, not ${value}`);
  return from;
}

// node:sqlite, which Node.js 22 marks experimental with a warning when it loads; the scan only reads one value with it.
async function sqlite(): Promise<Database> {
  const { emitWarning } = process;
  process.emitWarning = (warning: string | Error, ...rest: unknown[]) => {
    if (!(rest[0] === 'ExperimentalWarning' && String(warning).includes('SQLite'))) (emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest);
  };
  try {
    return (await import('node:sqlite')).DatabaseSync;
  } finally {
    process.emitWarning = emitWarning;
  }
}

// The workspace folder of an Antigravity conversation: the string field of its metadata blob, a protobuf with no published schema,
// that starts with file:///, sliced by the length varint before it. Undefined when its database is missing or holds none.
function workspace(Sqlite: Database, file: string) {
  let data: unknown;
  try {
    const db = new Sqlite(file, { readOnly: true });
    try { data = db.prepare('select data from trajectory_metadata_blob').get()?.['data']; } finally { db.close(); }
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERR_SQLITE_ERROR') throw error;
    return undefined;
  }
  if (!(data instanceof Uint8Array)) return undefined;
  const bytes = Buffer.from(data);
  const at = bytes.indexOf('file:///');
  // A varint's last byte has the high bit clear and each byte before it the high bit set.
  if (at < 1 || bytes[at - 1]! & 0x80) return undefined;
  let start = at - 1;
  while (start > 0 && bytes[start - 1]! & 0x80) start--;
  let length = 0;
  for (let i = at - 1; i >= start; i--) length = length * 128 + (bytes[i]! & 0x7f);
  if (at + length > bytes.length) return undefined;
  try { return decodeURIComponent(bytes.subarray(at + 'file://'.length, at + length).toString('utf8')); } catch { return undefined; }
}

// A JSON value from a JSON text; undefined when it is none.
function parsed(text: unknown): unknown {
  try { return JSON.parse(String(text)); } catch { return undefined; }
}

// scores: count each tool's repeated calls (features.scores); context: measure what fills each session's context (monitor.context).
async function scan(args: string[], scores: boolean, context: boolean) {
  const { values } = parseArgs({ args, options: { since: { type: 'string', default: '7d' }, agent: { type: 'string' }, project: { type: 'string' }, worktree: { type: 'string' }, temp: { type: 'string' }, 'hash-projects': { type: 'boolean' }, json: { type: 'boolean' } } });
  if (values.agent !== undefined && !(AGENTS as readonly string[]).includes(values.agent)) throw new Refused(`--agent takes ${AGENTS.join(', ')}, not ${values.agent}`);
  const from = since(values.since);
  const filter = values.project?.toLowerCase();
  const wanted = (agent: Agent) => values.agent === undefined || values.agent === agent;
  // An agent whose transcripts are read: --agent's, and with --temp each, for its sessions below that folder.
  const scanned = (agent: Agent) => wanted(agent) || values.temp !== undefined;
  if (values.temp !== undefined && !isAbsolute(values.temp)) throw new Refused(`--temp takes an absolute path, not ${values.temp}`);
  // Resolved, so that a trailing separator or a .. names the same folder.
  const temp = values.temp === undefined ? undefined : resolve(values.temp);
  // --temp: a working folder that is the temporary folder or below it, where a worker runs its external reviewers.
  const below = (folder: unknown) => {
    if (temp === undefined || typeof folder !== 'string' || !isAbsolute(folder)) return false;
    const path = relative(temp, folder);
    return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
  };
  // A session skipped before its transcript is read, by its working folder as each agent names it: one of another --agent, or
  // another --worktree; a session below --temp is kept on any agent, since a worker runs a reviewer on another agent there.
  const skip = (agent: Agent, folder: unknown) => !below(folder) && (!wanted(agent) || (values.worktree !== undefined && folder !== values.worktree));
  const usage = new Map<string, Usage>();
  const tokens = new Map<string, Tokens>();
  // A resumed or forked session repeats records of the session it continues: each message and tool call counts once, for the first file in name order.
  const messages = new Set<string>();
  const calls = new Map<unknown, Usage[]>(); // tool call id: the rows its error counts for
  const inputs = new Map<string, Set<string>>(); // per agent and session: the hashes of its tool calls' tool and input
  // Claude Code's foreground calls that watch CI in a session's own transcript, by call id: the row they count for, their call and result times.
  const watches = new Map<string, { row: Usage; from: number; to?: number }>();
  let skipped = 0;
  const measured = context ? new ContextScan() : undefined;

  const recent = (file: string) => { try { return statSync(file).mtimeMs >= from; } catch { return false; } };
  const timeOf = (stamp: unknown) => {
    const at = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
    return at >= from ? new Date(at).toISOString() : undefined;
  };
  // The working folders of each session in the order they appear, and each transcript file's project folder and session.
  const cwds = new Map<string, string[]>();
  const note = (session: string, cwd: unknown) => {
    const seen = cwds.get(session) ?? cwds.set(session, []).get(session)!;
    if (typeof cwd === 'string' && isAbsolute(cwd) && seen.at(-1) !== cwd) seen.push(cwd);
  };
  const read: [folder: string, session: string][] = [];
  // subagent: the transcript is a subagent's, whose tokens count for its session in rows of their own, per type where it names one.
  const counter = (agent: Agent, project: string, session: string, subagent = false, type?: string): Counter => {
    const bump = (time: string, kind: Kind, n: string) => {
      const day = time.slice(0, 10);
      const key = [agent, project, session, day, kind, n].join('\0');
      const row = usage.get(key) ?? { agent, project, session, day, kind, name: n, count: 0, errors: 0, last_used: time, ...zero() };
      row.count++;
      if (time > row.last_used) row.last_used = time;
      usage.set(key, row);
      return row;
    };
    // A repeat: a call with the same tool and input as an earlier call of its session, counted from a hash held in memory only.
    // shortcut: a test rerun after an edit or a poll with the same input counts too; skip those once they dominate the counts.
    const seen = inputs.get(`${agent}\0${session}`) ?? inputs.set(`${agent}\0${session}`, new Set()).get(`${agent}\0${session}`)!;
    const call = (time: string, tool: string, input: string) => {
      const row = bump(time, 'tool', tool);
      if (!scores) return row;
      const hash = createHash('sha256').update(`${tool}\0${input}`).digest('hex');
      row.repeats = (row.repeats ?? 0) + Number(seen.has(hash));
      seen.add(hash);
      return row;
    };
    return { bump, call, spend: (day, model, used, account = null) => {
      const key = [agent, project, session, day, model, account, subagent, type].join('\0');
      const row = tokens.get(key) ?? { agent, project, session, day, model, account, subagent, ...(type === undefined ? {} : { subagent_type: type }), ...zero() };
      addSpent(row, used);
      tokens.set(key, row);
    } };
  };
  // A file's records; a line that is not JSON counts as skipped. Unknown records and fields are ignored: no agent documents its transcript format.
  async function* records(file: string): AsyncGenerator {
    for await (const text of lines(file)) {
      if (!text.trim()) continue;
      try { yield JSON.parse(text); } catch { skipped++; }
    }
  }

  // Claude Code: <projects>/<project folder>/<session>.jsonl in each projects folder (claudeProjects); a session's subagent
  // transcripts lie under <session>/subagents/ and count for that session, marked as a subagent's.
  const accounts = new Map<string, string>();
  const away = new Set<string>();
  const passed = new Set<string>(); // the sessions whose first working folder passed the check below
  const claudeSpawns = new Map<string, { file: string; session: string; row: Usage; from: number; to?: number }>();
  const claudeAgentRow = new Map<string, { file: string; session: string; row: Usage; from: number; to?: number }>();
  const claudeMetaTools = new Set<string>();
  // Each Claude Code tool call's tool, by call id, for the size of its result.
  const toolNames = new Map<string, string>();
  const claudeSubagents: { session: string; file: string; agentId: string | undefined; meta: { toolUseId?: unknown; agentType?: unknown } | undefined; firstTime: number | undefined; spent: Spent }[] = [];
  // The first working folder a transcript names, without counting its lines.
  const firstCwd = async (file: string) => {
    for await (const text of lines(file)) {
      const cwd = (parsed(text) as Line | undefined)?.cwd;
      if (typeof cwd === 'string') return cwd;
    }
    return undefined;
  };
  // Every Claude Code project folder starts with -, the name of the root folder.
  const tempPrefix = temp === undefined || folderOf(temp) === '-' ? '-' : `${folderOf(temp)}-`;
  // Every session counts, its working folder unchecked: no --worktree, and no other --agent.
  const any = values.worktree === undefined && wanted('claude');
  // A job's folder the worker made unreadable, or a link or file in it, is skipped: one job never stops the scan of the others.
  const [config, ...jobs] = claudeProjects();
  const listed = (root: string) => { try { return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return []; } };
  const folders = scanned('claude') ? [...entries(config, false).map((f) => [config, f] as const), ...jobs.flatMap((root) => listed(root).map((f) => [root, f] as const))] : [];
  for (const [claude, folder] of folders) {
    // A session below --temp has a folder named as the temporary folder or a longer name starting with it.
    const tempFolder = temp !== undefined && (folder === folderOf(temp) || folder.startsWith(tempPrefix));
    if (!tempFolder && (!wanted('claude') || (values.worktree !== undefined && folder !== folderOf(values.worktree)))) continue;
    for (const entry of files(join(claude, folder)).sort()) {
      const file = join(claude, folder, entry);
      if (!entry.endsWith('.jsonl') || !recent(file)) continue;
      const stem = entry.split(sep)[0]!.replace(/\.jsonl$/, '');
      const session = name(stem);
      const subagent = entry.includes(sep);
      if (away.has(session)) continue;
      // --worktree or --temp: the folder name stands for other paths too (job_a for job-a, tmp-r-x beside tmp-r), so the session's
      // first working folder decides. Its subagents' transcripts, read after it in name order, follow it; when the session's own
      // transcript is older than --since, its first working folder is read here, and a subagent's own decides when it names none.
      if (subagent && !any && !passed.has(session)) {
        const cwd = await firstCwd(join(claude, folder, `${stem}.jsonl`));
        if (cwd !== undefined) {
          if (skip('claude', cwd)) {
            away.add(session);
            continue;
          }
          note(session, cwd);
          passed.add(session);
        }
      }
      // A subagent's sibling meta file, written at its start, names its type.
      const meta = subagent ? readObject(`${file.slice(0, -'.jsonl'.length)}.meta.json`) : undefined;
      const count = counter('claude', folder, session, subagent, typeof meta?.agentType === 'string' ? name(meta.agentType) : undefined);
      // A subagent's role is its type; a session of a job's folder, in the state folder, is a worker's.
      const window = measured?.transcript('claude', folder, session, subagent ? (typeof meta?.agentType === 'string' ? name(meta.agentType) : 'subagent') : claude.startsWith(stateFolder() + sep) ? 'worker' : 'session');
      let command: string | undefined;
      let activeSkill: Usage | undefined;
      let unmatchedSkill: Usage | undefined;
      const pendingSkills = new Map<string, Usage>();
      let lastTurn: string | undefined;
      let anonTurn = 0;
      const turns = new Map<string, { used?: Spent; tools: (Usage | null)[] }>();
      const preCutoffCalls = new Set<string>();
      const subSpent = zero();
      let subAgentId = subagent ? /^agent-(.+)\.jsonl$/.exec(basename(entry))?.[1] : undefined;
      let subFirstTime: number | undefined;
      // The signed-in account its session-owner records name, as a hash, for the tokens after them; a subagent's transcript, which
      // names none, takes its session's, read first in name order.
      let account = accounts.get(session) ?? null;
      let checked = any || passed.has(session);
      for await (const line of records(file) as AsyncIterable<Line | null>) {
        if (!checked && typeof line?.cwd === 'string') {
          checked = true;
          if (skip('claude', line.cwd)) {
            away.add(session);
            break;
          }
          passed.add(session);
        }
        note(session, line?.cwd);
        if (typeof line?.accountUuid === 'string') accounts.set(session, (account = accountHash(line.accountUuid)));
        if (subagent && typeof line?.agentId === 'string' && !subAgentId) subAgentId = line.agentId;
        const time = timeOf(line?.timestamp);
        if (!line) continue;
        if (line.isCompactSummary === true) window?.compaction();
        const message = line.message;
        const content = message?.content;
        const blocks = (Array.isArray(content) ? content : []).filter((b): b is Block => typeof b === 'object' && b !== null);
        // Count pre-cutoff tool calls of a multi-line turn so a cutoff mid-turn preserves each remaining call's share.
        if (!time) {
          const rawId = line.type === 'assistant' && typeof message?.id === 'string' ? message.id : undefined;
          if (line.type === 'assistant' && message?.usage) window?.skip();
          if (rawId) {
            const turn = turns.get(rawId) ?? turns.set(rawId, { tools: [] }).get(rawId)!;
            for (const block of blocks) {
              const call = typeof block.id === 'string' ? block.id : undefined;
              if (block.type !== 'tool_use' || (call && (calls.has(call) || preCutoffCalls.has(call)))) continue;
              if (call) preCutoffCalls.add(call);
              turn.tools.push(null);
            }
          }
          continue;
        }
        const day = time.slice(0, 10);
        if (subagent && subFirstTime === undefined) subFirstTime = Date.parse(time);
        if (line.type === 'assistant') {
          const rawId = typeof message?.id === 'string' ? message.id : undefined;
          const turnId = rawId ?? `#${++anonTurn}`;
          if (lastTurn !== undefined && turnId !== lastTurn && unmatchedSkill !== undefined) {
            activeSkill = unmatchedSkill;
            unmatchedSkill = undefined;
          }
          lastTurn = turnId;
          const turn = turns.get(turnId) ?? turns.set(turnId, { tools: [] }).get(turnId)!;
          // Each content block of one message is its own line with the message's usage repeated: count the usage once.
          // A model that is no name, such as <synthetic> for an interrupted turn, used no tokens.
          const model = typeof message?.model === 'string' && NAME.test(message.model) ? message.model : undefined;
          if (message?.usage && model && rawId && messages.has(rawId) && !turns.get(rawId)?.used) window?.skip();
          if (message?.usage && model && !(rawId && messages.has(rawId))) {
            if (rawId) messages.add(rawId);
            const used = message.usage;
            const spent: Spent = { input_tokens: Number(used['input_tokens']) || 0, output_tokens: Number(used['output_tokens']) || 0, cache_creation_input_tokens: Number(used['cache_creation_input_tokens']) || 0, cache_read_input_tokens: Number(used['cache_read_input_tokens']) || 0 };
            count.spend(day, model, spent, account);
            const creation = used['cache_creation'] as { ephemeral_1h_input_tokens?: unknown } | undefined;
            window?.call(Date.parse(time), spent.input_tokens + spent.cache_creation_input_tokens + spent.cache_read_input_tokens, spent.cache_creation_input_tokens, model, Number(creation?.ephemeral_1h_input_tokens) > 0);
            turn.used = spent;
            if (subagent) addSpent(subSpent, spent);
            if (activeSkill) addSpent(activeSkill, spent);
          }
          for (const block of blocks) {
            const call = typeof block.id === 'string' ? block.id : undefined;
            if (block.type !== 'tool_use' || (call && calls.has(call))) continue;
            const tool = name(block.name);
            if (call) toolNames.set(call, tool);
            const input = block.input ?? {};
            const toolRow = count.call(time, tool, JSON.stringify(input));
            turn.tools.push(toolRow);
            const rows = [toolRow];
            if (tool === 'Agent' || tool === 'Task') {
              const subRow = count.bump(time, 'subagent', name(input['subagent_type'] ?? 'general-purpose'));
              rows.push(subRow);
              if (call) claudeSpawns.set(call, { file, session, row: subRow, from: Date.parse(time) });
            }
            if (tool === 'Skill') {
              const skillRow = count.bump(time, 'skill', name(input['skill']));
              rows.push(skillRow);
              if (call) pendingSkills.set(call, skillRow);
              else unmatchedSkill = skillRow;
            }
            const path = input['file_path'];
            if (tool === 'Read' && typeof path === 'string' && basename(path) === 'SKILL.md') {
              const skillRow = count.bump(time, 'skill', name(basename(dirname(path))));
              rows.push(skillRow);
              if (call) pendingSkills.set(call, skillRow);
              else unmatchedSkill = skillRow;
            }
            if (call) calls.set(call, rows);
            const command = input['command'];
            if (call && !subagent && tool === 'Bash' && input['run_in_background'] !== true && typeof command === 'string' && watchesCi(command) && Number.isFinite(Date.parse(String(line.timestamp)))) watches.set(call, { row: toolRow, from: Date.parse(String(line.timestamp)) });
          }
        } else if (line.type === 'user') {
          if (unmatchedSkill !== undefined) {
            activeSkill = unmatchedSkill;
            unmatchedSkill = undefined;
          }
          lastTurn = undefined;
          const resultAgent = line.toolUseResult && typeof line.toolUseResult === 'object' ? (line.toolUseResult as { agentId?: unknown }).agentId : undefined;
          const matchedSpawns: { file: string; session: string; row: Usage; from: number; to?: number }[] = [];
          for (const block of blocks) {
            if (typeof block.tool_use_id === 'string' && block.type === 'tool_result') {
              const tool = toolNames.get(block.tool_use_id);
              if (tool !== undefined) measured?.result('claude', folder, session, tool, resultChars((block as { content?: unknown }).content), block.tool_use_id);
              const watch = watches.get(block.tool_use_id);
              if (watch && Number.isFinite(Date.parse(String(line.timestamp)))) watch.to ??= Date.parse(String(line.timestamp));
              const spawn = claudeSpawns.get(block.tool_use_id);
              if (spawn) {
                spawn.to ??= Date.parse(time);
                matchedSpawns.push(spawn);
              }
              const pending = pendingSkills.get(block.tool_use_id);
              if (pending) {
                pendingSkills.delete(block.tool_use_id);
                if (block.is_error !== true) activeSkill = pending;
              }
            }
          }
          if (typeof resultAgent === 'string') {
            const bySource = typeof line.sourceToolUseID === 'string' ? claudeSpawns.get(line.sourceToolUseID) : undefined;
            const target = bySource ?? (matchedSpawns.length === 1 ? matchedSpawns[0] : undefined);
            if (target) claudeAgentRow.set(`${session}\0${resultAgent}`, target);
          }
          for (const block of blocks) if (block.type === 'tool_result' && block.is_error === true) {
            for (const row of calls.get(block.tool_use_id) ?? []) row.errors++;
            if (calls.has(block.tool_use_id)) calls.set(block.tool_use_id, []);
          }
          if (line.isMeta !== true && line.isCompactSummary !== true && !blocks.some((b) => b.type === 'tool_result')) activeSkill = undefined;
          for (const t of typeof content === 'string' ? [content] : blocks.map((b) => b.text)) {
            if (typeof t !== 'string') continue;
            const slash = /<command-name>\/?([^<]+)<\/command-name>/.exec(t);
            if (slash) command = slash[1];
            // A slash command is a skill when its skill text follows; a built-in command such as /clear has none.
            else if (command && line.isMeta === true && line.sourceToolUseID === undefined && t.startsWith('Base directory for this skill')) {
              activeSkill = count.bump(time, 'skill', name(command));
              command = undefined;
            }
          }
        }
      }
      if (!away.has(session)) {
        for (const { used, tools } of turns.values()) if (used && tools.length) splitSpent(tools, used);
        if (subagent) {
          if (typeof meta?.toolUseId === 'string') claudeMetaTools.add(meta.toolUseId);
          if (hasTokens(subSpent)) claudeSubagents.push({ session, file, agentId: subAgentId, meta, firstTime: subFirstTime, spent: subSpent });
        }
        read.push([folder, session]);
      }
    }
  }
  const matchedClaude = new Set(claudeAgentRow.values());
  for (const id of claudeMetaTools) {
    const spawn = claudeSpawns.get(id);
    if (spawn) matchedClaude.add(spawn);
  }
  const unresolvedClaude: typeof claudeSubagents = [];
  for (const sub of claudeSubagents) {
    const byAgent = sub.agentId ? claudeAgentRow.get(`${sub.session}\0${sub.agentId}`) : undefined;
    if (byAgent) {
      addSpent(byAgent.row, sub.spent);
      matchedClaude.add(byAgent);
      continue;
    }
    const byTool = typeof sub.meta?.toolUseId === 'string' ? claudeSpawns.get(sub.meta.toolUseId) : undefined;
    if (byTool) {
      addSpent(byTool.row, sub.spent);
      matchedClaude.add(byTool);
      continue;
    }
    unresolvedClaude.push(sub);
  }
  for (const sub of unresolvedClaude.toSorted((a, b) => (a.firstTime ?? Infinity) - (b.firstTime ?? Infinity))) {
    if (sub.firstTime === undefined) continue;
    const role = typeof sub.meta?.agentType === 'string' ? name(sub.meta.agentType) : undefined;
    const enclosing = [...claudeSpawns.values()].filter((s) => !matchedClaude.has(s) && s.session === sub.session && s.file !== sub.file && s.to !== undefined && (role === undefined || s.row.name === role) && s.from <= sub.firstTime! && sub.firstTime! <= s.to);
    if (enclosing.length === 1) {
      addSpent(enclosing[0]!.row, sub.spent);
      matchedClaude.add(enclosing[0]!);
    }
  }

  // A watch without its result still waits: it counts up to now.
  const now = Date.now();
  for (const { row, from, to } of watches.values()) (row.ci_waits ??= []).push([new Date(from).toISOString(), new Date(Math.max(from, to ?? now)).toISOString()]);

  // Codex: <sessions>/<year>/<month>/<day>/rollout-*.jsonl in each sessions folder (codexSessions), one per session, whose
  // session_meta record names its folder; a subagent's file names its parent thread and counts for that session, marked as a
  // subagent's. A job's folder is read through real folders only (files), as a worker writes it.
  const [codex, ...codexJobs] = codexSessions();
  const codexFiles = scanned('codex') ? [...entries(codex, true).map((e) => join(codex, e)), ...codexJobs.flatMap((root) => files(root).map((e) => join(root, e)))] : [];
  const codexSpawns: { session: string; role: string; row: Usage; from: number }[] = [];
  const codexSubagents: { session: string; role: string; firstTime: number | undefined; spent: Spent }[] = [];
  for (const file of codexFiles) {
    if (!file.endsWith('.jsonl') || !recent(file)) continue;
    let count: Counter | undefined;
    let sessionId = '';
    let isSubagent = false;
    let parentRole: string | undefined;
    let subFirstTime: number | undefined;
    const subSpent = zero();
    let pendingTools: Usage[] = [];
    let window: ReturnType<ContextScan['transcript']> | undefined;
    let effort = '';
    let codexFolder = 'other';
    // The skills credited in turn, the active one last: a failed load leaves it wherever it sits, so the latest load that has not failed is active.
    let skills: { call: string | undefined; row: Usage }[] = [];
    let pendingSkills: { call: string | undefined; row: Usage }[] = [];
    for await (const line of records(file) as AsyncIterable<CodexLine | null>) {
      const p = line?.payload;
      if (line?.type === 'session_meta' && !count) {
        if (skip('codex', p?.cwd)) break;
        const folder = typeof p?.cwd === 'string' && p.cwd ? folderOf(p.cwd) : 'other';
        codexFolder = folder;
        const spawn = p?.source?.subagent?.thread_spawn;
        const parent = spawn?.parent_thread_id;
        isSubagent = parent !== undefined;
        parentRole = typeof spawn?.agent_role === 'string' ? name(spawn.agent_role) : undefined;
        const metaTime = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
        if (isSubagent && Number.isFinite(metaTime)) subFirstTime = metaTime;
        sessionId = name(parent ?? p?.id);
        read.push([folder, sessionId]);
        note(sessionId, p?.cwd);
        count = counter('codex', folder, sessionId, isSubagent, isSubagent ? parentRole : undefined);
        window = measured?.transcript('codex', folder, sessionId, isSubagent ? (parentRole ?? 'subagent') : file.startsWith(codex + sep) ? 'session' : 'worker');
        continue;
      }
      if (line?.type === 'compacted') window?.compaction();
      // A turn's context names its reasoning effort, which changes the prompt as a model switch does.
      if (line?.type === 'turn_context' && typeof p?.effort === 'string') effort = p.effort;
      const time = timeOf(line?.timestamp);
      if (line?.type === 'token_usage_record' && !time) window?.skip();
      if (!count || !p || !time) continue;
      if (isSubagent && subFirstTime === undefined) subFirstTime = Date.parse(time);
      const day = time.slice(0, 10);
      if (line?.type === 'token_usage_record') {
        const turnTools = pendingTools;
        pendingTools = [];
        const loaded = pendingSkills.at(-1);
        pendingSkills = [];
        const model = typeof p.model === 'string' && NAME.test(p.model) ? p.model : undefined;
        const id = typeof p.response_id === 'string' ? p.response_id : undefined;
        if (p.usage && model && id && messages.has(id)) window?.skip();
        if (p.usage && model && !(id && messages.has(id))) {
          if (id) messages.add(id);
          // input_tokens holds the cache reads and writes, and output_tokens the reasoning tokens.
          const readTokens = Number(p.usage['cached_input_tokens']) || 0;
          const write = Number(p.usage['cache_write_input_tokens']) || 0;
          const spent: Spent = { input_tokens: Math.max(0, (Number(p.usage['input_tokens']) || 0) - readTokens - write), output_tokens: Number(p.usage['output_tokens']) || 0, cache_creation_input_tokens: write, cache_read_input_tokens: readTokens };
          count.spend(day, model, spent);
          // Codex writes its prompt cache by itself: the uncached input is what it wrote again.
          window?.call(Date.parse(time), Number(p.usage['input_tokens']) || 0, spent.input_tokens + spent.cache_creation_input_tokens, effort ? `${model} ${effort}` : model);
          if (isSubagent) addSpent(subSpent, spent);
          const active = skills.at(-1)?.row;
          if (active) addSpent(active, spent);
          if (turnTools.length) splitSpent(turnTools, spent);
        }
        if (loaded !== undefined) skills.push(loaded);
      } else if (line?.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
        const call = typeof p.call_id === 'string' && p.call_id ? p.call_id : undefined;
        if (call && calls.has(call)) continue;
        const tool = name(p.name);
        if (call) toolNames.set(call, tool);
        const input = String(p.input ?? p.arguments ?? '');
        const toolRow = count.call(time, tool, input);
        pendingTools.push(toolRow);
        const rows = [toolRow];
        if (tool === 'spawn_agent') {
          const role = name((parsed(p.arguments) as { agent_type?: unknown } | undefined)?.agent_type);
          const subRow = count.bump(time, 'subagent', role);
          rows.push(subRow);
          codexSpawns.push({ session: sessionId, role, row: subRow, from: Date.parse(time) });
        }
        // Codex reads a skill with a shell command or a script: each SKILL.md path in the call's input counts for its folder.
        for (const skill of new Set([...input.matchAll(/([^\s/'"`]+)\/SKILL\.md\b/g)].map((m) => m[1]))) {
          const skillRow = count.bump(time, 'skill', name(skill));
          rows.push(skillRow);
          pendingSkills.push({ call, row: skillRow });
        }
        if (call) calls.set(call, rows);
      } else if (line?.type === 'response_item' && p.type === 'message' && p.role === 'user') {
        // A skill the user names ($<skill>) arrives as a user message that opens with its name.
        const id = typeof p.id === 'string' ? p.id : undefined;
        if (id && messages.has(id)) continue;
        if (id) messages.add(id);
        pendingTools = [];
        let loaded: Usage | undefined;
        for (const part of Array.isArray(p.content) ? (p.content as { text?: unknown }[]) : []) {
          const skill = typeof part?.text === 'string' ? /^<skill>\s*<name>([^<]+)<\/name>/.exec(part.text)?.[1] : undefined;
          if (skill) loaded = count.bump(time, 'skill', name(skill));
        }
        skills = loaded ? [{ call: undefined, row: loaded }] : [];
        pendingSkills = [];
      } else if (line?.type === 'response_item' && (p.type === 'custom_tool_call_output' || p.type === 'function_call_output')) {
        // The exec tool, which runs every other tool from a script, reports one that threw as "Script failed"; a script that
        // outlasts its call reports it in the output of the wait call that collects it.
        const tool = typeof p.call_id === 'string' ? toolNames.get(p.call_id) : undefined;
        if (tool !== undefined) measured?.result('codex', codexFolder, sessionId, tool, resultChars(p.output), p.call_id as string);
        const first: unknown = Array.isArray(p.output) ? p.output[0] : undefined;
        const text = (first as { text?: unknown } | undefined)?.text;
        if (typeof text !== 'string' || !text.startsWith('Script failed')) continue;
        if (typeof p.call_id === 'string') {
          pendingSkills = pendingSkills.filter((s) => s.call !== p.call_id);
          skills = skills.filter((s) => s.call !== p.call_id);
        }
        for (const row of calls.get(p.call_id) ?? []) row.errors++;
        if (calls.has(p.call_id)) calls.set(p.call_id, []);
      }
    }
    if (isSubagent && parentRole && hasTokens(subSpent)) codexSubagents.push({ session: sessionId, role: parentRole, firstTime: subFirstTime, spent: subSpent });
  }
  const matchedCodex = new Set<(typeof codexSpawns)[number]>();
  for (const sub of codexSubagents.toSorted((a, b) => (a.firstTime ?? Infinity) - (b.firstTime ?? Infinity))) {
    if (sub.firstTime === undefined) continue;
    const eligible = codexSpawns.filter((s) => !matchedCodex.has(s) && s.session === sub.session && s.role === sub.role && s.from <= sub.firstTime!);
    if (!eligible.length) continue;
    const latestFrom = Math.max(...eligible.map((s) => s.from));
    const chosen = eligible.find((s) => s.from === latestFrom)!;
    addSpent(chosen.row, sub.spent);
    matchedCodex.add(chosen);
  }

  // Antigravity: brain/<conversation>/.system_generated/logs/transcript_full.jsonl, one per conversation, whose database in
  // conversations/ names its workspace. A subagent runs as a conversation of its own and counts as its own session, not marked as a subagent's.
  // In each Antigravity folder (antigravityFolders). A job's is read through real folders only (files), as a worker writes it, and its
  // workspace is the job's worktree, from the host's job record three folders up: the scan opens no database a worker wrote.
  const [agHome, ...agJobs] = antigravityFolders();
  const conversations: { root: string; id: string; job: boolean; worktree?: unknown }[] = !scanned('antigravity') ? [] : [
    ...entries(join(agHome, 'brain'), false).map((id) => ({ root: agHome, id, job: false })),
    ...agJobs.flatMap((root) => {
      const worktree = readObject(join(root, '..', '..', '..', 'job.json'))?.worktree;
      return files(root).sort().flatMap((path) => {
        const [top, id, ...rest] = path.split(sep);
        return top === 'brain' && id && rest.join('/') === '.system_generated/logs/transcript_full.jsonl' ? [{ root, id, job: true, worktree }] : [];
      });
    }),
  ];
  const Sqlite = conversations.some((c) => !c.job) ? await sqlite() : undefined;
  // By folder and conversation: a job's conversation never stands for the host's of the same id.
  const agTokens = new Map<string, { project: string; session: string; spent: Spent }>();
  const agSubLinks: { child: string; row: Usage }[] = [];
  const agWindows = new Map<string, ReturnType<ContextScan['transcript']> | undefined>();
  for (const { root, id, job, worktree } of conversations) {
    const file = join(root, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
    if (!recent(file)) continue;
    const folder = job ? (typeof worktree === 'string' ? worktree : undefined) : Sqlite && workspace(Sqlite, join(root, 'conversations', `${id}.db`));
    if (skip('antigravity', folder)) continue;
    const session = name(id);
    const project = folder === undefined ? 'other' : folderOf(folder);
    read.push([project, session]);
    note(session, folder);
    const count = counter('antigravity', project, session);
    const window = measured?.transcript('antigravity', project, session, job ? 'worker' : 'session');
    agWindows.set(`${root}\0${id}`, window);
    let model: string | undefined;
    let activeSkill: Usage | undefined;
    const convSpent = zero();
    // The steps after a model response are the results of its tool calls, in their order: per call the rows its error counts for.
    let open: { tool?: string; rows: Usage[]; subagent?: Usage | undefined; skill?: Usage | undefined }[] = [];
    for await (const step of records(file) as AsyncIterable<Step | null>) {
      const time = timeOf(step?.created_at);
      if (!time && step?.type === 'PLANNER_RESPONSE') window?.skip();
      if (step?.type === 'USER_INPUT') activeSkill = undefined;
      let spent: Spent | undefined;
      if (step?.type === 'PLANNER_RESPONSE' || step?.type === 'CHECKPOINT') {
        if (typeof step.model === 'string' && NAME.test(step.model)) model = step.model;
        // A checkpoint, a compaction, names no model: its tokens count for the model before it.
        if (time && model && step.input_tokens !== undefined) {
          spent = { input_tokens: Number(step.input_tokens) || 0, output_tokens: Number(step.output_tokens) || 0, cache_creation_input_tokens: 0, cache_read_input_tokens: Number(step.cache_read_tokens) || 0 };
          count.spend(time.slice(0, 10), model, spent);
          // Antigravity names no cache write, so its calls count for the startup context alone.
          if (step.type === 'PLANNER_RESPONSE') window?.call(Date.parse(time), spent.input_tokens + spent.cache_read_input_tokens, 0, model);
          else window?.compaction();
          addSpent(convSpent, spent);
          if (step.type === 'PLANNER_RESPONSE' && activeSkill) addSpent(activeSkill, spent);
        }
      }
      if (step?.type === 'PLANNER_RESPONSE') {
        const toolRows: Usage[] = [];
        open = (Array.isArray(step.tool_calls) ? (step.tool_calls as (Call | null)[]) : []).map((call) => {
          if (!time) return { rows: [] };
          const tool = name(call?.name);
          const path = call?.args?.Path;
          const toolRow = count.call(time, tool, JSON.stringify(call?.args ?? null));
          toolRows.push(toolRow);
          const rows = [toolRow];
          let subRow: Usage | undefined;
          let skillRow: Usage | undefined;
          if (tool === 'invoke_subagent') {
            subRow = count.bump(time, 'subagent', name(call?.args?.TypeName));
            rows.push(subRow);
          }
          if (tool === 'read_file' && typeof path === 'string' && basename(path) === 'SKILL.md') {
            skillRow = count.bump(time, 'skill', name(basename(dirname(path))));
            rows.push(skillRow);
          }
          return { tool, rows, subagent: subRow, skill: skillRow };
        });
        if (spent && toolRows.length) splitSpent(toolRows, spent);
      } else if (step?.type === 'GENERIC') {
        const item = open.shift();
        if (item?.tool !== undefined) measured?.result('antigravity', project, session, item.tool, resultChars(step.content));
        if (item) {
          if (step.status === 'ERROR') for (const row of item.rows) row.errors++;
          else if (item.skill) activeSkill = item.skill;
          if (item.subagent && typeof step.content === 'string') {
            const child = /"conversationId"\s*:\s*"([\w.:@-]{1,100})"/.exec(step.content)?.[1];
            if (child) agSubLinks.push({ child: `${root}\0${child}`, row: item.subagent });
          }
        }
      }
    }
    if (hasTokens(convSpent)) agTokens.set(`${root}\0${id}`, { project, session, spent: convSpent });
  }

  // A session's repository: its line in sessions.jsonl, else the one of its last working folder that is still a git work tree.
  const recorded = await sessionRepos();
  const repoOfFolder = new Map<string, string | null | undefined>();
  const repoOf = (session: string) => {
    if (recorded.has(session)) return recorded.get(session)!;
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
  for (const { child, row } of agSubLinks) {
    // A subagent's conversation takes its type as its role.
    agWindows.get(child)?.role(row.name);
    const found = agTokens.get(child);
    if (found && kept(found.project, repoOf(found.session))) addSpent(row, found.spent);
  }
  const sorted = <T extends Usage | Tokens>(map: Map<string, T>) => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([, { agent, project, ...row }]) => {
    const repo = repoOf(row.session);
    return kept(project, repo) ? [{ agent, project: shown(project), repo: repo === null ? null : shown(repo), ...row }] : [];
  });
  // A reviewer's session: its first working folder is below --temp.
  const marked = <T extends { session: string }>(row: T) => ({ ...row, reviewer: below(cwds.get(row.session)?.[0]) });
  const usageRows = sorted(usage).map(marked);
  const tokenRows = sorted(tokens).map(marked);
  // Per agent, repository, kind and name: call count, errors, distinct sessions, last use and attributed tokens.
  const callsMap = new Map<string, { row: CallRow; seen: Set<string> }>();
  for (const r of usageRows) {
    const key = [r.agent, r.repo ?? '', r.repo === null ? '0' : '1', r.kind, r.name].join('\0');
    let entry = callsMap.get(key);
    if (!entry) {
      entry = { row: { agent: r.agent, repo: r.repo, kind: r.kind, name: r.name, count: 0, errors: 0, sessions: 0, last_used: r.last_used, ...zero() }, seen: new Set() };
      callsMap.set(key, entry);
    }
    entry.row.count += r.count;
    entry.row.errors += r.errors;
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
  const report = {
    schema_version: SCHEMA_VERSION,
    since: values.since === 'all' ? null : new Date(from).toISOString(),
    files: read.filter(([folder, session]) => kept(folder, repoOf(session))).length,
    sessions: new Set([...usageRows, ...tokenRows].map((row) => `${row.agent}\0${row.project}\0${row.session}`)).size,
    skipped_lines: skipped,
    usage: usageRows,
    calls: callRows,
    tokens: tokenRows,
    ...contextRows,
  };
  check(report);
  console.log(values.json ? JSON.stringify(report, null, 2) : markdown(report));
}

// The repository of each session the SessionStart hook recorded in sessions.jsonl of the state folder; the last line of a session wins,
// and a line whose session or repository is no name is skipped.
async function sessionRepos() {
  const repos = new Map<string, string>();
  for await (const text of lines(join(stateFolder(), 'sessions.jsonl'))) {
    const line = parsed(text) as { session?: unknown; repo?: unknown } | undefined;
    if (typeof line?.session === 'string' && NAME.test(line.session) && typeof line.repo === 'string' && USAGE_REPO.test(line.repo)) repos.set(line.session, line.repo.toLowerCase());
  }
  return repos;
}

// The privacy contract in code: a key outside the allowlist stops the output.
function check(value: unknown): void {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`scan: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}

// The table of cedarloom report: the ten most used names of each kind, with their agent and errors, summed from the JSON rows alone.
function markdown(report: { since: string | null; files: number; sessions: number; skipped_lines: number; usage: Usage[] } & Partial<ContextRows>) {
  const scope = report.since ? `since ${report.since}` : 'all time';
  if (!report.usage.length) return `No tool, skill or subagent use in Claude Code, Codex or Antigravity transcripts (${scope}).`;
  const totals = new Map<string, { agent: Agent; kind: Kind; name: string; count: number; errors: number }>();
  for (const row of report.usage) {
    const key = `${row.agent}\0${row.kind}\0${row.name}`;
    const total = totals.get(key) ?? { agent: row.agent, kind: row.kind, name: row.name, count: 0, errors: 0 };
    total.count += row.count;
    total.errors += row.errors;
    totals.set(key, total);
  }
  const lines = [`Agent usage (${scope}): ${report.sessions} sessions, ${report.files} transcript files, ${report.skipped_lines} unreadable lines skipped.`, '', '| Kind | Name | Agent | Uses | Errors |', '| --- | --- | --- | --- | --- |'];
  for (const kind of ['tool', 'skill', 'subagent'] as const) {
    const top = [...totals.values()].filter((t) => t.kind === kind).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.agent < b.agent ? -1 : 1)).slice(0, 10);
    for (const t of top) lines.push(`| ${kind} | ${t.name} | ${AGENT_NAMES[t.agent]} | ${t.count} | ${t.errors} |`);
  }
  if (report.startup && report.cache_rewrites && report.tool_results) lines.push(...contextMarkdown({ startup: report.startup, cache_rewrites: report.cache_rewrites, tool_results: report.tool_results }, (agent) => AGENT_NAMES[agent as Agent]));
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
  if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
  console.error(`scan: ${error.message}`);
  process.exitCode = 1;
}
