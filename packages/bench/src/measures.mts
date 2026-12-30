// The measures that decide between the configurations of a bench: what each try gives, and per configuration its value with a likely
// range, the best one and what a clear answer would take. The report and the runs' JSON read them here, so both say the same.
import { HOSTS } from '@cedarloom/hosts/registry';
import { RISKS, SIZES } from '@cedarloom/shared/ranks';
import { counts, labelOf, MARGIN, type Run, rowsOf, SEVERITIES, SIGN_TASKS, t975, taskKey, tokensOf } from '@cedarloom/watcher/bench-lines';
import { median } from '@cedarloom/shared/task-record';

// The owner's score of a try from 0 to 1 by its trial, null where they gave none.
export type Owner = (trial: string) => number | null;
export type Score = { value: number; by: 'owner' | 'judge' | 'checks'; reason: string | null };

// What ended a run: solved or not by its checks, stopped at its cap or time limit, crashed, or cut off by its usage limit or the bench.
// An error of a line without its cause counts for nothing, as one of the bench's.
export const stateOf = (r: Run) => (r.error !== null ? ({ crash: 'crashed', halt: 'limit', bench: 'failed' } as const)[r.failure ?? 'bench'] : r.capped ? 'capped' as const : r.timedOut ? 'timed out' as const : r.solved ? 'solved' as const : 'unsolved' as const);

// Whether more than one in ten of the runs that count ended by a crash, their time limit or their token cap: such a setup is never advised.
const FAILS_OFTEN = 0.1;
export const failsOften = (runs: Run[]) => { const counted = runs.filter(counts); return counted.filter((r) => ['crashed', 'timed out', 'capped'].includes(stateOf(r))).length > FAILS_OFTEN * counted.length; };

// The score of a run: the owner's where they gave one; 0 for one that counts and solved nothing; else the judge's; null for none.
export function scoreOf(r: Run, owner: Owner): Score | null {
  const own = r.trial === undefined ? null : owner(r.trial);
  if (own !== null) return { value: own, by: 'owner', reason: null };
  const state = stateOf(r);
  if (state === 'limit' || state === 'failed') return null;
  if (state !== 'solved') return { value: 0, by: 'checks', reason: r.error ?? { unsolved: 'a check failed', capped: 'its token cap stopped it', 'timed out': 'its time limit stopped it', crashed: null }[state] };
  return r.judge === undefined ? null : { value: r.judge.score, by: 'judge', reason: r.judge.reason };
}

// Its list-price dollars; null where one of its models has no price or its cost was not read, 0 for a crash
// that used no token.
export const usdOf = (r: Run): number | null => (r.spend ?? []).reduce<number | null>((n, s) => (n === null || s.usd === null ? null : n + s.usd), r.spend === undefined && tokensOf(r) !== 0 ? null : 0);

// The checks that passed at the task's start and fail now; null where they were not run or read.
export const brokenOf = (r: Run): number | null => (r.before === undefined || r.before.length !== r.checks.length ? null : r.checks.filter((code, i) => r.before![i] && code !== 0).length);
export const severitiesOf = (r: Run) => (r.defects === undefined ? null : Object.fromEntries(SEVERITIES.map((s) => [s, r.defects!.filter((d) => d.severity === s).length])) as Record<(typeof SEVERITIES)[number], number>);

