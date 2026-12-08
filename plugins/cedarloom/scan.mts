// The usage scan: counts the tools, skills, subagents, tool errors and tokens in Claude Code transcripts and Codex session logs per agent, project, session and day.
// Usage: node scan.mts [--since 24h|7d|30d|all|<n>h|<n>d|<date>] [--project <name>] [--hash-projects] [--json] | --help
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { parseArgs } from 'node:util';
import { createZstdDecompress } from 'node:zlib';
import { hookSettings } from './skills/workflow/config.mts';

const HELP = `Usage scan: counts what Claude Code and Codex used, from the Claude Code transcripts in \${CLAUDE_CONFIG_DIR:-~/.claude}/projects
and the Codex session logs in \${CODEX_HOME:-~/.codex}/sessions.

node scan.mts [--since <period>] [--project <name>] [--hash-projects] [--json]
  --since          24h, 7d (default), 30d, all, <n>h, <n>d or a date such as 2026-11-01
  --project        only the projects whose folder name (for Codex: its working folder, each character outside A-Za-z0-9 a -)
                   contains <name> (any case), or whose label is <name>
  --hash-projects  label each project with a short hash of its folder name instead of the name
  --json           print the counts as JSON instead of the Markdown table of the top tools, skills and subagents
It reads transcripts and writes nothing. The output holds agents, names, counts, days, session ids, model names, project labels and token totals only.
It runs while the feature monitor is on in cedarloom.json.`;

const SCHEMA_VERSION = 2;
// Every key the output may hold; the output is checked against it before it is printed.
const ALLOWED = new Set(['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'usage', 'tokens', 'agent', 'project', 'session', 'day', 'kind', 'name', 'count', 'errors', 'model', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']);
const TOKENS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;
// A stored name is one word: never a path, a command or a sentence. Anything else is stored as `other`.
const NAME = /^[\w.:@-]{1,100}$/;
const name = (value: unknown) => (typeof value === 'string' && NAME.test(value) ? value : 'other');

type Agent = 'claude' | 'codex';
type Kind = 'tool' | 'skill' | 'subagent';
type Usage = { agent: Agent; project: string; session: string; day: string; kind: Kind; name: string; count: number; errors: number | null };
type Tokens = { agent: Agent; project: string; session: string; day: string; model: string } & Record<(typeof TOKENS)[number], number>;
type Block = { type?: unknown; id?: unknown; name?: unknown; input?: Record<string, unknown>; text?: unknown; tool_use_id?: unknown; is_error?: unknown };
type Codex = { type?: unknown; timestamp?: unknown; payload?: Record<string, any>; metadata?: { inherited_user_message?: unknown } };
type Line = { type?: unknown; timestamp?: unknown; isMeta?: unknown; sourceToolUseID?: unknown; message?: { id?: unknown; model?: unknown; content?: unknown; usage?: Record<string, unknown> } };

class Refused extends Error {}

// The lines of a file, read in chunks. node:readline would also split a line at a U+2028 or U+2029 inside a JSON string.
// A last line without its newline is still being written and is left out; a file removed or unreadable since the folder was listed ends early.
// A .zst file is decompressed on the way.
async function* lines(file: string) {
  let rest = '';
  const stream = file.endsWith('.zst') ? pipeline(createReadStream(file), createZstdDecompress(), () => {}) : createReadStream(file);
  try {
    for await (const chunk of stream.setEncoding('utf8')) {
      const parts = (chunk as string).split('\n');
      parts[0] = rest + parts[0];
      rest = parts.pop() ?? '';
      yield* parts;
    }
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
  }
}

function since(value: string) {
  if (value === 'all') return 0;
  const span = /^(\d+)([hd])$/.exec(value);
  const from = span ? Date.now() - Number(span[1]) * (span[2] === 'h' ? 3_600_000 : 86_400_000) : /^\d{4}-\d\d-\d\d/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(new Date(from).getTime())) throw new Refused(`--since takes 24h, 7d, 30d, all, <n>h, <n>d or a date such as 2026-11-01, not ${value}`);
  return from;
}

