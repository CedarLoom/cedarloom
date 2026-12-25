// A bench run as a file that may leave this machine (bench export), and such files side by side (bench compare). The file is built field
// by field from numbers and fixed lists, and a string from a line of bench.jsonl reaches it only where such a list holds it (known,
// modelOf, settingOf, versionOf) or, with --with-titles, as a title that names no path, repository or address. A file is untrusted: it
// is read up to MAX_BYTES and must fit export.schema.json.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { configSchema } from '@cedarloom/config/config';
import { BUILTIN_TEMPLATES } from '@cedarloom/config/flow';
import shipped from '@cedarloom/config/models.json' with { type: 'json' };
import { validateSchema } from '@cedarloom/contracts/schema';
import { MODELS } from '@cedarloom/hosts/claude';
import type { Agent } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { EFFORT_ORDER, RISKS, SIZES, storedRisks } from '@cedarloom/shared/ranks';
import { redact } from '@cedarloom/shared/redact';
import { type Configuration, counts, isObject, labelOf, leavesOf, type Reviewer, type Run, rowsOf, tokensOf, type Variant } from '@cedarloom/watcher/bench-lines';
import { type Owner, type Part, partOf, scoreOf, stateOf, usdOf } from './measures.mts';
import { recordedRun } from './records.mts';
import { partLines } from './report.mts';
import type { Env } from './session.mts';
import { LANGUAGES } from './suite.mts';

type Named = { agent: string; model: string; effort: string | null };
type Setup = Named & { variant: string; flow: string | null; review: Named | null; pinned: boolean; tokenCap: number | null; settings: string[]; models: string[]; reviewModels: string[]; cedarloom: string | null; agentVersions: string[] };
type Tried = { task: number; setup: number; state: ReturnType<typeof stateOf>; counted: boolean; score: { value: number; by: 'owner' | 'judge' | 'checks' } | null; judge: { score: number; model: string } | null; ms: number; tokens: number | null; usd: number | null };
export type BenchFile = { schemaVersion: 1; tasksKey: string | null; planned: number | null; tasks: { title: string | null; risk: string | null; size: string | null; language: string | null }[]; setups: Setup[]; tries: Tried[] };

const SCHEMA: unknown = JSON.parse(readFileSync(new URL('export.schema.json', import.meta.url), 'utf8'));
const MAX_BYTES = 8 * 1024 * 1024, MAX_FILES = 20;

const known = (list: readonly string[], value: string | undefined): string | null => (value === undefined ? null : list.includes(value) ? value : 'other');
const unique = (list: string[]) => [...new Set(list)].toSorted();

// The words of the shipped models' names; a model made of them and of a version and a date is a public one, any other may be a private deployment's.
const parts = (name: string) => name.split(/[-._/[\]]+/).filter(Boolean);
const SHIPPED = Object.values(shipped.grades).flatMap((grades) => Object.values(grades).flat()).map((row) => row.model);
const WORDS = new Set([...SHIPPED, ...MODELS, ...EFFORT_ORDER, 'claude', 'codex', 'mini', 'pro', '1m'].flatMap(parts).filter((word) => /[a-z]/i.test(word)));
function modelOf(name: string): string {
  if (SHIPPED.includes(name)) return name;
  const [first = '', ...rest] = parts(name);
  return /^[\w.[\]-]{1,60}$/.test(name) && WORDS.has(first) && rest.every((part) => WORDS.has(part) || /^(?:\d{1,2}|20\d{6})$/.test(part)) && rest.filter((part) => /^\d/.test(part) && !WORDS.has(part)).length <= 3 ? name : 'other';
}

// The settings the config schema names; a key a user chose, as a repository's or a trigger's, is none.
function names(form: unknown, at: string): string[] {
  if (!isObject(form)) return [];
  return [
    ...Object.entries(isObject(form['properties']) ? form['properties'] : {}).filter(([key]) => /^[A-Za-z]+$/.test(key)).flatMap(([key, sub]) => [`${at}${key}`, ...names(sub, `${at}${key}.`)]),
    ...[form['anyOf'], form['oneOf'], form['allOf']].flatMap((list) => (Array.isArray(list) ? list.flatMap((sub) => names(sub, at)) : [])),
  ];
}
// The longest part of path the schema names.
function settingOf(path: string, all: Set<string>): string[] {
  const keys = path.split('.');
  const length = keys.findLastIndex((_, i) => all.has(keys.slice(0, i + 1).join('.'))) + 1;
  return length ? [keys.slice(0, length).join('.')] : [];
}