type Unit = 'share' | 'score' | 'count' | 'ms' | 'tokens' | 'usd';
// How a measure joins the values of a configuration's tries: mean, the mean over tasks of each task's mean; solved, their sum per solved
// try; every, the share of tasks with 1 in every try; spread, the mean over tasks of the standard deviation between a task's tries;
// median and slowest, the median and the 90th percentile (nearest rank) of all tries, which give no range.
type Join = 'mean' | 'solved' | 'every' | 'spread' | 'median' | 'slowest';
type Tried = { r: Run; score: Score | null };
type Measure = { key: string; group: string; unit: Unit; better: 'high' | 'low'; join: Join; of: (t: Tried) => number | null };
const is = (state: ReturnType<typeof stateOf>) => ({ r }: Tried) => (stateOf(r) === state ? 1 : 0);
const severity = (s: (typeof SEVERITIES)[number]) => ({ r }: Tried) => severitiesOf(r)?.[s] ?? null;
// A crashed run may have been stopped before it began its work, so its time says nothing of the configuration's.
const ms = ({ r }: Tried) => (r.error === null ? r.wallMs : null);
const m = (group: string, key: string, unit: Unit, better: 'high' | 'low', of: Measure['of'], join: Join = 'mean'): Measure => ({ key, group, unit, better, join, of });
export const MEASURES: Measure[] = [
  m('quality', 'solved', 'share', 'high', ({ r }) => (r.solved ? 1 : 0)),
  m('quality', 'score', 'score', 'high', ({ score }) => score?.value ?? null),
  m('quality', 'checksPassed', 'share', 'high', ({ r }) => (r.checks.length ? r.checks.filter((c) => c === 0).length / r.checks.length : null)),
  m('quality', 'olderBroken', 'count', 'low', ({ r }) => brokenOf(r)),
  m('quality', 'blocking', 'count', 'low', severity('blocking')),
  m('quality', 'important', 'count', 'low', severity('important')),
  m('quality', 'minor', 'count', 'low', severity('minor')),
  m('reliability', 'solvedEveryTry', 'share', 'high', ({ r }) => (r.solved ? 1 : 0), 'every'),
  m('reliability', 'crashed', 'share', 'low', is('crashed')),
  m('reliability', 'timedOut', 'share', 'low', is('timed out')),
  m('reliability', 'capped', 'share', 'low', is('capped')),
  m('stability', 'scoreSpread', 'score', 'low', ({ score }) => score?.value ?? null, 'spread'),
  m('stability', 'timeSpread', 'ms', 'low', ms, 'spread'),
  m('stability', 'costSpread', 'usd', 'low', ({ r }) => usdOf(r), 'spread'),
  m('time', 'time', 'ms', 'low', ms),
  m('time', 'working', 'ms', 'low', (t) => (t.r.waitMs === undefined || ms(t) === null ? null : t.r.wallMs - t.r.waitMs)),
  m('time', 'waiting', 'ms', 'low', (t) => (ms(t) === null ? null : t.r.waitMs ?? null)),
  m('time', 'medianTime', 'ms', 'low', ms, 'median'),
  m('time', 'slowestTenth', 'ms', 'low', ms, 'slowest'),
  m('cost', 'tokensPerSolved', 'tokens', 'low', ({ r }) => tokensOf(r), 'solved'),
  m('cost', 'usdPerSolved', 'usd', 'low', ({ r }) => usdOf(r), 'solved'),
  m('independence', 'questions', 'count', 'low', ({ r }) => r.questions ?? null),
  m('independence', 'fixRounds', 'count', 'low', ({ r }) => r.rounds ?? null),
  m('independence', 'repeats', 'count', 'low', ({ r }) => r.repeats ?? null),
  m('independence', 'refused', 'count', 'low', ({ r }) => r.refused ?? null),
  m('scope', 'files', 'count', 'low', ({ r }) => r.scope?.files ?? null),
  m('scope', 'lines', 'count', 'low', ({ r }) => (r.scope === undefined ? null : r.scope.added + r.scope.removed)),
];

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => sum(xs) / xs.length;
// A measure's part of each task: the value is the sum of the ys over the sum of the xs, a mean with each x 1. null where it has none, or
// where the cost or score of one of its tries is not known: the others alone would read too low, as failed tries always have a score.
type Parts = Map<string, { y: number; x: number }>;
function sharesOf(measure: Measure, tries: Tried[]): Parts | null {
  const parts: Parts = new Map();
  for (const [task, own] of Map.groupBy(tries, (t) => taskKey(t.r))) {
    const all = own.map(measure.of), read = all.filter((v) => v !== null);
    if ((measure.join === 'solved' || measure.unit === 'score' || measure.unit === 'usd') && read.length < all.length) return null;
    if (measure.join === 'solved') {
      parts.set(task, { y: sum(read), x: own.filter((t) => t.r.solved).length });
    } else if (measure.join === 'spread') {
      const middle = mean(read);
      if (read.length > 1) parts.set(task, { y: Math.sqrt(sum(read.map((v) => (v - middle) ** 2)) / (read.length - 1)), x: 1 });
    } else if (read.length) parts.set(task, { y: measure.join === 'every' ? Math.min(...read) : mean(read), x: 1 });
  }
  return sum([...parts.values()].map((p) => p.x)) > 0 ? parts : null;
}
const ratio = (parts: { y: number; x: number }[]) => sum(parts.map((p) => p.y)) / sum(parts.map((p) => p.x));

