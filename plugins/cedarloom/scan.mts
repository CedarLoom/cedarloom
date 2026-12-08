// The usage scan: counts the tools, skills, subagents, tool errors and tokens in Claude Code transcripts and Antigravity conversations per agent, project, session and day.
// Usage: node scan.mts [--since 24h|7d|30d|all|<n>h|<n>d|<date>] [--project <name>] [--hash-projects] [--json] | --help
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hookSettings } from './skills/workflow/config.mts';

const HELP = `Usage scan: counts what Claude Code and Antigravity used, from the Claude Code transcripts in \${CLAUDE_CONFIG_DIR:-~/.claude}/projects
and the Antigravity conversations in ~/.gemini/antigravity and ~/.gemini/antigravity-cli.

node scan.mts [--since <period>] [--project <name>] [--hash-projects] [--json]
  --since          24h, 7d (default), 30d, all, <n>h, <n>d or a date such as 2026-11-01
  --project        only the projects whose folder name contains <name> (any case), or whose label is <name>
                   (Antigravity: the folder name Claude Code would give its first workspace)
  --hash-projects  label each project with a short hash of its folder name instead of the name
  --json           print the counts as JSON instead of the Markdown table of the top tools, skills and subagents
It reads transcripts and writes nothing. The output holds agents, names, counts, days, session ids, model names, project labels and token totals only.
Antigravity records no cache writes: its cache_creation_input_tokens is null.
It runs while the feature monitor is on in cedarloom.json.`;

const SCHEMA_VERSION = 2;
// Every key the output may hold; the output is checked against it before it is printed.
const ALLOWED = new Set(['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'usage', 'tokens', 'agent', 'project', 'session', 'day', 'kind', 'name', 'count', 'errors', 'model', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']);
const TOKENS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;
// A stored name is one word: never a path, a command or a sentence. Anything else is stored as `other`.
const NAME = /^[\w.:@-]{1,100}$/;
const name = (value: unknown) => (typeof value === 'string' && NAME.test(value) ? value : 'other');

type Kind = 'tool' | 'skill' | 'subagent';
type Agent = 'claude' | 'antigravity';
type Usage = { agent: Agent; project: string; session: string; day: string; kind: Kind; name: string; count: number; errors: number };
type Tokens = { agent: Agent; project: string; session: string; day: string; model: string } & Record<(typeof TOKENS)[number], number | null>;
type Block = { type?: unknown; id?: unknown; name?: unknown; input?: Record<string, unknown>; text?: unknown; tool_use_id?: unknown; is_error?: unknown };
type Line = { type?: unknown; timestamp?: unknown; isMeta?: unknown; sourceToolUseID?: unknown; message?: { id?: unknown; model?: unknown; content?: unknown; usage?: Record<string, unknown> } };

class Refused extends Error {}

