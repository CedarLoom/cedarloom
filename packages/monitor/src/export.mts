// The anonymous export: how CedarLoom ran on this machine, as one JSON document a user may send to the maintainers themselves
// (docs/cli/export.md). It reads local records only, opens no connection and starts no program. The document is built field by field:
// every text in it comes from a list of export-fields.mts or CedarLoom's config schema, or is a week or a version; never a text of a record.
// Usage: node export.mts [--since <n>m|h|d | <date>]   (default: the last 30 days)
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { configSchema } from '@cedarloom/config/config';
import { readJson } from '@cedarloom/config/files';
import { help } from '@cedarloom/shared/help';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { holds, readLog } from '@cedarloom/shared/log';
import { stateFolder, userFolder } from '@cedarloom/shared/state';
import { pastReadings } from '@cedarloom/watcher/day-readings';
import type { Reading } from '@cedarloom/watcher/resources';
import { type EndedStep, read, readAgain, rows, since } from '@cedarloom/watcher/tasks';
import { AGENT_NAMES, CAUSES, CHOICE, CORES, CUSTOM, FLOW_STEPS, FLOWS, GIB, HOLDS, JOB_KINDS, OTHER, PERCENT, PROCESSORS, REFUSED, RESULTS, SCHEMA_VERSION, SETTING, SYSTEMS, VERSION } from './export-fields.mts';

type Doc = Record<string, unknown>;
const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
// value where list holds it, else instead.
const listed = <T extends string>(list: readonly T[], value: unknown, instead: T): T => list.find((v) => v === value) ?? instead;
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

// The ISO week of a time, as 2026-W51: the year and number of the week its Thursday is in.
export function weekOf(at: string): string {
  const day = new Date(at);
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const week = Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
// The three numbers of a version, without what follows them; null for anything else.
const versionOf = (v: unknown) => { const found = /^v?(\d+\.\d+\.\d+)(?![\d.])/.exec(typeof v === 'string' ? v : '')?.[1]; return found !== undefined && VERSION.test(found) ? found : null; };
const versions = (all: unknown[]) => [...new Set(all.flatMap((v) => versionOf(v) ?? []))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

// The rows of items, one per distinct key, in the keys' order.
function grouped<T, K extends Doc, R extends Doc>(items: T[], key: (item: T) => K, row: (items: T[]) => R): (K & R)[] {
  const groups = Map.groupBy(items, (item) => JSON.stringify(key(item)));
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, of]) => ({ ...(JSON.parse(k) as K), ...row(of) }));
}
const sum = <T,>(items: T[], of: (item: T) => number) => items.reduce((n, item) => n + of(item), 0);

const flowOf = (e: EndedStep) => (e.flow === undefined ? null : listed(FLOWS, e.flow, CUSTOM));
// The step of a shipped flow, custom for one of the user's own; the job's kind outside a flow.
function stepOf(e: EndedStep): string {
  const flow = flowOf(e);
  if (flow === null) return listed([...JOB_KINDS, CUSTOM], e.kind, CUSTOM);
  return listed([...(FLOW_STEPS[flow as keyof typeof FLOW_STEPS] ?? []), CUSTOM], e.step, CUSTOM);
}
const resultOf = (e: EndedStep) => (e.outcome === null ? 'done' : listed(RESULTS, e.outcome, OTHER));