// The value of parts with its 95% interval clustered by task, as the solve rate's (report): the standard error of a ratio by its
// linearization, which for a mean is s / sqrt(n). No interval with fewer than 2 tasks.
function rangeOf(parts: Parts, unit: Unit): { value: number; low: number | null; high: number | null } {
  const ps = [...parts.values()], n = ps.length, value = ratio(ps);
  if (n < 2) return { value, low: null, high: null };
  const half = t975(n - 1) * Math.sqrt(n / (n - 1) * sum(ps.map((p) => (p.y - value * p.x) ** 2))) / sum(ps.map((p) => p.x));
  const top = unit === 'share' || unit === 'score' ? 1 : Infinity;
  return { value, low: Math.max(0, value - half), high: Math.min(top, value + half) };
}

// The value of a and of b on the tasks both have, with the half width of the paired 95% interval of their difference; flat: each task
// differs the same, so it has no width. null with fewer than 2 shared tasks or a side without a value.
function paired(a: Parts, b: Parts): { a: number; b: number; tasks: number; half: number; flat: boolean } | null {
  const both = [...a.keys()].filter((t) => b.has(t)), n = both.length;
  const [pa, pb] = [both.map((t) => a.get(t)!), both.map((t) => b.get(t)!)];
  const [xa, xb] = [sum(pa.map((p) => p.x)) / n, sum(pb.map((p) => p.x)) / n];
  if (n < 2 || !xa || !xb) return null;
  const [ra, rb] = [ratio(pa), ratio(pb)];
  const each = pa.map((p, i) => (p.y - ra * p.x) / xa - (pb[i]!.y - rb * pb[i]!.x) / xb);
  const half = t975(n - 1) * Math.sqrt(sum(each.map((d) => d ** 2)) / (n - 1) / n);
  // Rounding leaves a last bit: 3/10 - 1/10 and 2/10 differ in it.
  return { a: ra, b: rb, tasks: n, half, flat: half < 1e-9 * Math.max(1, Math.abs(ra - rb)) };
}

// Whether a is better than b (won) or worse (lost) on the tasks both have, by the paired interval of report, and else how many times the tries per task would
// likely tell them apart: the interval narrows with the square root of the tries. A lower bound, as the spread between tasks does not
// shrink with them; null where more tries cannot tell: fewer than 2 shared tasks, no difference, or one and the same on each task.
function apart(a: Parts, b: Parts, better: 'high' | 'low'): { result: 'won' | 'lost' | 'open'; factor: number | null } {
  const p = paired(a, b);
  if (p === null) return { result: 'open', factor: null };
  const difference = Math.abs(p.a - p.b), side = p.a > p.b === (better === 'high') ? 'won' as const : 'lost' as const;
  if (difference < 1e-9) return { result: 'open', factor: null };
  if (p.flat) return { result: p.tasks >= SIGN_TASKS ? side : 'open', factor: null };
  // On the shared tasks a trails, so more tries would not show it ahead.
  return { result: difference > p.half ? side : 'open', factor: side === 'won' ? (p.half / difference) ** 2 : null };
}