async function scan(args: string[]) {
  const { values } = parseArgs({ args, options: { since: { type: 'string', default: '7d' }, project: { type: 'string' }, 'hash-projects': { type: 'boolean' }, json: { type: 'boolean' } } });
  const from = since(values.since);
  const filter = values.project?.toLowerCase();
  const root = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'projects');
  const usage = new Map<string, Usage>();
  const tokens = new Map<string, Tokens>();
  // A resumed session's file repeats lines of the session it continues: each message and tool call counts once, for the first file in name order.
  const messages = new Set<string>();
  const calls = new Map<unknown, Usage[]>(); // tool_use id: the rows its error counts for
  let files = 0;
  let skipped = 0;
  const label = (folder: string) => (values['hash-projects'] ? createHash('sha256').update(folder).digest('hex').slice(0, 12) : folder);
  const kept = (folder: string, project: string) => !filter || folder.toLowerCase().includes(filter) || project === values.project;
  // errors is null, not recorded, while each use of the row came from a call whose agent records no error state.
  const bump = (agent: Agent, project: string, session: string, day: string, kind: Kind, n: string, recorded = true) => {
    const key = [agent, project, session, day, kind, n].join('\0');
    const row = usage.get(key) ?? { agent, project, session, day, kind, name: n, count: 0, errors: null };
    row.count++;
    if (recorded) row.errors ??= 0;
    usage.set(key, row);
    return row;
  };
  const spend = (agent: Agent, project: string, session: string, day: string, model: string, counts: Record<string, unknown>) => {
    const key = [agent, project, session, day, model].join('\0');
    const row = tokens.get(key) ?? { agent, project, session, day, model, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    for (const k of TOKENS) row[k] += Number(counts[k]) || 0;
    tokens.set(key, row);
  };

  let folders: string[] = [];
  try { folders = readdirSync(root).sort(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  for (const folder of folders) {
    const project = label(folder);
    if (!kept(folder, project)) continue;
    let entries: string[];
    try { entries = readdirSync(join(root, folder), { encoding: 'utf8', recursive: true }).sort(); } catch { continue; }
    for (const entry of entries) {
      const file = join(root, folder, entry);
      if (!entry.endsWith('.jsonl')) continue;
      try { if (statSync(file).mtimeMs < from) continue; } catch { continue; }
      files++;
      // A session's subagent transcripts lie under <session>/subagents/ and count for that session.
      const session = name(entry.split(sep)[0]?.replace(/\.jsonl$/, ''));
      let command: string | undefined;
      const use = (day: string, kind: Kind, n: string) => bump('claude', project, session, day, kind, n);
      for await (const text of lines(file)) {
        if (!text.trim()) continue;
        let line: Line;
        try { line = JSON.parse(text) as Line; } catch { skipped++; continue; }
        // Unknown records and fields are ignored: the transcript format is not a documented interface.
        const at = typeof line?.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
        if (!(at >= from)) continue;
        const day = new Date(at).toISOString().slice(0, 10);
        const message = line.message;
        const content = message?.content;
        const blocks = (Array.isArray(content) ? content : []).filter((b): b is Block => typeof b === 'object' && b !== null);
        if (line.type === 'assistant') {
          // Each content block of one message is its own line with the message's usage repeated: count the usage once.
          // A model that is no name, such as <synthetic> for an interrupted turn, used no tokens.
          const model = typeof message?.model === 'string' && NAME.test(message.model) ? message.model : undefined;
          const id = typeof message?.id === 'string' ? message.id : undefined;
          if (message?.usage && model && !(id && messages.has(id))) {
            if (id) messages.add(id);
            spend('claude', project, session, day, model, message.usage);
          }
          for (const block of blocks) {
            const call = typeof block.id === 'string' ? block.id : undefined;
            if (block.type !== 'tool_use' || (call && calls.has(call))) continue;
            const tool = name(block.name);
            const input = block.input ?? {};
            const rows = [use(day, 'tool', tool)];
            if (tool === 'Agent' || tool === 'Task') rows.push(use(day, 'subagent', name(input['subagent_type'] ?? 'general-purpose')));
            if (tool === 'Skill') rows.push(use(day, 'skill', name(input['skill'])));
            const path = input['file_path'];
            if (tool === 'Read' && typeof path === 'string' && basename(path) === 'SKILL.md') rows.push(use(day, 'skill', name(basename(dirname(path)))));
            if (call) calls.set(call, rows);
          }
        } else if (line.type === 'user') {
          for (const block of blocks) if (block.type === 'tool_result' && block.is_error === true) {
            for (const row of calls.get(block.tool_use_id) ?? []) row.errors = (row.errors ?? 0) + 1;
            if (calls.has(block.tool_use_id)) calls.set(block.tool_use_id, []);
          }
          for (const t of typeof content === 'string' ? [content] : blocks.map((b) => b.text)) {
            if (typeof t !== 'string') continue;
            const slash = /<command-name>\/?([^<]+)<\/command-name>/.exec(t);
            if (slash) command = slash[1];
            // A slash command is a skill when its skill text follows; a built-in command such as /clear has none.
            else if (command && line.isMeta === true && line.sourceToolUseID === undefined && t.startsWith('Base directory for this skill')) {
              use(day, 'skill', name(command));
              command = undefined;
            }
          }
        }
      }
    }
  }

  // Codex session logs: sessions/YYYY/MM/DD/rollout-*.jsonl, compressed to .jsonl.zst after some days. Read from Codex 0.174.0 logs.
  const codex = join(process.env['CODEX_HOME'] || join(homedir(), '.codex'), 'sessions');
  let logs: string[] = [];
  try { logs = readdirSync(codex, { encoding: 'utf8', recursive: true }).filter((entry) => /^rollout-.*\.jsonl(\.zst)?$/.test(basename(entry))).sort(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  for (const entry of logs) {
    const file = join(codex, entry);
    try { if (statSync(file).mtimeMs < from) continue; } catch { continue; }
    let use: ((day: string, kind: Kind, n: string, recorded?: boolean) => Usage) | undefined;
    let tally: ((day: string, counts: Record<string, unknown>) => void) | undefined;
    let model: string | undefined;
    let total: string | undefined;
    const calls = new Map<unknown, Usage[]>(); // call_id: the rows its error counts for
    for await (const text of lines(file)) {
      if (!text.trim()) continue;
      let line: Codex;
      try { line = JSON.parse(text) as Codex; } catch { skipped++; continue; }
      // Unknown records and fields are ignored: the session log format is not a documented interface.
      const p = line?.payload;
      if (!p || typeof p !== 'object') continue;
      // A subagent's log repeats its parent's session record and turn after its own record; the repeated records count in the parent's log.
      if (line.type === 'session_meta' && !use) {
        // The project is the working folder, spelled as Claude Code names its transcript folders; a subagent's log counts for its parent session.
        const folder = typeof p['cwd'] === 'string' && p['cwd'] ? p['cwd'].replace(/[^a-zA-Z0-9]/g, '-') : 'other';
        const project = label(folder);
        if (!kept(folder, project)) break;
        const session = name(p['source']?.subagent?.thread_spawn?.parent_thread_id ?? p['id']);
        use = (day, kind, n, recorded) => bump('codex', project, session, day, kind, n, recorded);
        tally = (day, counts) => spend('codex', project, session, day, model ?? 'other', counts);
        files++;
        continue;
      }
      if (!use || !tally) break; // a log that does not open with its session record is not one this reader knows
      if (line.type === 'session_meta' || line.metadata?.inherited_user_message === true) continue;
      if (line.type === 'turn_context' && typeof p['model'] === 'string') model = name(p['model']);
      // A token count repeated with an unchanged total is the same usage again.
      const last = line.type === 'event_msg' && p['type'] === 'token_count' ? p['info']?.last_token_usage : undefined;
      const now = p['info']?.total_token_usage === undefined ? undefined : JSON.stringify(p['info'].total_token_usage);
      const repeated = last && now !== undefined && now === total;
      if (last && now !== undefined) total = now;
      const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
      if (!(at >= from)) continue;
      const day = new Date(at).toISOString().slice(0, 10);
      if (last && !repeated) {
        // Codex's input tokens include the cached ones; Claude Code's do not.
        tally(day, { input_tokens: (Number(last.input_tokens) || 0) - (Number(last.cached_input_tokens) || 0), output_tokens: last.output_tokens, cache_creation_input_tokens: last.cache_write_input_tokens, cache_read_input_tokens: last.cached_input_tokens });
      }
      if (line.type !== 'response_item') continue;
      const call = typeof p['call_id'] === 'string' ? p['call_id'] : undefined;
      if (p['type'] === 'function_call' || p['type'] === 'custom_tool_call') {
        // Codex 0.174.0 records an error state only for a code mode script.
        const recorded = p['type'] === 'custom_tool_call';
        const input = typeof p['input'] === 'string' ? p['input'] : typeof p['arguments'] === 'string' ? p['arguments'] : '';
        // In code mode the model writes one script for the exec tool, which calls each tool as tools.<name>(...).
        const inner = p['name'] === 'exec' ? [...input.matchAll(/\btools\.([\w$]+)\s*\(/g)].map((m) => m[1]) : [];
        const rows = (inner.length ? inner : [p['name']]).map((tool) => use!(day, 'tool', name(tool), recorded));
        if (p['name'] === 'spawn_agent') rows.push(use(day, 'subagent', name(argument(input, 'agent_type') ?? 'default'), recorded));
        for (const m of input.matchAll(/([\w:@-][\w.:@-]*)\/SKILL\.md(?![\w.-])/g)) rows.push(use(day, 'skill', name(m[1]), recorded));
        if (call && recorded) calls.set(call, [...new Set(rows)]);
      } else if (p['type'] === 'custom_tool_call_output' && call) {
        if (failed(p['output'])) for (const row of calls.get(call) ?? []) row.errors = (row.errors ?? 0) + 1;
        calls.delete(call);
      } else if (p['type'] === 'message' && p['role'] === 'user' && Array.isArray(p['content'])) {
        // A skill the user names with $<skill> arrives as a <skill> block with its name.
        for (const part of p['content']) {
          const skill = typeof part?.text === 'string' ? /^<skill>\s*<name>([^<]*)<\/name>/.exec(part.text) : null;
          if (skill) use(day, 'skill', name(skill[1]));
        }
      }
    }
  }

  const sorted = <T,>(map: Map<string, T>) => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, row]) => row);
  const report = {
    schema_version: SCHEMA_VERSION,
    since: values.since === 'all' ? null : new Date(from).toISOString(),
    files,
    sessions: new Set([...usage.values(), ...tokens.values()].map((row) => `${row.project}\0${row.session}`)).size,
    skipped_lines: skipped,
    usage: sorted(usage),
    tokens: sorted(tokens),
  };
  check(report);
  console.log(values.json ? JSON.stringify(report, null, 2) : markdown(report));
}

// A field of a tool call's JSON arguments.
function argument(input: string, key: string): unknown {
  try { return (JSON.parse(input) as Record<string, unknown>)?.[key]; } catch { return undefined; }
}

// A Codex code mode output that failed: a script that failed, a tool promise it awaited that was rejected, or a command that exited non-zero.
function failed(output: unknown) {
  const texts = typeof output === 'string' ? [output] : Array.isArray(output) ? output.map((part) => part?.text) : [];
  return texts.some((text) => {
    if (typeof text !== 'string') return false;
    if (text.startsWith('Script failed')) return true;
    if (!/^[[{]/.test(text)) return false;
    let value: any;
    try { value = JSON.parse(text); } catch { return false; }
    return (Array.isArray(value) ? value : [value]).some((r) => r?.status === 'rejected' || [r?.exit_code, r?.value?.exit_code].some((code) => typeof code === 'number' && code !== 0));
  });
}

// The privacy contract in code: a key outside the allowlist stops the output.
function check(value: unknown): void {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`scan: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}

// The table of /report: the ten most used names of each kind, with their errors, summed from the JSON rows alone.
function markdown(report: { since: string | null; files: number; sessions: number; skipped_lines: number; usage: Usage[] }) {
  const scope = report.since ? `since ${report.since}` : 'all time';
  if (!report.usage.length) return `No tool, skill or subagent use in Claude Code transcripts or Codex session logs (${scope}).`;
  const totals = new Map<string, { kind: Kind; name: string; count: number; errors: number | null }>();
  for (const row of report.usage) {
    const total = totals.get(`${row.kind}\0${row.name}`) ?? { kind: row.kind, name: row.name, count: 0, errors: null };
    total.count += row.count;
    if (row.errors !== null) total.errors = (total.errors ?? 0) + row.errors;
    totals.set(`${row.kind}\0${row.name}`, total);
  }
  const lines = [`Claude Code and Codex usage (${scope}): ${report.sessions} sessions, ${report.files} transcript files and session logs, ${report.skipped_lines} unreadable lines skipped.`, '', '| Kind | Name | Uses | Errors |', '| --- | --- | --- | --- |'];
  for (const kind of ['tool', 'skill', 'subagent'] as const) {
    const top = [...totals.values()].filter((t) => t.kind === kind).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 10);
    for (const t of top) lines.push(`| ${kind} | ${t.name} | ${t.count} | ${t.errors ?? 'not recorded'} |`);
  }
  return lines.join('\n');
}

const args = process.argv.slice(2);
try {
  if (args.includes('--help')) console.log(HELP);
  else if (!hookSettings().features.monitor) throw new Refused('the feature monitor is off: turn it on in cedarloom.json with /cedarloom:setup');
  else await scan(args);
} catch (error) {
  if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
  console.error(`scan: ${error.message}`);
  process.exitCode = 1;
}
