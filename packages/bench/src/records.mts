// The bench runs and their tries as the command shows them (bench runs, bench show), and how a running one is stopped (bench stop). A
// bench run is the lines of bench.jsonl that share its start; its id is that start in digits, and a try's its place among those lines.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escaped } from '@cedarloom/shared/child';
import { holder } from '@cedarloom/shared/lock';
import { redact } from '@cedarloom/shared/redact';
import { sameRepo } from '@cedarloom/shared/repository';
import { median } from '@cedarloom/shared/task-record';
import { benchLines, type Configuration, counts, labelOf, type Run, rowsOf, tokensOf } from '@cedarloom/watcher/bench-lines';
import { stateFolder } from '@cedarloom/shared/state';
import { trialsOf } from './grade.mts';
import { type Advice, adviceOf, type Agreement, agreementOf, brokenOf, cellScore, marksOf, type Named, namedOf, type PaidOff, type Owner, type Part, partsOf, type Score, scoreOf, severitiesOf, stateOf, usdOf } from './measures.mts';
import { type Regression, regressionLine, regressionsOf } from './regression.mts';
import { adviceLine, agreementLines, partLines, shown, table } from './report.mts';
import { BENCH_LOCK, BENCH_RUN } from './run.mts';
import type { Env } from './session.mts';
import { type Changed, changedSince, configOf, regressionPercent, type Today } from './today.mts';
import { isObject } from '@cedarloom/shared/is-object';

// state: running, done, or stopped before its planned tries, then stopped says why where that is known, which only the latest run's state
// file does. ms: from its start to its end, so far for a running one. null for one that ended
// unseen before its first try. setups: each configuration by the name the report gives it, also a planned one without a try. tokens: null where those of a try that counts were not read. usd: null where a try has no price.
export type Summary = { run: string; suite: string; repo: string | null; started: string; ended: string | null; state: 'running' | 'done' | 'stopped'; stopped: string | null; setups: { setup: string; configuration: Configuration }[]; tasks: number; planned: number | null; tries: number; solved: number; ms: number | null; tokens: number | null; usd: number | null };
type Cells = Run['cells'];
type Latest = { suite: string; started: string; pid?: number; ended?: string; stopped?: string | null; repo?: string | null; k?: number; cells?: Cells; planned?: number; best?: number; ranking?: boolean; added?: string; basis?: unknown; at?: { setup: string; since: string }; cut?: string[] };
// live: the state of a run that still runs.
type Recorded = { summary: Summary; lines: Run[]; best: number | undefined; k: number | null; cells: Cells; live: Latest | null };

export const idOf = (started: string) => started.replace(/\D/g, '');