// The measures a diff and a factor's rows show: the solve rate, then the tokens, time and dollars per solved task.
export const PER_SOLVED: Measure[] = [
  MEASURES.find((x) => x.key === 'solved')!,
  MEASURES.find((x) => x.key === 'tokensPerSolved')!,
  m('time', 'timePerSolved', 'ms', 'low', ({ r }) => r.wallMs, 'solved'),
  MEASURES.find((x) => x.key === 'usdPerSolved')!,
];
const partsFor = (measure: Measure, runs: Run[]) => sharesOf(measure, runs.filter(counts).map((r) => ({ r, score: null })));
// One of PER_SOLVED over the tries of runs that count, with its range clustered by task; null where it has none.
export function valueOf(measure: Measure, runs: Run[]) {
  const parts = partsFor(measure, runs);
  return parts && rangeOf(parts, measure.unit);
}
// The tries of before and of after that count, on the tasks with such a try in both.
export function shared(before: Run[], after: Run[]): [Run[], Run[]] {
  const [a, b] = [before.filter(counts), after.filter(counts)], [inA, inB] = [new Set(a.map(taskKey)), new Set(b.map(taskKey))];
  return [a.filter((r) => inB.has(taskKey(r))), b.filter((r) => inA.has(taskKey(r)))];
}
// One of PER_SOLVED of before and of after on the tasks both ran, and after less before with its paired 95% interval; separable when
// that holds no 0, with the same difference on each task only from SIGN_TASKS tasks on. null where it has no such pair.
export function changeOf(measure: Measure, before: Run[], after: Run[]) {
  const [a, b] = shared(before, after).map((runs) => partsFor(measure, runs)) as [Parts | null, Parts | null], p = a && b && paired(a, b);
  if (!p) return null;
  const difference = p.b - p.a, low = difference - p.half, high = difference + p.half;
  return { tasks: p.tasks, before: p.a, after: p.b, difference, low, high, separable: (low > 0 || high < 0) && (!p.flat || p.tasks >= SIGN_TASKS) };
}

// The most tries per task a suite runs (--k).
const MAX_K = 99;
// What a clear answer would take: further tries, their dollars (null where one has no price) and their time.
type More = { tries: number; usd: number | null; ms: number };
export type Row = { key: string; group: string; unit: Unit; better: 'high' | 'low'; best: string | null; verdict: 'clear' | 'close' | null; more: More | null; setups: { setup: string; value: number | null; low: number | null; high: number | null }[] };

// The row of measure over the tries of each configuration: each one's value and likely range, the best one (none on a tie at the top, with
// one configuration to compare, or where another is clearly better on the tasks both have), and whether it is clearly better than every other.
// A configuration that solved nothing is never the best, so where it reads better, as in time, it is left out of the comparison.
function rowFor(measure: Measure, tries: Tries): Row {
  const { key, group, unit, better, join } = measure;
  const parts = new Map([...tries].map(([setup, own]) => [setup, sharesOf(measure, own)]));
  const setups = [...tries].map(([setup, own]) => {
    const found = parts.get(setup);
    if (!found) return { setup, value: null, low: null, high: null };
    if (join !== 'median' && join !== 'slowest') return { setup, ...rangeOf(found, unit) };
    const all = own.map(measure.of).filter((v) => v !== null).toSorted((a, b) => a - b);
    return { setup, value: join === 'median' ? median(all) : all[Math.ceil(all.length * 0.9) - 1]!, low: null, high: null };
  });
  const solves = (setup: string) => tries.get(setup)!.some((t) => t.r.solved);
  const valued = setups.filter((s): s is typeof s & { value: number } => s.value !== null).toSorted((a, b) => (better === 'high' ? b.value - a.value : a.value - b.value));
  const first = valued.find((s) => solves(s.setup));
  const rest = first === undefined ? [] : valued.slice(valued.indexOf(first) + 1).filter((s) => solves(s.setup) || Math.abs(s.value - first.value) >= 1e-9), [second] = rest;
  const base = { key, group, unit, better, setups };
  if (first === undefined || second === undefined) return { ...base, best: null, verdict: null, more: null };
  const best = Math.abs(first.value - second.value) < 1e-9 ? null : first.setup;
  if (join === 'median' || join === 'slowest') return { ...base, best, verdict: null, more: null };
  const others = rest.map((s) => ({ setup: s.setup, ...apart(parts.get(first.setup)!, parts.get(s.setup)!, better) })), open = others.filter((o) => o.result === 'open');
  if (best === null || others.some((o) => o.result === 'lost')) return { ...base, best: null, verdict: 'close', more: null };
  // A setup that solved a task but has no value may be the better one.
  if (setups.some((s) => s.value === null && solves(s.setup))) return { ...base, best, verdict: 'close', more: null };
  if (!open.length) return { ...base, best, verdict: 'clear', more: null };
  const own = tries.get(first.setup)!, tasks = parts.get(first.setup)!.size, k = own.length / tasks;
  const wanted = open.some((o) => o.factor === null) ? null : Math.ceil(k * Math.max(...open.map((o) => o.factor!)));
  if (wanted === null || wanted > MAX_K) return { ...base, best, verdict: 'close', more: null };
  const each = Math.max(1, Math.ceil((wanted - k) * tasks)), again = [own, ...open.map((o) => tries.get(o.setup)!)];
  const costs = again.map((t) => t.map(({ r }) => usdOf(r)));
  return { ...base, best, verdict: 'close', more: { tries: each * again.length, usd: costs.flat().includes(null) ? null : each * sum(costs.map((c) => mean(c as number[]))), ms: Math.round(each * sum(again.map((t) => mean(t.map(({ r }) => r.wallMs))))) } };
}

