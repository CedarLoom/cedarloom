// The shareable summary: rates from the report's data with nothing that names a user or a project, and the merge of the
// summaries of many users into one aggregate.
// Usage: node summary.mts merge <file or folder>... | --help
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escaped } from './skills/coordinate/policy.mjs';

const HELP = `Merge of shareable summaries: reads the summary-<date>.md files that report.mts --summary writes, one per user, and prints
one aggregate Markdown: the user count, and per row the users that have it and the median of each rate.

node summary.mts merge <file or folder>...
  A folder adds its .md files. A file with another schema version, an unknown key or table, or any line outside the schema
  is refused and nothing is printed. Each file counts as one user.`;

export class Refused extends Error {}

const SCHEMA_VERSION = 1;
const DAY = 86_400_000;
// A usage row whose errors per 100 uses reach this counts as a high error rate in the aggregate.
const HIGH = 10;
const oneOf = (list: string[]) => new RegExp(`^(${list.join('|')})$`);
const NAME = /^[\w.:@-]{1,100}$/;
const NUMBER = /^\d{1,9}(\.\d{1,2})?$/;
const PERCENT = /^(100|\d{1,2}(\.\d{1,2})?)$/;
const OUTCOMES = ['merged', 'failed', 'stopped', 'timed out'];
const FRONT: Record<string, RegExp> = {
  schema_version: /^\d{1,6}$/,
  plugin_version: /^\d{1,6}\.\d{1,6}\.\d{1,6}$/,
  host: oneOf(['claude', 'codex', 'antigravity', 'all']),
  period: /^(all|\d{1,6}[hd]|\d{4}-\d\d-\d\d)$/,
  days: /^[1-9]\d{0,5}$/,
};
// The allowlist: every key and value a summary may hold. The first `keys` columns name the row, the others are rates.
const TABLES: Record<string, { keys: number; columns: [string, RegExp][] }> = {
  Usage: { keys: 2, columns: [['kind', oneOf(['tool', 'skill', 'subagent'])], ['name', NAME], ['uses per session', NUMBER], ['errors per 100 uses', PERCENT]] },
  Tokens: { keys: 1, columns: [['model', NAME], ['token share (%)', PERCENT]] },
  'Worker outcomes': { keys: 1, columns: [['outcome', oneOf(OUTCOMES)], ['share of ends (%)', PERCENT]] },
  Mishaps: { keys: 2, columns: [['kind', oneOf(['failure', 'correction', 'rule blocked work', 'waste', 'other'])], ['status', oneOf(['new', 'proposed', 'accepted', 'declined', 'done', 'other'])], ['causes', /^\d{1,6}$/], ['seen per week', NUMBER]] },
};
const TITLE = '# CedarLoom summary';

type Summary = { front: Record<string, string>; tables: Record<string, string[][]> };
type Data = {
  scan: { since: string | null; sessions: number; usage: { day: string; kind: string; name: string; count: number; errors: number }[]; tokens: ({ day: string; model: string } & Record<'input_tokens' | 'output_tokens' | 'cache_creation_input_tokens', number>)[] };
  mishaps: { causes: { kind: string; status: string; seen: string[] }[] };
  outcomes: { day: string; outcome: string; count: number }[];
};

const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
const num = (n: number) => String(Math.round(n * 100) / 100);
const byKey = (a: string[], b: string[]) => (a.join('\0') < b.join('\0') ? -1 : a.join('\0') > b.join('\0') ? 1 : 0);