// The state of the latest bench run and whether it still runs: its own process, while that holds the bench's lock, which a run after it
// takes before it writes its state; null without one.
function latest(env: Env): { latest: Latest; running: number | null } | null {
  let state: unknown;
  try { state = JSON.parse(readFileSync(join(stateFolder(env), BENCH_RUN), 'utf8')); } catch (e) { if (e instanceof SyntaxError || (e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  if (!isObject(state) || typeof state['suite'] !== 'string' || typeof state['started'] !== 'string') return null;
  const pid = state['ended'] === undefined ? holder(join(stateFolder(env), BENCH_LOCK)) : null;
  return { latest: state as Latest, running: pid === state['pid'] ? pid : null };
}

// The configurations of a run in the order of its plan, each under the names of its lines (row), one without a line under its own label.
function setupsOf(lines: Run[], cells: Cells, row: (r: Run) => string): Summary['setups'] {
  const ran = Map.groupBy(lines, (r) => labelOf(r.configuration));
  const planned = new Map([...cells, ...lines].map((c) => [labelOf(c.configuration), c.configuration]));
  return [...planned].flatMap(([label, configuration]) => [...new Set(ran.get(label)?.map(row) ?? [label])].map((setup) => ({ setup, configuration })));
}

// Each bench run with its lines, the newest first; the latest one also before its first try.
function recorded(env: Env, now: number): Recorded[] {
  const last = latest(env);
  const byStart = Map.groupBy(benchLines(env).filter((r) => typeof r.started === 'string'), (r) => r.started);
  if (last !== null && !byStart.has(last.latest.started)) byStart.set(last.latest.started, []);
  return [...byStart].toSorted(([a], [b]) => b.localeCompare(a)).map(([started, lines]) => {
    const own = last?.latest.started === started ? last : null, first = lines[0];
    // The plan changes while a run ranks its setups and gets more tries, so the newest one holds: the state file's, else the last line's.
    const running = own !== null && own.running !== null, plan = own?.latest.planned !== undefined ? own.latest : lines.at(-1);
    const k = plan?.k ?? null, cells = plan?.cells ?? [], planned = plan?.planned ?? null;
    const ended = running ? null : own?.latest.ended ?? lines.at(-1)?.at ?? null;
    const stopped = own?.latest.stopped ?? null, row = rowsOf(lines);
    const costs = lines.map(usdOf);
    // The time of the run and of each time it got more tries, from its start to its end, leaving out what lies between.
    const ends = new Map(lines.map((r) => [r.added ?? started, Date.parse(r.at)]));
    if (own !== null && ended !== null) ends.set(own.latest.added ?? started, Date.parse(ended));
    if (running) ends.set(own.latest.added ?? started, now);
    const ms = [...ends].reduce((n, [from, to]) => n + Math.max(0, to - Date.parse(from)), 0);
    return { lines, k, cells, best: plan?.best, live: running ? own.latest : null, summary: {
      run: idOf(started), suite: first?.suite ?? own!.latest.suite, repo: first?.repo ?? own?.latest.repo ?? null, started, ended,
      state: running ? 'running' : stopped !== null || planned === null || lines.length < planned ? 'stopped' : 'done', stopped,
      setups: setupsOf(lines, cells, row), tasks: new Set([...cells, ...lines].map((c) => c.task)).size, planned, tries: lines.length, solved: lines.filter((r) => counts(r) && r.solved).length,
      ms: running || ended !== null ? ms : null, tokens: lines.some((r) => counts(r) && tokensOf(r) === null) ? null : lines.reduce((n, r) => n + (tokensOf(r) ?? 0), 0),
      usd: !costs.length || costs.includes(null) ? null : costs.reduce<number>((n, c) => n + c!, 0),
    } };
  });
}

// Every bench run, the newest first, and what changed of the config of the latest one's repository since it started, null for nothing or
// where that is not known: the document of bench runs --json.
export const runsOf = (env: Env, now = Date.now()): { runs: Summary[]; changed: Changed | null; regressions: Regression[] } => {
  const last = latest(env)?.latest, all = recorded(env, now);
  // A run still under way has not run all its tries, so it is judged once it ended.
  const ended = all.filter((r) => r.summary.state !== 'running').flatMap((r) => r.lines);
  const percent = new Map<string | null, number>();
  const percentOf = (repo: string | null) => percent.get(repo) ?? percent.set(repo, regressionPercent(repo)).get(repo)!;
  return { runs: all.map((r) => r.summary), changed: last?.basis === undefined ? null : changedSince(last.basis, configOf(last.repo ?? null), last.repo ?? null), regressions: regressionsOf(ended, percentOf) };
};

// A try with each of its measures, null for one that was not read. setup: its configuration as the report names it. uncounted: why it
// counts for no configuration, null for one that counts.
function tryOf(r: Run, at: number, setup: string, owner: Owner) {
  const state = stateOf(r);
  return {
    try: at + 1, trial: r.trial ?? null, at: r.at, task: r.task, heading: r.heading ?? null, risk: r.risk ?? null, size: r.size ?? null, language: r.language ?? null, setup, repetition: r.run,
    state, uncounted: r.contaminated ? 'contaminated' as const : state === 'limit' || state === 'failed' ? state : null, error: r.error,
    score: scoreOf(r, owner), checks: r.checks.length ? { passed: r.checks.filter((c) => c === 0).length, total: r.checks.length } : null, olderBroken: brokenOf(r), findings: severitiesOf(r),
    ms: r.wallMs, workingMs: r.waitMs === undefined ? null : r.wallMs - r.waitMs, waitingMs: r.waitMs ?? null, tokens: tokensOf(r), usd: usdOf(r),
    questions: r.questions ?? null, fixRounds: r.rounds ?? null, repeats: r.repeats ?? null, refused: r.refused ?? null,
    files: r.scope?.files ?? null, added: r.scope?.added ?? null, removed: r.scope?.removed ?? null,
  };
}
type Try = ReturnType<typeof tryOf>;

// Whether r ran the configuration used today for its task's risk class, medium without one.
const usesToday = (today: Today) => (r: Run) => { const own = today(r.risk ?? 'medium'); return own !== undefined && labelOf(r.configuration) === labelOf(own); };

// One task of a run at one of its configurations: its tries that count, those solved, the numbers of all of them, those the run planned, and the score.
type Cell = { setup: string; planned: number; tries: number[]; counted: number; solved: number; score: number | null };
type TaskRow = { task: string; heading: string | null; risk: string | null; size: string | null; language: string | null; cells: Cell[] };
function gridOf({ summary, lines, k, cells }: Recorded, owner: Owner): TaskRow[] {
  const row = rowsOf(lines);
  return [...new Set([...cells, ...lines].map((c) => c.task))].map((task) => {
    const own = lines.map((r, i) => ({ r, n: i + 1 })).filter(({ r }) => r.task === task), about = own[0]?.r;
    return { task, heading: about?.heading ?? null, risk: about?.risk ?? null, size: about?.size ?? null, language: about?.language ?? null, cells: summary.setups.map(({ setup, configuration }) => {
      const label = labelOf(configuration), here = own.filter(({ r }) => row(r) === setup), runs = here.map(({ r }) => r), counted = runs.filter(counts);
      // Under two names, as after a new model, the tries still to come are those of neither.
      const alone = summary.setups.filter((s) => labelOf(s.configuration) === label).length === 1;
      const cell = cells.find((c) => c.task === task && labelOf(c.configuration) === label);
      return { setup, planned: alone && cell !== undefined ? cell.tries ?? k ?? here.length : here.length, tries: here.map(({ n }) => n), counted: counted.length, solved: counted.filter((r) => r.solved).length, score: cellScore(runs, owner) };
    }) };
  });
}

// Where each setup of a run stands: at work on the try the run started last, ended once its planned tries are recorded, the run is over or
// cut it off, else waiting; its recorded tries; and what those left would likely take, by the median time of the error-free runs of its
// configuration in the suite and repository (all), null without one.
type Progress = { setup: string; state: 'waiting' | 'working' | 'ended'; tries: number; msLeft: number | null };
function progressOf({ summary, lines, k, cells, live }: Recorded, all: Run[], now: number): (setup: Summary['setups'][number]) => Progress {
  const row = rowsOf(lines);
  return ({ setup, configuration }) => {
    const label = labelOf(configuration), here = lines.filter((r) => labelOf(r.configuration) === label), tries = here.filter((r) => row(r) === setup).length;
    const left = cells.filter((c) => labelOf(c.configuration) === label).reduce((n, c) => n + (c.tries ?? k ?? 0), 0) - here.length;
    // Under two names, as after a new model, the tries still to come are those of the newest.
    const newest = here.length === 0 || row(here.at(-1)!) === setup;
    if (live === null || !newest || live.cut?.includes(label)) return { setup, state: 'ended', tries, msLeft: 0 };
    // Until the setups are ranked, one with its planned tries may get more.
    if (left <= 0) return live.ranking ? { setup, state: 'waiting', tries, msLeft: null } : { setup, state: 'ended', tries, msLeft: 0 };
    const at = live.at?.setup === label ? live.at : undefined;
    const times = all.filter((r) => r.error === null && r.suite === summary.suite && sameRepo(r.repo, summary.repo) && labelOf(r.configuration) === label).map((r) => r.wallMs);
    const each = times.length ? median(times) : null;
    // What the try under way has taken counts off; between two tries, the one the run names is recorded already.
    const spent = at && here.every((r) => r.at < at.since) ? Math.max(0, now - Date.parse(at.since)) : 0;
    return { setup, state: at ? 'working' : 'waiting', tries, msLeft: each === null ? null : Math.round(each * left - Math.min(each, spent)) };
  };
}

// One bench run in full: the document of bench show <run> --json. setups: today says whether the owner's config uses it now, unbeaten and
// worse its marks (marksOf), with where it stands (progressOf); efforts up to which effort more paid off. advice: what
// the numbers say to do (adviceOf). named: the best, cheapest and fastest setup (namedOf). tasks: each task with its cell per configuration. parts holds the measures of all its tries, then per risk class, size
// and language; judge how often the judge's score is the owner's, over the tries of every run.
export type Shown = { run: Summary; advice: Advice; named: Named[]; efforts: PaidOff[]; setups: (Progress & { configuration: Configuration; today: boolean; unbeaten: boolean; worse: boolean; models: string[]; reviewModels: string[]; cedarloom: string | null; agentVersions: string[] })[]; tasks: TaskRow[]; parts: Part[]; judge: Agreement; tries: Try[] };
// One try in full: the document of bench show <run> <try> --json. kept says whether its folder is there; output, changes and log are its checks'
// output, its final diff and its transcript from there, each with every secret of a known shape redacted; cut names those longer than
// SHOWN characters, of which the document holds the last ones, of the diff the first.
const SHOWN = 1_000_000;
export type ShownTry = { run: Summary; try: Try & { configuration: Configuration; settings: Record<string, unknown> | null; models: string[]; reviewModels: string[]; cedarloom: string | null; agentVersion: string | null; defects: { severity: string; text: string }[] | null; judge: { score: number; reason: string; by: string } | null; statuses: (number | null)[]; spend: { agent: string; model: string; tokens: Run['tokens']; usd: number | null }[] | null; kept: 'kept' | 'deleted' | 'never'; folder: string | null; output: string | null; changes: string | null; log: string | null; cut: string[] } };

export const recordedRun = (env: Env, id: string, now = Date.now()) => {
  const run = recorded(env, now).find((r) => r.summary.run === id);
  if (run === undefined) throw new Error(`no bench run ${escaped(id)}: cedarloom bench runs lists them`);
  return run;
};
const distinct = (lists: (string[] | undefined)[]) => [...new Set(lists.flatMap((l) => l ?? []))].toSorted();

export function showRun(env: Env, id: string, owner: Owner, today: Today, now = Date.now()): Shown {
  const run = recordedRun(env, id, now), { summary, lines } = run, row = rowsOf(lines), used = usesToday(today);
  const all = benchLines(env), progress = progressOf(run, all, now), { unbeaten, worse, efforts } = marksOf(lines, owner);
  return {
    run: summary, advice: adviceOf(lines, owner, used), named: namedOf(lines, owner), efforts,
    setups: summary.setups.map((one) => {
      const { setup, configuration } = one, own = lines.filter((r) => row(r) === setup);
      return { ...progress(one), configuration, unbeaten: unbeaten.includes(setup), worse: worse.includes(setup), today: own.length > 0 && own.every(used), models: distinct(own.map((r) => r.models)), reviewModels: distinct(own.map((r) => r.reviewModels)), cedarloom: own[0]?.plugin?.version ?? null, agentVersions: distinct(own.map((r) => (r.agentVersion ? [r.agentVersion] : []))) };
    }),
    tasks: gridOf(run, owner), parts: partsOf(lines, owner), judge: agreementOf(all, owner), tries: lines.map((r, i) => tryOf(r, i, row(r), owner)),
  };
}

// The suite, tasks, configurations, tries per task and best of a recorded run, for a run of the same plan, to add tries to it and to
// grade it again. Refused in
// another repository than its own (repo, the current one's origin), whose suite of that name holds other tasks.
export function planned(env: Env, id: string, repo: string | undefined, now = Date.now()): { suite: string; started: string; cells: Cells; k: number; best: number | undefined } {
  const { summary, cells, k, best } = recordedRun(env, id, now);
  if (summary.repo !== null && !sameRepo(summary.repo, repo)) throw new Error(`the bench run ${id} is one of ${escaped(summary.repo)}: run this in its clone`);
  if (k === null || !cells.length) throw new Error(`the bench run ${id} records no plan`);
  return { suite: summary.suite, started: summary.started, cells, k, best };
}

export function showTry(env: Env, id: string, n: number, owner: Owner, now = Date.now()): ShownTry {
  const { summary, lines } = recordedRun(env, id, now), r = lines[n - 1];
  if (r === undefined) throw new Error(`the bench run ${id} has no try ${n}: it holds ${lines.length}`);
  const folder = r.trial === undefined ? null : join(trialsOf(env, r.suite), r.trial), kept = folder === null ? 'never' : existsSync(folder) ? 'kept' : 'deleted';
  const text = (name: string) => { try { return kept === 'kept' ? redact(readFileSync(join(folder!, name), 'utf8')) : null; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; } };
  const output = text('checks.txt'), changes = text('diff.patch'), log = text('transcript.txt');
  const cut = Object.entries({ output, changes, log }).flatMap(([name, all]) => ((all?.length ?? 0) > SHOWN ? [name] : []));
  return { run: summary, try: { ...tryOf(r, n - 1, rowsOf(lines)(r), owner), configuration: r.configuration, settings: r.settings ?? null, models: r.models ?? [], reviewModels: r.reviewModels ?? [], cedarloom: r.plugin?.version ?? null, agentVersion: r.agentVersion ?? null, defects: r.defects ?? null, judge: r.judge ?? null, statuses: r.checks, spend: r.spend ?? null, kept, folder: kept === 'kept' ? folder : null, output: output?.slice(-SHOWN) ?? null, changes: changes?.slice(0, SHOWN) ?? null, log: log?.slice(-SHOWN) ?? null, cut } };
}

const minutes = (ms: number | null) => shown(ms, 'ms');
const used = (tokens: number | null) => `${tokens ?? '-'} tokens`;
const scored = (score: Score | null) => (score === null ? 'not scored' : `${score.value.toFixed(2)} by ${score.by === 'owner' ? 'you' : score.by === 'judge' ? 'the judge' : 'its checks'}${score.reason === null ? '' : `: ${escaped(score.reason)}`}`);
const summaryLine = (s: Summary) => `${s.state}${s.stopped === null ? '' : ` (${escaped(s.stopped)})`}, ${s.solved} of ${s.tries} tries solved${s.planned === null ? '' : `, ${s.planned} planned`}, ${minutes(s.ms)}, ${used(s.tokens)}, ${shown(s.usd, 'usd')}`;

export function runsLines({ runs, changed, regressions }: ReturnType<typeof runsOf>): string[] {
  if (!runs.length) return ['no bench run is recorded'];
  return table([['RUN', 'SUITE', 'STATE', 'SETUPS', 'SOLVED', 'TRIES', 'TIME', 'TOKENS', 'COST'], ...runs.map((s) => [s.run, escaped(s.suite), s.state, String(s.setups.length), String(s.solved), `${s.tries}/${s.planned ?? '-'}`, minutes(s.ms), String(s.tokens ?? '-'), shown(s.usd, 'usd')])]).concat(regressions.map(regressionLine), changed === null ? [] : ['', `changed since the last run: ${[...changed.parts, ...changed.models.map((m) => `new model ${escaped(m)}`)].join(', ')}`]);
}

const STATE = { waiting: 'waiting', working: 'at work', ended: 'ended' };
// While the run runs, where each setup stands; then its marks.
function setupLines({ run, setups, tasks, efforts }: Shown): string[] {
  const planned = (setup: string) => tasks.reduce((n, t) => n + t.cells.find((c) => c.setup === setup)!.planned, 0);
  const marked = (title: string, mark: 'unbeaten' | 'worse') => { const own = setups.filter((s) => s[mark]); return own.length ? [`${title}: ${own.map((s) => s.setup).join(', ')}`] : []; };
  return [
    ...(run.state === 'running' ? setups.map((s) => `${s.setup}: ${STATE[s.state]}, ${s.tries} of ${planned(s.setup)} tries ended${s.state === 'ended' ? '' : s.msLeft === null ? ', time left unknown' : `, about ${minutes(s.msLeft)} left`}`) : []),
    ...marked('no other beats in score and cost', 'unbeaten'), ...marked('clearly worse than the best and beaten at its cost', 'worse'),
    ...efforts.map((e) => `more effort paid off up to ${escaped(e.upTo)} for ${escaped(`${e.agent}/${e.model}`)}: ${e.setup}`),
  ];
}

export function showLines(one: Shown): string[] {
  const { run, advice, named, parts, judge, tries } = one;
  return [
    `${escaped(run.suite)} ${run.run}: ${summaryLine(run)}`, adviceLine(advice), ...named.map((n) => `${n.as}${n.clear ? '' : ', too close to call'}: ${n.setup}`), ...setupLines(one), '',
    ...partLines(parts.filter((p) => p.by === 'all' && p.setups.length)),
    ...table([['TRY', 'TASK', 'SETUP', 'STATE', 'SCORE', 'TIME', 'TOKENS', 'COST'], ...tries.map((t) => [String(t.try), escaped(t.heading === null ? t.task : `${t.task} ${t.heading}`), t.setup, `${t.state}${t.uncounted === null ? '' : t.uncounted === 'contaminated' ? ', not counted: contaminated' : ', not counted'}`, t.score === null ? 'not scored' : t.score.value.toFixed(2), minutes(t.ms), String(t.tokens ?? '-'), shown(t.usd, 'usd')])]),
    ...agreementLines(judge),
  ];
}

const LOG_LINES = 100;
export function tryLines({ run, try: t }: ShownTry): string[] {
  const n = (v: number | null) => (v === null ? '-' : String(v));
  const block = (title: string, text: string | null) => (text === null ? [] : ['', `${title}:`, ...text.trimEnd().split('\n').map((l) => escaped(l))]);
  const log = t.log?.trimEnd().split('\n') ?? [];
  return [
    `${escaped(run.suite)} ${run.run} try ${t.try}: ${escaped(t.task)}${t.heading === null ? '' : ` ${escaped(t.heading)}`}`,
    `setup: ${labelOf(t.configuration)}${t.models.length ? `, on ${t.models.join(' and ')}` : ''}${t.reviewModels.length ? `, reviewed by ${t.reviewModels.join(' and ')}` : ''}, CedarLoom ${t.cedarloom ?? '-'}, agent ${t.agentVersion ?? '-'}`,
    `result: ${t.state}${t.error === null ? '' : `, ${escaped(t.error)}`}${t.uncounted === null ? '' : `; not counted: ${{ contaminated: 'the worker may have read the answer', limit: 'its usage limit or sign-in ended it', failed: 'the bench could not run or read it' }[t.uncounted]}`}`,
    `score: ${scored(t.score)}`,
    `checks: ${t.checks === null ? '-' : `${t.checks.passed} of ${t.checks.total} passed`}, older ones broken ${n(t.olderBroken)}`,
    `findings: ${t.findings === null ? '-' : `${t.findings.blocking} blocking, ${t.findings.important} important, ${t.findings.minor} minor`}`,
    ...(t.defects ?? []).map((d) => `  ${d.severity}: ${escaped(d.text)}`),
    `time: ${minutes(t.ms)}, working ${shown(t.workingMs, 'ms')}, waiting ${shown(t.waitingMs, 'ms')}`,
    `cost: ${used(t.tokens)}, ${shown(t.usd, 'usd')}`,
    `questions ${n(t.questions)}, fix rounds ${n(t.fixRounds)}, repeated calls ${n(t.repeats)}, refused calls ${n(t.refused)}`,
    `changes: ${t.files === null ? '-' : `${t.files} files, +${t.added} -${t.removed}`}`,
    ...(t.kept === 'kept' ? [`folder: ${t.folder}`] : [`its output, changes and log were ${t.kept === 'deleted' ? 'deleted' : 'not kept'}`]),
    ...block('check output', t.output), ...block('changes', t.changes),
    ...block(log.length > LOG_LINES ? `log, its last ${LOG_LINES} of ${log.length} lines` : 'log', t.log === null ? null : log.slice(-LOG_LINES).join('\n')),
  ];
}

// Stops the running bench run, with an id only that one: its process ends its current try, which it does not record, and keeps those that finished.
export function stop(env: Env, id?: string): string {
  const last = latest(env);
  if (last === null || last.running === null) throw new Error('no bench run is running');
  if (id !== undefined && idOf(last.latest.started) !== id) throw new Error(`the bench run ${escaped(id)} is not running`);
  process.kill(last.running, 'SIGTERM');
  return `the bench run ${idOf(last.latest.started)} stops; its finished tries stay`;
}