// One part of runs: all of them, or those of a risk class, size or language. setups: each configuration's tasks, counted tries, those
// solved, and the tries that count for nothing (counts). groups: the measure that stands for each group.
export type Part = { by: 'all' | 'risk' | 'size' | 'language'; name: string; setups: { setup: string; tasks: number; tries: number; solved: number; uncounted: number }[]; groups: { group: string; key: string }[]; measures: Row[] };
// The measures that may stand for a group, the first one that each configuration with a solved try has a value of.
const HEADLINES: Record<string, string[]> = { quality: ['score', 'solved'], reliability: ['solvedEveryTry'], stability: ['scoreSpread', 'timeSpread'], time: ['time'], cost: ['usdPerSolved', 'tokensPerSolved'], independence: ['questions', 'fixRounds', 'repeats'], scope: ['lines'] };
type Tries = Map<string, Tried[]>;
const solvers = (tries: Tries): Tries => new Map([...tries].filter(([, own]) => own.some((t) => t.r.solved)));
const known = (row: Row, tries: Tries) => row.setups.every((s) => s.value !== null || !solvers(tries).has(s.setup));
const headline = (keys: string[], rows: Row[], tries: Tries) => keys.map((key) => rows.find((row) => row.key === key)!).find((row) => known(row, tries) && row.setups.some((s) => s.value !== null))?.key ?? keys.at(-1)!;
const triesOf = (runs: Run[], owner: Owner, row: (r: Run) => string): Tries => new Map([...Map.groupBy(runs, row)].map(([setup, own]) => [setup, own.filter(counts).map((r) => ({ r, score: scoreOf(r, owner) }))]));
export function partOf(by: Part['by'], name: string, runs: Run[], owner: Owner, row: (r: Run) => string): Part {
  const all = Map.groupBy(runs, row), tries = triesOf(runs, owner, row);
  const measures = MEASURES.map((measure) => rowFor(measure, tries));
  return {
    by, name,
    setups: [...all].map(([setup, own]) => { const counted = own.filter(counts); return { setup, tasks: new Set(counted.map(taskKey)).size, tries: counted.length, solved: counted.filter((r) => r.solved).length, uncounted: own.length - counted.length }; }),
    groups: Object.entries(HEADLINES).map(([group, keys]) => ({ group, key: headline(keys, measures, tries) })),
    measures,
  };
}

// The parts of runs: all, also before the first run, then each risk class, size and language with runs; unknown names those without one, and a size or language is
// left out where no run has one.
export function partsOf(runs: Run[], owner: Owner): Part[] {
  const row = rowsOf(runs);
  const by = (kind: 'risk' | 'size' | 'language', order: (name: string) => number): Part[] => {
    const parts = Map.groupBy(runs, (r) => r[kind] ?? 'unknown');
    if (kind !== 'risk' && parts.size === 1 && parts.has('unknown')) return [];
    return [...parts].toSorted(([a], [b]) => order(a) - order(b) || a.localeCompare(b)).map(([name, own]) => partOf(kind, name, own, owner, row));
  };
  const at = (list: readonly string[]) => (name: string) => (list.includes(name) ? list.indexOf(name) : list.length);
  return [partOf('all', 'all', runs, owner, row), ...by('risk', at(RISKS)), ...by('size', at(SIZES)), ...by('language', at([]))];
}