// A summary file as data, checked against the allowlist line by line; the error names the line, never its text.
export function parse(text: string): Summary {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
  let i = 0;
  const fail = (why: string): never => { throw new Refused(`line ${i + 1}: ${why}`); };
  if (lines[0] !== '---') fail('no front matter');
  const front: Record<string, string> = {};
  for (i = 1; i < lines.length && lines[i] !== '---'; i++) {
    const [, key = '', value = ''] = /^([a-z_]+): (.+)$/.exec(lines[i]!) ?? [];
    if (!Object.hasOwn(FRONT, key) || Object.hasOwn(front, key)) fail('an unknown or repeated front matter key');
    if (key === 'schema_version' && value !== String(SCHEMA_VERSION)) fail(`another schema version than ${SCHEMA_VERSION}`);
    if (!FRONT[key]!.test(value)) fail(`not a valid ${key}`);
    front[key] = value;
  }
  if (i >= lines.length) fail('the front matter does not end');
  for (const key of Object.keys(FRONT)) if (!Object.hasOwn(front, key)) fail(`no ${key} in the front matter`);
  const tables: Record<string, string[][]> = {};
  const cells = (line: string | undefined) => (line?.startsWith('|') && line.endsWith('|') && line.length > 1 ? line.slice(1, -1).split('|').map((cell) => cell.trim()) : undefined);
  let table: string | undefined;
  let title = false;
  for (i++; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === '') { table = undefined; continue; }
    if (line === TITLE && !title) { title = true; continue; }
    const heading = /^## (.+)$/.exec(line)?.[1];
    if (heading !== undefined) {
      if (!Object.hasOwn(TABLES, heading) || Object.hasOwn(tables, heading)) fail('an unknown or repeated table');
      const { columns } = TABLES[heading]!;
      while (lines[i + 1] === '') i++;
      i++;
      if (cells(lines[i])?.join('\0') !== columns.map(([name]) => name).join('\0')) fail('not the columns of this table');
      i++;
      const rule = cells(lines[i]);
      if (rule?.length !== columns.length || !rule.every((cell) => /^:?-+:?$/.test(cell))) fail('no table separator');
      tables[heading] = [];
      table = heading;
      continue;
    }
    const values = cells(line);
    if (!table || !values) fail('a line outside the schema');
    const { keys, columns } = TABLES[table!]!;
    if (values!.length !== columns.length || !columns.every(([, cell], n) => cell.test(values![n]!))) fail('a row outside the schema');
    if (tables[table!]!.some((other) => byKey(other.slice(0, keys), values!.slice(0, keys)) === 0)) fail('a repeated row');
    tables[table!]!.push(values!);
  }
  for (const name of Object.keys(TABLES)) if (!Object.hasOwn(tables, name)) { i = lines.length - 1; fail(`no table ${name}`); }
  return { front, tables };
}

function render(front: Record<string, string>, tables: Record<string, string[][]>, title: string, columns: (name: string) => string[]) {
  return [
    '---', ...Object.entries(front).map(([key, value]) => `${key}: ${value}`), '---', '', title,
    ...Object.keys(TABLES).flatMap((name) => ['', `## ${name}`, '', row(columns(name)), row(columns(name).map(() => '---')), ...tables[name]!.map(row)]),
    '',
  ].join('\n');
}

// The summary of one user's report data. A name is kept only when it names no user or project: host tools (an MCP tool, whose
// server a user names, becomes `mcp`), the plugin's own skills and agents, the hosts' built-in subagents, and model families.
export function summary(data: Data, meta: { plugin_version: string; host: string; period: string }): string {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const skills = new Set(readdirSync(join(here, 'skills')));
  const agents = new Set(readdirSync(join(here, 'agents')).filter((n) => n.endsWith('.md')).map((n) => n.slice(0, -3)));
  const builtIn = new Set(['general-purpose', 'Explore', 'Plan', 'statusline-setup', 'claude-code-guide']);
  const shared = (kind: string, name: string) => {
    // Claude Code prefixes the plugin's skills and agents with `cedarloom:`, Codex its agents with `cedarloom-`.
    const bare = name.replace(/^cedarloom[:-]/, '');
    if (kind === 'tool') return name.includes('__') ? 'mcp' : name;
    if (kind === 'skill') return skills.has(bare) ? `cedarloom:${bare}` : 'other';
    return agents.has(bare) ? `cedarloom:${bare}` : builtIn.has(name) ? name : 'other';
  };
  const model = (name: string) => (/^(claude|gpt|gemini|o\d)[\w.:@-]*$/.test(name) ? name : 'other');
  const { scan } = data;
  const from = scan.since?.slice(0, 10);
  const seen = data.mishaps.causes.map((c) => c.seen.filter((day) => !from || day >= from));
  // The whole days of the period; for all, from the first to the last day with data.
  const dayList = [...scan.usage, ...scan.tokens, ...data.outcomes].map((r) => r.day).concat(seen.flat()).map((day) => Date.parse(day)).filter((at) => !Number.isNaN(at));
  const days = scan.since ? Math.max(1, Math.ceil((Date.now() - Date.parse(scan.since)) / DAY)) : dayList.length ? (Math.max(...dayList) - Math.min(...dayList)) / DAY + 1 : 1;
  const sum = <T,>(rows: T[], key: (r: T) => string[], values: (r: T) => number[]) => {
    const totals = new Map<string, number[]>();
    for (const r of rows) {
      const k = key(r).join('\0');
      const add = values(r);
      totals.set(k, (totals.get(k) ?? add.map(() => 0)).map((v, n) => v + add[n]!));
    }
    return [...totals].map(([k, v]) => [k.split('\0'), v] as const).sort(([a], [b]) => byKey(a, b));
  };
  const shares = (rows: (readonly [string[], number[]])[]) => {
    const total = rows.reduce((t, [, [v = 0]]) => t + v, 0);
    return total ? rows.map(([k, [v = 0]]) => [...k, num((v * 100) / total)]) : [];
  };
  const tables = {
    Usage: scan.sessions ? sum(scan.usage, (r) => [r.kind, shared(r.kind, r.name)], (r) => [r.count, r.errors]).filter(([, [count = 0]]) => count > 0).map(([k, [count = 0, errors = 0]]) => [...k, num(count / scan.sessions), num((errors * 100) / count)]) : [],
    Tokens: shares(sum(scan.tokens, (r) => [model(r.model)], (r) => [r.input_tokens + r.output_tokens + r.cache_creation_input_tokens])),
    'Worker outcomes': shares(sum(data.outcomes, (r) => [r.outcome], (r) => [r.count])),
    Mishaps: sum(data.mishaps.causes.map((c, n) => ({ ...c, n: seen[n]!.length })), (c) => [c.kind, c.status], (c) => [1, c.n]).map(([k, [causes = 0, n = 0]]) => [...k, String(causes), num((n * 7) / days)]),
  };
  const text = render({ schema_version: String(SCHEMA_VERSION), ...meta, days: String(days) }, tables, TITLE, (name) => TABLES[name]!.columns.map(([column]) => column));
  // The allowlist in code: the text must read back by the schema, or nothing is written.
  parse(text);
  return text;
}