// The settings the user config changes, by name, a map the user keys by its own name alone, as an entry's key may be a repository, a
// login or a model. value: only for a switch or a fixed choice of the schema.
type Setting = { name: string; value: boolean | string | null };
function settings(): Setting[] {
  const schema = configSchema();
  const found: Setting[] = [];
  const resolved = (form: unknown): Doc => {
    const ref = isDoc(form) ? form['$ref'] : undefined;
    if (typeof ref !== 'string') return isDoc(form) ? form : {};
    return resolved(ref.replace(/^#\//, '').split('/').reduce<unknown>((o, k) => (isDoc(o) ? o[k] : undefined), schema));
  };
  // The forms a value may take: form, and those it chooses from.
  const formsOf = (form: unknown): Doc[] => { const f = resolved(form); return [f, ...['anyOf', 'oneOf', 'allOf'].flatMap((k) => (Array.isArray(f[k]) ? (f[k] as unknown[]).flatMap(formsOf) : []))]; };
  const walk = (value: unknown, form: unknown, name: string) => {
    const forms = formsOf(form);
    if (forms.some((f) => 'default' in f && JSON.stringify(f['default']) === JSON.stringify(value))) return;
    const known = new Map(forms.flatMap((f) => (isDoc(f['properties']) ? Object.entries(f['properties']) : [])));
    const keys = isDoc(value) ? Object.keys(value).filter((k) => !k.startsWith('//')) : [];
    const inside = keys.filter((k) => known.has(k));
    for (const k of inside) walk((value as Doc)[k], known.get(k), name === '' ? k : `${name}.${k}`);
    if (name === '' || (inside.length && inside.length === keys.length) || !SETTING.test(name)) return;
    const choice = typeof value === 'string' && CHOICE.test(value) && forms.some((f) => f['const'] === value || (Array.isArray(f['enum']) && f['enum'].includes(value)));
    const flag = typeof value === 'boolean' && forms.some((f) => f['type'] === 'boolean' || f['const'] === value);
    found.push({ name, value: choice || flag ? value : null });
  };
  walk(readJson(join(userFolder(), 'cedarloom.json')), { properties: schema['properties'] }, '');
  return found.sort((a, b) => (a.name < b.name ? -1 : 1));
}

const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
// The files of folder that match name, none without the folder.
const filesOf = (folder: string, name: RegExp) => { try { return readdirSync(folder).filter((f) => name.test(f)); } catch (e) { if (code(e) === 'ENOENT') return []; throw e; } };
// What of reads, where it cannot be read an error that names the source alone: a system error's text holds a path.
function source<T>(what: string, of: () => T): T {
  try { return of(); } catch (e) { throw new Error(`${what} not read${code(e) ? ` (${code(e)})` : ''}`); }
}

// The hosts of the inventories by hash: each one's agent and its CLI's version.
const hostsIn = (folder: string) => new Map(filesOf(folder, /^[0-9a-f]{12}\.json$/).flatMap((file): [string, Doc][] => {
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(join(folder, file), 'utf8')); } catch (e) { if (e instanceof SyntaxError) return []; throw e; }
  return isDoc(doc) && isDoc(doc['host']) ? [[file.slice(0, 12), doc['host']]] : [];
}));