// What the numbers of runs advise. use: take setup; keep: setup is the one used today; close: too close to call, setup the one used today
// where it ran, which stays; alone: fewer than two configurations with a try that counts; unsolved: none solved a task. reason:
// setup, never one that fails often, is clearly the better one, or solves about as much (at most MARGIN below the best) and is clearly cheaper; measure, value and
// other say by which measure and against which next best configuration.
export type Advice = { kind: 'use' | 'keep' | 'close' | 'alone' | 'unsolved'; setup: string | null; reason: 'quality' | 'cost' | null; measure: string | null; value: number | null; other: { setup: string; value: number } | null };
export function adviceOf(runs: Run[], owner: Owner, today: (r: Run) => boolean): Advice {
  const row = rowsOf(runs), tries = new Map([...triesOf(runs, owner, row)].filter(([, own]) => own.length)), able = solvers(tries);
  // The setups used today, two where the model's alias moved during the run: each of their tries ran as one of today, as bench show marks them.
  const used = [...Map.groupBy(runs, row)].filter(([, own]) => own.every(today)).map(([setup]) => setup), none = { setup: null, reason: null, measure: null, value: null, other: null };
  if (tries.size < 2) return { kind: 'alone', ...none };
  if (!able.size) return { kind: 'unsolved', ...none };
  const rowOf = (key: string, of: Tries) => rowFor(MEASURES.find((measure) => measure.key === key)!, of);
  const won = (reason: 'quality' | 'cost', found: Row): Advice => {
    const value = found.setups.find((s) => s.setup === found.best)!.value!;
    const next = found.setups.filter((s): s is typeof s & { value: number } => s.setup !== found.best && s.value !== null).toSorted((a, b) => (found.better === 'high' ? b.value - a.value : a.value - b.value))[0]!;
    return { kind: used.includes(found.best!) ? 'keep' : 'use', setup: found.best, reason, measure: found.key, value, other: { setup: next.setup, value: next.value } };
  };
  // Those that fail often are left out, unless that leaves none to compare with.
  const fit = new Map([...tries].filter(([, own]) => !failsOften(own.map(({ r }) => r)))), of = fit.size < 2 ? tries : fit;
  const keys = HEADLINES['quality']!, quality = rowOf(headline(keys, keys.map((key) => rowOf(key, of)), of), of);
  if (quality.verdict === 'clear' && fit.has(quality.best!)) return won('quality', quality);
  const best = Math.max(...quality.setups.map((s) => s.value ?? 0));
  const near = new Map([...able].filter(([setup]) => fit.has(setup) && quality.setups.find((s) => s.setup === setup)!.value! >= best - MARGIN));
  const cost = HEADLINES['cost']!.map((key) => rowOf(key, near)).find((r) => known(r, near));
  if (cost?.verdict === 'clear') return won('cost', cost);
  // One that solved nothing is not one to keep.
  return { kind: 'close', ...none, setup: used.find((setup) => able.has(setup)) ?? null };
}

// The setups to name of a run: the one of the highest quality, and the cheapest and fastest of those as good as it (at most MARGIN below, as
// adviceOf has it). One that solved nothing or fails often is none of them, and a role whose measure not all of these have is left out.
// clear: whether it is clearly the better one by its measure.
export type Named = { as: 'best' | 'cheapest' | 'fastest'; setup: string; measure: string; value: number; clear: boolean };
export function namedOf(runs: Run[], owner: Owner): Named[] {
  const able = new Map([...solvers(triesOf(runs, owner, rowsOf(runs)))].filter(([, own]) => !failsOften(own.map(({ r }) => r))));
  const first = (as: Named['as'], keys: string[], of: Tries): { named: Named; found: Row } | undefined => {
    const found = keys.map((key) => rowFor(MEASURES.find((measure) => measure.key === key)!, of)).find((row) => row.setups.length > 0 && known(row, of));
    if (found === undefined) return undefined;
    const top = found.setups.reduce((a, b) => ((found.better === 'high' ? b.value! > a.value! : b.value! < a.value!) ? b : a));
    return { found, named: { as, setup: top.setup, measure: found.key, value: top.value!, clear: found.verdict === 'clear' && found.best === top.setup } };
  };
  const best = first('best', HEADLINES['quality']!, able);
  if (best === undefined) return [];
  const near = new Map([...able].filter(([setup]) => best.found.setups.find((s) => s.setup === setup)!.value! >= best.named.value - MARGIN));
  return [best, first('cheapest', HEADLINES['cost']!, near), first('fastest', HEADLINES['time']!, near)].flatMap((one) => one?.named ?? []);
}

