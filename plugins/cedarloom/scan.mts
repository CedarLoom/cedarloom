// The usage scan: counts the tools, skills, subagents, tool errors and tokens in Claude Code transcripts per project, session and day.
// Usage: node scan.mts [--since 24h|7d|30d|all|<n>h|<n>d|<date>] [--project <name>] [--hash-projects] [--json] | --help
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { hookSettings } from './skills/workflow/config.mts';

const HELP = `Usage scan: counts what Claude Code used, from its transcripts in \${CLAUDE_CONFIG_DIR:-~/.claude}/projects.

node scan.mts [--since <period>] [--project <name>] [--hash-projects] [--json]
  --since          24h, 7d (default), 30d, all, <n>h, <n>d or a date such as 2026-11-01
  --project        only the projects whose folder name contains <name> (any case), or whose label is <name>
  --hash-projects  label each project with a short hash of its folder name instead of the name
  --json           print the counts as JSON instead of the Markdown table of the top tools, skills and subagents
It reads transcripts and writes nothing. The output holds names, counts, days, session ids, model names, project labels and token totals only.
It runs while the feature monitor is on in cedarloom.json.`;

const SCHEMA_VERSION = 1;
// Every key the output may hold; the output is checked against it before it is printed.
const ALLOWED = new Set(['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'usage', 'tokens', 'project', 'session', 'day', 'kind', 'name', 'count', 'errors', 'model', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']);
const TOKENS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;
// A stored name is one word: never a path, a command or a sentence. Anything else is stored as `other`.
const NAME = /^[\w.:@-]{1,100}$/;
const name = (value: unknown) => (typeof value === 'string' && NAME.test(value) ? value : 'other');

type Kind = 'tool' | 'skill' | 'subagent';
type Usage = { project: string; session: string; day: string; kind: Kind; name: string; count: number; errors: number };
type Tokens = { project: string; session: string; day: string; model: string } & Record<(typeof TOKENS)[number], number>;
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

  let folders: string[] = [];
  try { folders = readdirSync(root).sort(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  for (const folder of folders) {
    const project = values['hash-projects'] ? createHash('sha256').update(folder).digest('hex').slice(0, 12) : folder;
    if (filter && !folder.toLowerCase().includes(filter) && project !== values.project) continue;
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
      const bump = (day: string, kind: Kind, n: string) => {
        const key = [project, session, day, kind, n].join('\0');
        const row = usage.get(key) ?? { project, session, day, kind, name: n, count: 0, errors: 0 };
        row.count++;
        usage.set(key, row);
        return row;
      };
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
            const key = [project, session, day, model].join('\0');
            const row = tokens.get(key) ?? { project, session, day, model, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
            for (const k of TOKENS) row[k] += Number(message.usage[k]) || 0;
            tokens.set(key, row);
          }
          for (const block of blocks) {
            const call = typeof block.id === 'string' ? block.id : undefined;
            if (block.type !== 'tool_use' || (call && calls.has(call))) continue;
            const tool = name(block.name);
            const input = block.input ?? {};
            const rows = [bump(day, 'tool', tool)];
            if (tool === 'Agent' || tool === 'Task') rows.push(bump(day, 'subagent', name(input['subagent_type'] ?? 'general-purpose')));
            if (tool === 'Skill') rows.push(bump(day, 'skill', name(input['skill'])));
            const path = input['file_path'];
            if (tool === 'Read' && typeof path === 'string' && basename(path) === 'SKILL.md') rows.push(bump(day, 'skill', name(basename(dirname(path)))));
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
              bump(day, 'skill', name(command));
              command = undefined;
            }
          }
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

// The privacy contract in code: a key outside the allowlist stops the output.
function check(value: unknown): void {
  if (Array.isArray(value)) value.forEach(check);
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    if (!ALLOWED.has(key)) throw new Error(`scan: the output key ${key} is not on the allowlist`);
    check(inner);
  }
}

// The table of /monitor-report: the ten most used names of each kind, with their errors, summed from the JSON rows alone.
function markdown(report: { since: string | null; files: number; sessions: number; skipped_lines: number; usage: Usage[] }) {
  const scope = report.since ? `since ${report.since}` : 'all time';
  if (!report.usage.length) return `No tool, skill or subagent use in Claude Code transcripts (${scope}).`;
  const totals = new Map<string, { kind: Kind; name: string; count: number; errors: number }>();
  for (const row of report.usage) {
    const total = totals.get(`${row.kind}\0${row.name}`) ?? { kind: row.kind, name: row.name, count: 0, errors: 0 };
    total.count += row.count;
    total.errors += row.errors;
    totals.set(`${row.kind}\0${row.name}`, total);
  }
  const lines = [`Claude Code usage (${scope}): ${report.sessions} sessions, ${report.files} transcript files, ${report.skipped_lines} unreadable lines skipped.`, '', '| Kind | Name | Uses | Errors |', '| --- | --- | --- | --- |'];
  for (const kind of ['tool', 'skill', 'subagent'] as const) {
    const top = [...totals.values()].filter((t) => t.kind === kind).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 10);
    for (const t of top) lines.push(`| ${kind} | ${t.name} | ${t.count} | ${t.errors} |`);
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