export function anonymousExport(from: string, now = new Date().toISOString()) {
  const state = stateFolder(), watcher = join(state, 'watcher');
  const recent = (at: unknown): at is string => typeof at === 'string' && Date.parse(at) >= Date.parse(from) && Date.parse(at) <= Date.parse(now);
  const optional = <T,>(file: string, of: (file: string) => T[]) => { try { return of(file); } catch (e) { if (code(e) === 'ENOENT') return []; throw e; } };
  // A job's last end is the one that counts, and tokens a later run's scan read again count in that run alone, as in the task records.
  const ends = source('tasks.jsonl', () => optional(join(watcher, 'tasks.jsonl'), read).filter((e): e is EndedStep => e.event === 'ended').toSorted((x, y) => x.at.localeCompare(y.at)));
  const last = [...new Map(ends.map((e) => [e.job, e])).values()];
  const ended = last.filter((e) => recent(e.at));
  const tokensOf = (e: EndedStep) => (Array.isArray(e.tokens) && !readAgain(e, last) ? e.tokens : []);
  const log = source('watcher.log', () => readLog(watcher, from));
  const hosts = source('the inventories', () => hostsIn(join(state, 'inventories')));
  const sessions = source('sessions.jsonl', () => optional(join(state, 'sessions.jsonl'), (f) => rows<{ at: unknown; inventory: unknown }>(f))).filter((s) => recent(s.at));
  // Each session with an inventory and each job, by its agent.
  const used = [...sessions.flatMap((s) => { const host = hosts.get(String(s.inventory)); return host ? [{ session: true, agent: host['agent'], version: host['version'] }] : []; }), ...ended.filter((e) => e.agent).map((e) => ({ session: false, agent: e.agent, version: null }))];
  const refused = source('the action log', () => filesOf(watcher, /^actions-\d{4}-\d{2}-\d{2}\.jsonl$/).flatMap((f) => rows<{ at: unknown; action: unknown; refused: unknown }>(join(watcher, f)))).filter((l) => l.refused === true && recent(l.at));
  const cleanups = log.split('\n').flatMap((line) => {
    const [, at = '', freed, free] = /^(\S+) info cleanup done(?:: freed (\d+\.\d) GiB, (\d+\.\d) GiB free)?$/.exec(line) ?? [];
    return recent(at) ? [{ at, freed: freed === undefined ? null : Number(freed), free: free === undefined ? null : Number(free) }] : [];
  });
  const most = (n: number[]) => (n.length ? Math.max(...n) : null);
  // The highest readings of the last 24 hours, whatever the window; the watcher keeps no older ones.
  const memory = source('resources.jsonl', () => {
    const readings = pastReadings<Reading>(join(watcher, 'resources.jsonl'), new Date(Date.parse(now) - 86_400_000).toISOString());
    return { cedarloom: most(readings.map((r) => sum(Object.values(r.components), (c) => number(c.rssBytes)))), machine: most(readings.map((r) => number(r.machine.usedBytes))) };
  });
  const installed = source('release.json', () => (readJson(join(PLUGIN, 'release.json')) as Doc)['version']);
  return {
    schema_version: SCHEMA_VERSION,
    from: weekOf(from),
    to: weekOf(now),
    versions: { cedarloom: versions([...ended.map((e) => e.version), installed]), node: versionOf(process.version) },
    machine: { system: listed(SYSTEMS, process.platform, OTHER), processor: listed(PROCESSORS, process.arch, OTHER), cores: CORES.of(cpus().length), memory_gib: GIB.of(totalmem() / 2 ** 30) },
    agents: grouped(used, (u) => ({ agent: listed(AGENT_NAMES, u.agent, OTHER) }), (of) => ({ versions: versions(of.map((u) => u.version)), sessions: of.filter((u) => u.session).length, jobs: of.filter((u) => !u.session).length })),
    steps: grouped(ended, (e) => ({ week: weekOf(e.at), flow: flowOf(e), step: stepOf(e) }), (of) => ({
      runs: of.length,
      // A run with a cause, such as a red check or a review, or that continues an earlier one, after a usage limit or a handback.
      retries: of.filter((e) => e.first !== undefined || (Array.isArray(e.causes) && e.causes.length > 0)).length,
      results: grouped(of, (e) => ({ result: resultOf(e) }), (r) => ({ runs: r.length })),
      active_minutes: sum(of, (e) => number(e.active)),
      tokens: {
        input: sum(of.flatMap(tokensOf), (t) => number(t.input_tokens)),
        output: sum(of.flatMap(tokensOf), (t) => number(t.output_tokens)),
        cache_write: sum(of.flatMap(tokensOf), (t) => number(t.cache_creation_input_tokens)),
        cache_read: sum(of.flatMap(tokensOf), (t) => number(t.cache_read_input_tokens)),
      },
      tokens_unread: of.filter((e) => !Array.isArray(e.tokens)).length,
    })),
    failures: grouped(ended.filter((e) => e.reason), (e) => ({ week: weekOf(e.at), result: resultOf(e), cause: listed(CAUSES, e.reason?.class, OTHER) }), (of) => ({ runs: of.length })),
    held_starts: grouped(holds(log).filter((h) => recent(h.at)), (h) => ({ week: weekOf(h.at), reason: listed(HOLDS, h.kind, OTHER) }), (of) => ({ starts: of.length })),
    refused_calls: grouped(refused, (l) => ({ week: weekOf(String(l.at)), action: listed(REFUSED, l.action, OTHER) }), (of) => ({ calls: of.length })),
    cleanups: grouped(cleanups, (c) => ({ week: weekOf(c.at) }), (of) => {
      const freed = of.flatMap((c) => c.freed ?? []), free = of.flatMap((c) => c.free ?? []);
      return { runs: of.length, freed_gib: freed.length ? GIB.of(sum(freed, (n) => n)) : null, least_free_gib: free.length ? GIB.of(Math.min(...free)) : null };
    }),
    memory: { cedarloom_gib: memory.cedarloom === null ? null : GIB.of(memory.cedarloom / 2 ** 30), machine_percent: memory.machine === null ? null : PERCENT.of((100 * memory.machine) / totalmem()) },
    settings: source('the user config', settings),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    const { values } = parseArgs({ options: { since: { type: 'string', default: '30d' } }, strict: true });
    const from = since(values.since);
    if (!/^2\d{3}-/.test(from)) throw new Error(`--since takes a time from the year 2000 on, not ${values.since}`);
    console.log(JSON.stringify(anonymousExport(from), null, 2));
  } catch (e) {
    console.error(`export: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