// The marks of a run's setups, by its quality and its cost per solved task. unbeaten: no other scores at least as high for at most its cost and
// is better in one of them. worse: beaten so, and clearly worse than the best in quality. efforts: per setups that differ in their effort
// alone, the lowest effort at most MARGIN below the best of them in quality, past which more effort did not pay off. None where no setup
// solved a task or a cost is unknown.
export type PaidOff = { agent: string; model: string; upTo: string; setup: string };
export function marksOf(runs: Run[], owner: Owner): { unbeaten: string[]; worse: string[]; efforts: PaidOff[] } {
  const row = rowsOf(runs), tries = new Map([...triesOf(runs, owner, row)].filter(([, own]) => own.length)), able = solvers(tries);
  const first = (keys: string[], of: Tries) => keys.map((key) => MEASURES.find((measure) => measure.key === key)!).map((measure) => ({ measure, found: rowFor(measure, of) })).find(({ found }) => known(found, of));
  const quality = first(HEADLINES['quality']!, tries), cost = first(HEADLINES['cost']!, able);
  if (!able.size || quality === undefined || cost === undefined) return { unbeaten: [], worse: [], efforts: [] };
  const points = quality.found.setups.flatMap(({ setup, value }) => (value === null ? [] : [{ setup, value, cost: cost.found.setups.find((s) => s.setup === setup)?.value ?? Infinity }]));
  const beats = (a: (typeof points)[number], b: (typeof points)[number]) => a.value >= b.value - 1e-9 && a.cost <= b.cost + 1e-9 && (a.value > b.value + 1e-9 || a.cost < b.cost - 1e-9);
  const unbeaten = points.filter((p) => !points.some((o) => beats(o, p))).map((p) => p.setup);
  const best = points.filter((p) => able.has(p.setup)).reduce((a, b) => (b.value > a.value ? b : a));
  const parts = (setup: string) => sharesOf(quality.measure, tries.get(setup)!)!;
  const worse = points.filter((p) => !unbeaten.includes(p.setup) && p.setup !== best.setup && apart(parts(best.setup), parts(p.setup), 'high').result === 'won').map((p) => p.setup);
  const configurations = new Map(runs.map((r) => [row(r), r.configuration]));
  // A setup's name past its label holds the models it ran, which the efforts compared must share.
  const alike = Map.groupBy(points.filter((p) => configurations.get(p.setup)!.effort !== undefined), ({ setup }) => { const c = configurations.get(setup)!; return labelOf({ ...c, effort: '' }) + setup.slice(labelOf(c).length); });
  const efforts = [...alike.values()].flatMap((own): PaidOff[] => {
    const top = Math.max(...own.map((p) => p.value)), { agent, model } = configurations.get(own[0]!.setup)!;
    if (own.length < 2 || top === 0) return [];
    const order: readonly string[] = HOSTS[agent].efforts ?? [], rank = (p: (typeof own)[number]) => order.indexOf(configurations.get(p.setup)!.effort!);
    const { setup } = own.toSorted((a, b) => rank(a) - rank(b)).find((p) => p.value >= top - MARGIN - 1e-9)!;
    return [{ agent, model, upTo: configurations.get(setup)!.effort!, setup }];
  });
  return { unbeaten, worse, efforts };
}

// The mean score of a configuration's tries at one task, null while one that counts has none.
export function cellScore(runs: Run[], owner: Owner): number | null {
  const scores = runs.filter(counts).map((r) => scoreOf(r, owner)?.value ?? null);
  return !scores.length || scores.includes(null) ? null : mean(scores as number[]);
}

// How often the judge's score of a try is the owner's: within a quarter of it, half the way between two of the owner's verdicts. share and
// reliable are null below JUDGED_TRIES tries both scored; below JUDGE_AGREES the judge's score is not reliable.
const JUDGED_TRIES = 20, JUDGE_AGREES = 0.8;
export type Agreement = { tries: number; agreed: number; share: number | null; reliable: boolean | null };
export function agreementOf(runs: Run[], owner: Owner): Agreement {
  const both = runs.flatMap((r) => { const own = r.trial === undefined || r.judge === undefined ? null : owner(r.trial); return own === null ? [] : [Math.abs(own - r.judge!.score) <= 0.25]; });
  const agreed = both.filter(Boolean).length, share = both.length < JUDGED_TRIES ? null : agreed / both.length;
  return { tries: both.length, agreed, share, reliable: share === null ? null : share >= JUDGE_AGREES };
}