// The lines of a file, read in chunks. node:readline would also split a line at a U+2028 or U+2029 inside a JSON string.
// A last line without its newline is still being written and is left out; a file removed or unreadable since the folder was listed ends early.
async function* lines(file: string) {
  let rest = '';
  try {
    for await (const chunk of createReadStream(file, { encoding: 'utf8' })) {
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
  const selected = (folder: string) => !filter || folder.toLowerCase().includes(filter) || label(folder) === values.project;
  const bump = (agent: Agent, project: string, session: string, day: string, kind: Kind, n: string) => {
    const key = [agent, project, session, day, kind, n].join('\0');
    const row = usage.get(key) ?? { agent, project, session, day, kind, name: n, count: 0, errors: 0 };
    row.count++;
    usage.set(key, row);
    return row;
  };
  const spend = (agent: Agent, project: string, session: string, day: string, model: string) => {
    const key = [agent, project, session, day, model].join('\0');
    const row = tokens.get(key) ?? { agent, project, session, day, model, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    tokens.set(key, row);
    return row;
  };

  let folders: string[] = [];
  try { folders = readdirSync(root).sort(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  for (const folder of folders) {
    if (!selected(folder)) continue;
    const project = label(folder);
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
            const row = spend('claude', project, session, day, model);
            for (const k of TOKENS) row[k] = (row[k] ?? 0) + (Number(message.usage[k]) || 0);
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
            for (const row of calls.get(block.tool_use_id) ?? []) row.errors++;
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

  // Antigravity, the app and its agy CLI, keeps one SQLite database per conversation with its steps as protobuf blobs.
  // Neither is a documented interface: the field numbers below are those of agy 1.5.25.
  const roots = ['antigravity', 'antigravity-cli'].map((dir) => join(homedir(), '.gemini', dir)).filter((dir) => existsSync(join(dir, 'conversations')));
  // Loaded only when needed: Node.js 22 warns on loading node:sqlite.
  const { DatabaseSync } = roots.length ? await import('node:sqlite') : { DatabaseSync: undefined };
  for (const root of roots) {
    if (!DatabaseSync) break;
    // A running conversation holds its database open in WAL mode: read-only opens read alongside it. One that cannot be opened is left out.
    const open = (file: string) => { try { return new DatabaseSync(file, { readOnly: true }); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ERR_SQLITE_ERROR') return undefined; throw error; } };
    // The index holds each conversation's workspaces and parent: a subagent's conversation counts for the session that started it.
    const index = new Map<string, { workspaces: string; parent: string }>();
    const summaries = open(join(root, 'conversation_summaries.db'));
    try {
      for (const r of summaries?.prepare('select conversation_id, workspace_uris, parent_conversation_id from conversation_summaries').all() ?? []) index.set(String(r['conversation_id']), { workspaces: String(r['workspace_uris']), parent: String(r['parent_conversation_id']) });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ERR_SQLITE_ERROR') throw error; }
    summaries?.close();
    let entries: string[] = [];
    try { entries = readdirSync(join(root, 'conversations')).filter((entry) => entry.endsWith('.db')).sort(); } catch { continue; }
    for (const entry of entries) {
      let id = entry.slice(0, -3);
      for (const seen = new Set([id]); index.get(id)?.parent && !seen.has(index.get(id)!.parent); seen.add(id)) id = index.get(id)!.parent;
      // The project is the folder name Claude Code gives the first workspace, so one name selects a project in both agents.
      let folder = 'other';
      try { folder = fileURLToPath(String((JSON.parse(index.get(id)?.workspaces ?? '[]') as unknown[])[0])).replace(/[^a-zA-Z0-9]/g, '-'); } catch { /* no workspace */ }
      if (!selected(folder)) continue;
      const project = label(folder);
      const session = name(id);
      const file = join(root, 'conversations', entry);
      // A running conversation writes to its -wal file first.
      const modified = Math.max(...[file, `${file}-wal`].map((f) => { try { return statSync(f).mtimeMs; } catch { return 0; } }));
      if (modified < from) continue;
      const db = open(file);
      if (!db) continue;
      files++;
      try {
        // gen_metadata names the model behind each model number of a step's usage.
        const models = new Map<number, string>();
        for (const r of db.prepare('select data from gen_metadata').iterate()) {
          try {
            const model = text(field(r['data'], 1, 19));
            const id = field(r['data'], 1, 4, 1);
            if (typeof id === 'number' && NAME.test(model)) models.set(id, model);
          } catch (error) { if (!(error instanceof RangeError)) throw error; }
        }
        for (const step of db.prepare('select metadata, error_details from steps order by idx').iterate()) {
          try {
            const meta = step['metadata'];
            const at = Number(field(meta, 1, 1)) * 1000; // created at, in seconds
            if (!(at >= from)) continue;
            const day = new Date(at).toISOString().slice(0, 10);
            // A model call's usage: 1 the model number, 2 input, 3 output, 5 cache read tokens.
            const spent = field(meta, 9);
            if (spent instanceof Uint8Array) {
              const row = spend('antigravity', project, session, day, models.get(field(spent, 1) as number) ?? 'other');
              row.input_tokens! += count(field(spent, 2));
              row.output_tokens! += count(field(spent, 3));
              row.cache_creation_input_tokens = null;
              row.cache_read_input_tokens! += count(field(spent, 5));
            }
            // A tool call: 2 its name, 3 its input as JSON. A failed call has error details.
            const call = field(meta, 4);
            if (!(call instanceof Uint8Array)) continue;
            const tool = name(text(field(call, 2)));
            let input: Record<string, unknown> = {};
            try { input = JSON.parse(text(field(call, 3))) as Record<string, unknown>; } catch { /* no input */ }
            const rows = [bump('antigravity', project, session, day, 'tool', tool)];
            if (tool === 'invoke_subagent') rows.push(bump('antigravity', project, session, day, 'subagent', name(input?.['TypeName'])));
            const path = input?.['Path'];
            if (tool === 'read_file' && typeof path === 'string' && basename(path) === 'SKILL.md') rows.push(bump('antigravity', project, session, day, 'skill', name(basename(dirname(path)))));
            if ((step['error_details'] as Uint8Array | null)?.length) for (const row of rows) row.errors++;
          } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            skipped++;
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ERR_SQLITE_ERROR') throw error;
      } finally {
        db.close();
      }
    }
  }

  const sorted = <T,>(map: Map<string, T>) => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, row]) => row);
  const report = {
    schema_version: SCHEMA_VERSION,
    since: values.since === 'all' ? null : new Date(from).toISOString(),
    files,
    sessions: new Set([...usage.values(), ...tokens.values()].map((row) => `${row.agent}\0${row.project}\0${row.session}`)).size,
    skipped_lines: skipped,
    usage: sorted(usage),
    tokens: sorted(tokens),
  };
  check(report);
  console.log(values.json ? JSON.stringify(report, null, 2) : markdown(report));
}

// The fields of a protobuf message, varints as numbers and the rest as bytes. A malformed message throws a RangeError.
function fields(bytes: Uint8Array) {
  const out: [number, number | Uint8Array][] = [];
  let i = 0;
  const varint = () => {
    for (let value = 0, scale = 1; ; scale *= 128) {
      if (i >= bytes.length) throw new RangeError('truncated varint');
      const byte = bytes[i++]!;
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
    }
  };
  while (i < bytes.length) {
    const tag = varint();
    const wire = tag % 8;
    if (wire === 0) out.push([Math.floor(tag / 8), varint()]);
    else if (wire === 2) {
      const length = varint();
      const end = i + length;
      if (end > bytes.length) throw new RangeError('truncated field');
      out.push([Math.floor(tag / 8), bytes.subarray(i, end)]);
      i = end;
    } else if (wire === 1 || wire === 5) i += wire === 1 ? 8 : 4;
    else throw new RangeError(`wire type ${wire}`);
  }
  if (i > bytes.length) throw new RangeError('truncated field');
  return out;
}

// The first value at a path of field numbers, undefined when one is missing.
const field = (bytes: unknown, ...path: number[]) => path.reduce<unknown>((value, n) => (value instanceof Uint8Array ? fields(value).find(([k]) => k === n)?.[1] : undefined), bytes);
const count = (value: unknown) => (typeof value === 'number' ? value : 0);
const text = (value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : '');

// The privacy contract in code: a key outside the allowlist stops the output.
function check(value: unknown): void {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`scan: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}

// The table of /report: the ten most used names of each agent and kind, with their errors, summed from the JSON rows alone.
function markdown(report: { since: string | null; files: number; sessions: number; skipped_lines: number; usage: Usage[] }) {
  const scope = report.since ? `since ${report.since}` : 'all time';
  if (!report.usage.length) return `No tool, skill or subagent use in Claude Code transcripts or Antigravity conversations (${scope}).`;
  const totals = new Map<string, { agent: Agent; kind: Kind; name: string; count: number; errors: number }>();
  for (const row of report.usage) {
    const key = `${row.agent}\0${row.kind}\0${row.name}`;
    const total = totals.get(key) ?? { agent: row.agent, kind: row.kind, name: row.name, count: 0, errors: 0 };
    total.count += row.count;
    total.errors += row.errors;
    totals.set(key, total);
  }
  const lines = [`Usage (${scope}): ${report.sessions} sessions, ${report.files} transcript files and databases, ${report.skipped_lines} unreadable lines and steps skipped.`, '', '| Agent | Kind | Name | Uses | Errors |', '| --- | --- | --- | --- | --- |'];
  for (const agent of ['claude', 'antigravity'] as const) for (const kind of ['tool', 'skill', 'subagent'] as const) {
    const top = [...totals.values()].filter((t) => t.agent === agent && t.kind === kind).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 10);
    for (const t of top) lines.push(`| ${t.agent} | ${kind} | ${t.name} | ${t.count} | ${t.errors} |`);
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