const versionOf = (version: string | null | undefined): string | null => (typeof version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) ? version : null);
// No path, repository or email address, no dot or colon within a word, as a host name, an IP address, a port or a file has, and no
// IPv4 address written with dashes or underscores, as in a cloud host's name.
const TITLE = /^(?!.*(?:\.[\p{L}\p{N}_-]|:[\p{L}\p{N}:_-]|(?<!\d)\d{1,3}([-_])\d{1,3}\1\d{1,3}\1\d{1,3}(?!\d)))[\p{L}\p{N} .,:;()'"!?&+_-]{1,120}$/u;
const named = ({ agent, model, effort }: Pick<Reviewer, 'agent' | 'model' | 'effort'>): Named => ({ agent, model: modelOf(model), effort: known(EFFORT_ORDER, effort) });

function setupOf(lines: Run[], settings: Set<string>): Setup {
  const { configuration: c, plugin } = lines[0]!;
  return {
    ...named(c), variant: c.variant, flow: c.flow === undefined ? null : BUILTIN_TEMPLATES.includes(c.flow) ? c.flow : 'own', review: c.review === undefined ? null : named(c.review), pinned: c.version !== undefined, tokenCap: c.tokenCap ?? null,
    settings: unique(lines.flatMap((r) => (r.settings ? Object.keys(r.settings) : leavesOf(r.configuration.settings ?? {}).map(([path]) => path))).flatMap((path) => settingOf(path, settings))),
    models: unique(lines.flatMap((r) => r.models ?? []).map(modelOf)), reviewModels: unique(lines.flatMap((r) => r.reviewModels ?? []).map(modelOf)),
    cedarloom: versionOf(plugin?.version), agentVersions: unique(lines.flatMap((r) => versionOf(r.agentVersion) ?? [])),
  };
}

// The run id as a file. The tasks stand in the order of their content's hash where every try recorded it, so a task has the same number
// in each file of the same tasks.
export function exportOf(env: Env, id: string, owner: Owner, withTitles = false): BenchFile {
  const { summary, lines } = recordedRun(env, id);
  if (summary.state === 'running') throw new Error(`the bench run ${id} still runs: export it once it ended`);
  if (!lines.length) throw new Error(`the bench run ${id} has no try`);
  const settings = new Set(names(configSchema(), '')), row = rowsOf(lines);
  const setups = [...Map.groupBy(lines, row)];
  const found = [...Map.groupBy(lines, (r) => r.task)].map(([title, own]) => ({ title, first: own[0]!, contents: [...new Set(own.map((r) => r.content))] }));
  const keyed = found.every((t) => t.contents.length === 1 && t.contents[0] !== undefined);
  const tasks = keyed ? found.toSorted((a, b) => (a.contents[0]! < b.contents[0]! ? -1 : 1)) : found;
  const file: BenchFile = {
    schemaVersion: 1,
    tasksKey: keyed ? createHash('sha256').update(JSON.stringify(tasks.map((t) => t.contents[0]))).digest('hex') : null,
    planned: summary.planned,
    tasks: tasks.map(({ title, first }) => ({ title: withTitles && TITLE.test(title) && redact(title) === title ? title : null, risk: RISKS.find((r) => r === first.risk) ?? null, size: known(SIZES, first.size), language: known(Object.values(LANGUAGES), first.language) })),
    setups: setups.map(([, own]) => setupOf(own, settings)),
    tries: lines.map((r) => {
      const score = scoreOf(r, owner);
      return { task: tasks.findIndex((t) => t.title === r.task) + 1, setup: setups.findIndex(([label]) => label === row(r)) + 1, state: stateOf(r), counted: counts(r), score: score === null ? null : { value: score.value, by: score.by }, judge: r.judge === undefined ? null : { score: r.judge.score, model: modelOf(r.judge.by.split('/')[1] ?? '') }, ms: r.wallMs, tokens: tokensOf(r), usd: usdOf(r) };
    }),
  };
  const errors = problems(file);
  if (errors.length) throw new Error(`the bench run ${id} cannot be exported: ${errors.join('; ')}`);
  return file;
}

// What keeps value from being a bench file, at most five reasons, safe to print.
function problems(value: unknown): string[] {
  const errors = validateSchema(SCHEMA, value);
  if (errors.length) return errors.slice(0, 5);
  const { tasks, setups, tries } = value as BenchFile;
  return tries.some((t) => t.task > tasks.length || t.setup > setups.length) ? ['a try names a task or a setup the file does not hold'] : [];
}

// The text of the file at path or of stdin (0), read up to MAX_BYTES.
function textOf(path: string | 0, refuse: (why: string) => Error): string {
  let fd = 0;
  try { if (path !== 0) fd = openSync(path, 'r'); } catch (e) { throw refuse(`cannot be read (${(e as NodeJS.ErrnoException).code})`); }
  try {
    if (path !== 0 && !fstatSync(fd).isFile()) throw refuse('is no file');
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    for (let n = 1; n > 0 && length < bytes.length; length += n) n = readSync(fd, bytes, length, bytes.length - length, null);
    if (length > MAX_BYTES) throw refuse(`is larger than ${MAX_BYTES / 1024 / 1024} MiB`);
    return bytes.toString('utf8', 0, length);
  } finally { if (path !== 0) closeSync(fd); }
}
function jsonOf(text: string, refuse: (why: string) => Error): unknown {
  try { return JSON.parse(text); } catch { throw refuse('is no JSON'); }
}
// A file from before there were four risk classes names them as a stored record of then does.
function checked(value: unknown, refuse: (why: string) => Error): BenchFile {
  if (isObject(value) && Array.isArray(value['tasks'])) value['tasks'].forEach(storedRisks);
  const errors = problems(value);
  if (errors.length) throw refuse(`is no file of this version's cedarloom bench export: ${errors.join('; ')}`);
  return value as BenchFile;
}

export type Given = { name: string; file: BenchFile };
export function readBenchFile(path: string): BenchFile {
  const refuse = (why: string) => new Error(`${escaped(path)}: ${why}`);
  return checked(jsonOf(textOf(path, refuse), refuse), refuse);
}
// The files stdin holds as one JSON list, each by its place in it.
export function readStdinFiles(): Given[] {
  const refuse = (why: string) => new Error(`stdin: ${why}`), list = jsonOf(textOf(0, refuse), refuse);
  if (!Array.isArray(list) || list.length > MAX_FILES) throw refuse(`is no list of at most ${MAX_FILES} files`);
  return list.map((value, i) => ({ name: `file ${i + 1} of stdin`, file: checked(value, (why) => new Error(`file ${i + 1} of stdin: ${why}`)) }));
}

// A try of a file as the measures read a line: its state, score, time, tokens and dollars alone.
function lineOf(t: Tried, trial: string): Run {
  const error = { crashed: 'crash', limit: 'halt', failed: 'bench' }[t.state as string] as Run['failure'];
  const tokens = (input_tokens: number) => ({ input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  return {
    at: '', repo: null, suite: '', started: '', planned: 0, k: 1, cells: [], task: String(t.task), configuration: { agent: 'claude', model: '', variant: 'full' }, plugin: { version: null }, agentVersion: null, run: 1, trial,
    solved: t.state === 'solved', capped: t.state === 'capped', timedOut: t.state === 'timed out', error: error === undefined ? null : t.state, ...(error === undefined ? {} : { failure: error }), ...(t.counted ? {} : { contaminated: true as const }),
    checks: [], account: null, tokens: tokens(t.tokens ?? 0), wallMs: t.ms, spend: [{ agent: '', model: '', tokens: tokens(0), usd: t.usd }],
  };
}

function setupLabel(s: Setup): string {
  const reviewer = (r: Named) => ({ agent: r.agent as Agent, model: r.model, ...(r.effort === null ? {} : { effort: r.effort }) });
  const configuration: Configuration = { ...reviewer(s), variant: s.variant as Variant, ...(s.review === null ? {} : { review: reviewer(s.review) }), ...(s.flow === null ? {} : { flow: s.flow }), ...(s.tokenCap === null ? {} : { tokenCap: s.tokenCap }) };
  return `${labelOf(configuration)}${s.models.length ? ` [${s.models.join('+')}]` : ''}${s.reviewModels.length ? ` review [${s.reviewModels.join('+')}]` : ''}, CedarLoom ${s.cedarloom ?? '-'}${s.pinned ? ' (pinned)' : ''}, agent ${s.agentVersions.join(' and ') || '-'}${s.settings.length ? `, changed settings ${s.settings.join(', ')}` : ''}`;
}

// The files side by side: the document of bench compare --json. tasks: whether each file holds the same tasks, or a file does not say
// which (unknown); only for the same ones can the numbers be compared. judges: each model that judged a try. setups: each setup by its
// key in parts, with the number of its file from 1 and its name. parts: one over all files where the tasks are the same, else one per file.
export type Comparison = { tasks: 'same' | 'different' | 'unknown'; judges: string[]; files: { name: string; tasks: number; setups: number; tries: number; planned: number | null }[]; setups: { setup: string; file: number; name: string }[]; parts: Part[] };
export function comparisonOf(files: Given[]): Comparison {
  const [first] = files;
  const tasks = files.some(({ file }) => file.tasksKey === null) ? 'unknown' as const : files.every(({ file }) => file.tasksKey === first!.file.tasksKey && file.tasks.length === first!.file.tasks.length) ? 'same' as const : 'different' as const;
  const setups = new Map<Run, string>(), scores = new Map<string, number | null>();
  // One string per setup: a file may hold thousands of tries of a setup with a long name.
  const named = files.map(({ file }, f) => file.setups.map((s, i) => { const name = setupLabel(s); return { setup: `file ${f + 1}, setup ${i + 1}, ${name}`, file: f + 1, name }; }));
  const lines = files.map(({ file }, f) => file.tries.map((t, i) => {
    const run = lineOf(t, `${f}/${i}`);
    setups.set(run, named[f]![t.setup - 1]!.setup);
    scores.set(run.trial!, t.score?.value ?? null);
    return run;
  }));
  const part = (name: string, runs: Run[]): Part => {
    const all = partOf('all', name, runs, (trial) => scores.get(trial) ?? null, (r) => setups.get(r)!);
    // The file holds no other measure.
    const measures = all.measures.filter((m) => ['score', 'usdPerSolved'].includes(m.key) || m.setups.some((s) => s.value !== null));
    return { ...all, measures, groups: all.groups.filter(({ key }) => measures.some((m) => m.key === key)) };
  };
  return {
    tasks, judges: unique(files.flatMap(({ file }) => file.tries.flatMap((t) => t.judge?.model ?? []))),
    files: files.map(({ name, file }) => ({ name: escaped(name), tasks: file.tasks.length, setups: file.setups.length, tries: file.tries.length, planned: file.planned })),
    setups: named.flat(), parts: tasks === 'same' ? [part('all', lines.flat())] : lines.map((runs, f) => part(`file ${f + 1}`, runs)),
  };
}

export function compareLines({ tasks, judges, files, parts }: Comparison): string[] {
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  return [
    ...files.map((f, i) => `file ${i + 1}: ${f.name}, ${count(f.tasks, 'task')}, ${count(f.setups, 'setup')}, ${f.tries} of ${f.planned ?? '-'} planned tries`), '',
    ...(tasks === 'same' ? ['The files hold the same tasks, so their numbers can be compared.', ...(judges.length > 1 ? [`More than one model judged (${judges.slice(0, 5).join(', ')}${judges.length > 5 ? ` and ${judges.length - 5} more` : ''}), so a difference in the score may be the judges'.`] : []), '', ...partLines(parts)] : [
      tasks === 'unknown' ? 'The numbers of these files cannot be compared: a file does not say which tasks it holds, so they may differ.' : 'The tasks differ, so the numbers of these files cannot be compared.', 'Each file stands alone:', '',
      ...parts.flatMap((p) => [p.name, ...partLines([p])]),
    ]),
  ].map((line) => escaped(line)).slice(0, -1);
}