// The files of the arguments: a file as given, a folder's regular .md files.
function files(paths: string[]) {
  const show = (path: string) => escaped(path);
  const found = paths.flatMap((path) => {
    let stat;
    try { stat = statSync(path); } catch { throw new Refused(`${show(path)}: cannot be read`); }
    if (stat.isDirectory()) return readdirSync(path, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => join(path, e.name)).sort();
    if (!stat.isFile()) throw new Refused(`${show(path)}: is not a file`);
    return [path];
  });
  if (!found.length) throw new Refused('no summary file found');
  return found.map((file) => {
    if (statSync(file).size > 1_000_000) throw new Refused(`${show(file)}: over 1 MB`);
    try { return parse(readFileSync(file, 'utf8')); } catch (error) {
      if (error instanceof Refused) throw new Refused(`${show(file)}: ${error.message}`);
      throw error;
    }
  });
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

// The aggregate: per row the users that have it and the median of each rate; usage ranks first by the users with a high error rate.
export function merge(paths: string[]): string {
  const summaries = files(paths);
  const tables: Record<string, string[][]> = {};
  for (const [name, { keys, columns }] of Object.entries(TABLES)) {
    const rows = new Map<string, string[][]>();
    for (const s of summaries) for (const r of s.tables[name]!) {
      const key = r.slice(0, keys).join('\0');
      rows.set(key, [...(rows.get(key) ?? []), r]);
    }
    const errors = columns.findIndex(([column]) => column === 'errors per 100 uses');
    const out = [...rows.values()].map((rs) => ({
      key: rs[0]!.slice(0, keys),
      users: rs.length,
      high: errors < 0 ? undefined : rs.filter((r) => Number(r[errors]) >= HIGH).length,
      medians: columns.slice(keys).map((_, n) => median(rs.map((r) => Number(r[keys + n])))),
    }));
    out.sort((a, b) => (b.high ?? 0) - (a.high ?? 0) || (errors < 0 ? 0 : b.medians[errors - keys]! - a.medians[errors - keys]!) || b.users - a.users || byKey(a.key, b.key));
    // Backticks keep an `@` in a name from notifying anyone where the aggregate is posted.
    tables[name] = out.map((r) => [...r.key.map((k) => `\`${k}\``), String(r.users), ...(r.high === undefined ? [] : [String(r.high)]), ...r.medians.map(num)]);
  }
  return render({ users: String(summaries.length) }, tables, '# CedarLoom summaries', (name) => {
    const { keys, columns } = TABLES[name]!;
    return [...columns.slice(0, keys).map(([c]) => c), 'users', ...(name === 'Usage' ? [`users with ${HIGH} or more errors per 100 uses`] : []), ...columns.slice(keys).map(([c]) => `${c}, median`)];
  });
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === undefined || command === '--help' || command === 'help') console.log(HELP);
    else if (command === 'merge' && rest.length) process.stdout.write(merge(rest));
    else throw new Refused('use merge <file or folder>... or --help');
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    console.error(`summary: ${error.message}`);
    process.exitCode = 1;
  }
}
