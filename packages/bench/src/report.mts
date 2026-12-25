// What the bench prints of its runs: the matrix, each cell, the kept trials, the report per risk class, the estimate and the promotion.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Agent } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { ENTRY } from '@cedarloom/watcher/queue';
import { stepLines, stepsOf } from '@cedarloom/watcher/breakdown';
import { median } from '@cedarloom/shared/task-record';
import type { Risk } from '@cedarloom/shared/ranks';
import { changes, clears, type Configuration, counts, currentModel, labelOf, MARGIN, report, reportByRisk, rowOf, rowsOf, type Run, SIGN_TASKS, tokensOf } from '@cedarloom/watcher/bench-lines';
import { sameRepo } from '@cedarloom/shared/repository';
import { ofSplit, sameConfiguration, type Split, type Suite, type Task } from '@cedarloom/watcher/bench-suite';
import { trialsOf } from './grade.mts';
import { BENCH_HOSTS } from './hosts.mts';
import { type Advice, type Agreement, agreementOf, MEASURES, type Owner, type Row, type Part, partsOf, usdOf } from './measures.mts';
import type { Env } from './session.mts';

// What the k runs of each task of suite would take: the tokens, as report counts them, the dollars (null where a run has no price) and the
// time of the runs one after another. Per configuration, the median of its earlier error-free, uncontaminated runs of the suite in repo
// (the origin's owner/repo, null for none) times its planned runs. A configuration with no such run is unestimated and adds nothing.
export function estimateOf(suite: Suite, k: number, runs: Run[], repo: string | null): { tokens: number; usd: number | null; ms: number; unestimated: string[] } {
  let tokens = 0, usd: number | null = 0, ms = 0;
  const unestimated: string[] = [];
  for (const c of suite.configurations) {
    const earlier = runs.filter((r) => r.error === null && r.contaminated !== true && tokensOf(r) !== null && r.suite === suite.name && sameRepo(r.repo, repo) && labelOf(r.configuration) === labelOf(c));
    if (!earlier.length) { unestimated.push(labelOf(c)); continue; }
    const planned = suite.tasks.length * k, costs = earlier.map(usdOf);
    tokens += Math.round(median(earlier.map((r) => tokensOf(r)!)) * planned);
    ms += Math.round(median(earlier.map((r) => r.wallMs)) * planned);
    usd = usd === null || costs.includes(null) ? null : usd + median(costs as number[]) * planned;
  }
  return { tokens, usd: unestimated.length === suite.configurations.length ? null : usd, ms, unestimated };
}

// The cell of runs, those that count (counts): pass@k (any run solved), pass^k (every run solved), the tokens per solved task by agent and
// account (each account's tokens over the cell's solved runs, null with none solved or the tokens of a run unread) and the mean wall time of a run.
export function cellOf(all: Run[]) {
  const runs = all.filter(counts);
  const solved = runs.filter((r) => r.solved).length;
  const byAccount = new Map<string, { agent: Agent; account: string | null; tokens: number }>(), unread = runs.some((r) => tokensOf(r) === null);
  for (const r of runs) {
    const key = `${r.configuration.agent}\0${r.account}`;
    const sum = byAccount.get(key) ?? { agent: r.configuration.agent, account: r.account, tokens: 0 };
    sum.tokens += tokensOf(r) ?? 0;
    byAccount.set(key, sum);
  }
  return {
    k: runs.length, solved, passAtK: solved > 0 ? 1 : 0, passHatK: runs.length > 0 && solved === runs.length ? 1 : 0,
    tokensPerSolved: solved && !unread ? [...byAccount.values()].map((s) => ({ ...s, tokens: Math.round(s.tokens / solved) })) : null,
    wallMs: runs.length ? Math.round(runs.reduce((n, r) => n + r.wallMs, 0) / runs.length) : 0,
  };
}

// The columns of a suite's runs: each configuration once per models its runs ran (rowOf), once without any.
type Column = { c: Configuration; row: string };
const columnsOf = (suite: Suite, runs: Run[], row: (r: Run) => string): Column[] => suite.configurations.flatMap((c) => {
  const rows = [...new Set(runs.filter((r) => counts(r) && sameConfiguration(r.configuration, c)).map(row))];
  return (rows.length ? rows : [labelOf(c)]).map((row) => ({ c, row }));
});

// Each run whose flow ended escalated, one line with where and why: its checks may pass although a review gave no result, so its tokens
// are no fair price.
const escalatedLines = (runs: Run[]): string[] => runs.flatMap((r) => (r.escalated === undefined ? [] : [`${r.task} ${rowOf(r)} run ${r.run}: ${r.solved ? 'solved' : 'unsolved'}, but its flow escalated at ${escaped(r.escalated)}`]));

// The matrix of the suite's tasks of split by its configurations, its first column named by the split; a cell reads solved/k, the
// tokens per solved task (- with none solved), the mean wall time of a run and how many runs' flows escalated, or refused for a configuration in refused (its label
// and why).
export function matrix(suite: Suite, split: Split, runs: Run[], refused: Map<string, string> = new Map()): string {
  const rowFor = rowsOf(runs);
  const cell = (task: Task, { c, row }: Column) => {
    if (refused.has(labelOf(c))) return 'refused';
    const own = runs.filter((r) => r.task === task.title && rowFor(r) === row), m = cellOf(own), escalated = own.filter((r) => counts(r) && r.escalated !== undefined).length;
    if (!m.k) return '-';
    const tokens = m.tokensPerSolved === null ? '-' : `${m.tokensPerSolved.reduce((n, s) => n + s.tokens, 0)}t`;
    return `${m.solved}/${m.k} ${tokens} ${Math.round(m.wallMs / 1000)}s${escalated ? ` ${escalated} escalated` : ''}`;
  };
  const columns = columnsOf(suite, runs, rowFor);
  const rows = [[`TASK (${split})`, ...columns.map((col) => col.row)], ...suite.tasks.map((t) => [t.heading === undefined ? t.title : `${t.title} ${t.heading}`, ...columns.map((col) => cell(t, col))])];
  return table(rows).join('\n');
}

// Each refused configuration, one line with why; then each cell with runs, one line: pass@k, pass^k, the tokens per solved task by
// agent and account, and the mean wall time; then the runs whose flows escalated.
export function details(suite: Suite, runs: Run[], refused: Map<string, string>): string[] {
  const rowFor = rowsOf(runs);
  return [...[...refused].map(([label, why]) => `${label}: refused, ${why}`), ...changes(runs), ...suite.tasks.flatMap((t) => columnsOf(suite, runs, rowFor).flatMap(({ row }) => {
    const m = cellOf(runs.filter((r) => r.task === t.title && rowFor(r) === row));
    const tokens = m.tokensPerSolved === null ? (m.solved ? 'unread' : 'none solved') : m.tokensPerSolved.map((s) => `${s.agent} ${s.account ?? (BENCH_HOSTS[s.agent].namesAccount ? 'unread account' : 'no account')} ${s.tokens}`).join(', ');
    return m.k ? [`${t.title} ${row}: pass@${m.k} ${m.passAtK}, pass^${m.k} ${m.passHatK}, tokens per solved task ${tokens}, ${Math.round(m.wallMs / 1000)}s a run`] : [];
  })), ...escalatedLines(runs)];
}

// The runs not solved or ended with an error whose kept trial folder still exists (retainTrials), newest first, at most KEPT_SHOWN of
// them, one line each with what ended it and the folder holding its check output, diff and transcript; the runs left out are counted.
const KEPT_SHOWN = 20;
export function keptLines(all: Run[], env: Env, suite?: string, since?: string): string[] {
  const mine = all.filter((r) => r.trial !== undefined && existsSync(join(trialsOf(env, r.suite), r.trial)) && !(r.solved && r.error === null) && (suite === undefined || r.suite === suite) && (since === undefined || r.at >= since)).toSorted((a, b) => b.at.localeCompare(a.at));
  return [...mine.slice(0, KEPT_SHOWN).map((r) => `${r.heading === undefined ? r.task : `${r.task} (${escaped(r.heading)})`} ${rowOf(r)} run ${r.run}: ${r.error === null ? (r.capped ? 'capped' : r.timedOut ? 'timed out' : 'unsolved') : `error, ${escaped(r.error)}`}: ${join(trialsOf(env, r.suite), r.trial!)}`), ...(mine.length > KEPT_SHOWN ? [`and ${mine.length - KEPT_SHOWN} more`] : [])];
}

// A value of a measure as the report prints it; a score or a cost without one says so.
export function shown(value: number | null, unit: Row['unit']): string {
  if (value === null) return unit === 'score' ? 'not scored' : unit === 'usd' ? 'no price' : '-';
  return { share: () => `${Math.round(value * 100)}%`, score: () => value.toFixed(2), count: () => String(Number(value.toFixed(2))), ms: () => `${(value / 60_000).toFixed(1)}m`, tokens: () => `${Math.round(value)}t`, usd: () => `$${value.toFixed(2)}` }[unit]();
}
// The name of a measure as a person reads it: tokensPerSolved as tokens per solved.
const spelled = (key: string) => key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
export const table = (rows: string[][]): string[] => {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  return rows.map((r) => r.map((v, i) => v.padEnd(widths[i]!)).join('  ').trimEnd());
};

// Each part of the runs: its configurations, each under a number, then each measure with every configuration's value and likely range,
// and the best one, clear or too close to call.
export function partLines(parts: Part[]): string[] {
  return parts.flatMap((s) => {
    const nameOf = (setup: string) => `#${s.setups.findIndex((o) => o.setup === setup) + 1}`;
    const verdict = (row: Row) => {
      const more = row.more === null ? '' : `, at least ${row.more.tries} more tries, ${shown(row.more.usd, 'usd')}, ${(row.more.ms / 3_600_000).toFixed(1)}h`;
      return `${row.best === null ? '-' : nameOf(row.best)}${row.verdict === 'clear' ? ', clear' : row.verdict === 'close' ? `, too close${more}` : ''}`;
    };
    return [
      `${s.by === 'all' ? 'all tasks' : `${s.by} ${escaped(s.name)}`}:`,
      ...s.setups.map((o) => `  ${nameOf(o.setup)} ${o.setup}: ${o.solved} of ${o.tries} tries solved on ${o.tasks} tasks${o.uncounted ? `, ${o.uncounted} not counted` : ''}`),
      ...table([['MEASURE', ...s.setups.map((o) => nameOf(o.setup)), ...(s.setups.length > 1 ? ['BEST'] : [])], ...s.measures.map((row) => [spelled(row.key), ...row.setups.map((o) => `${shown(o.value, row.unit)}${o.low === null ? '' : ` (${shown(o.low, row.unit)} to ${shown(o.high, row.unit)})`}`), ...(s.setups.length > 1 ? [verdict(row)] : [])])]).map((l) => `  ${l}`),
      '',
    ];
  });
}

// What a run's numbers advise, in a sentence.
export function adviceLine({ kind, setup, reason, measure, value, other }: Advice): string {
  if (kind === 'alone') return 'advice: none, fewer than two configurations have a try that counts';
  if (kind === 'unsolved') return 'advice: none, no configuration solved a task';
  if (kind === 'close') return `advice: too close to call${setup === null ? '' : `, keep what you have: ${setup}`}`;
  const unit = MEASURES.find((m) => m.key === measure)!.unit;
  return `advice: ${kind === 'keep' ? 'keep what you have' : 'use'}: ${setup}, ${reason === 'quality' ? 'clearly better' : 'about as good and clearly cheaper'} by ${spelled(measure!)}, ${shown(value, unit)} against ${shown(other!.value, unit)} for ${other!.setup}`;
}

// How often the judge agrees with the owner, once enough tries hold both scores; none before.
export const agreementLines = ({ tries, agreed, share, reliable }: Agreement): string[] => (share === null ? [] : [`the judge agrees with your score on ${agreed} of ${tries} tries (${shown(share, 'share')})${reliable ? '' : ': the judge score is not reliable'}`]);

// The report: the measures per risk class, size and language, then one line per paired difference of two solve rates in a risk class and per run whose flow escalated.
export function reportLines(runs: Run[], owner: Owner): string[] {
  const n = (x: number | null) => (x === null ? '-' : x.toFixed(3));
  const interval = (low: number | null, high: number | null) => (low === null ? '- (fewer than 2 tasks)' : `${n(low)} to ${n(high)}`);
  return [
    ...partLines(partsOf(runs, owner).filter((s) => s.by !== 'all')),
    ...reportByRisk(runs).flatMap((c) => c.differences.map((d) => `${c.risk}: solve rate of ${d.a} - ${d.b} on ${d.tasks} tasks: ${n(d.difference)}, SE ${n(d.se)}, 95% interval ${interval(d.low, d.high)}${d.separable ? '' : ', not separable'}`)),
    ...escalatedLines(runs),
    ...agreementLines(agreementOf(runs, owner)),
  ];
}

// Where the tokens of the runs report counts went, per configuration and flow step, as `cedarloom tasks --breakdown` counts a task's: the
// runs that recorded their steps, a flow run's; none without one.
export function stepReport(all: Run[], suite?: string, since?: string): string[] {
  const runs = all.filter((r) => r.steps !== undefined && counts(r) && (suite === undefined || r.suite === suite) && (since === undefined || r.at >= since));
  const row = rowsOf(runs);
  return stepLines(stepsOf(runs.map((r) => ({ flow: row(r), rows: r.steps!.map((s) => ({ step: s.step, ...s.tokens })) }))), 'CONFIGURATION', 'RUNS');
}

// A configuration as models takes it: agent, model and effort.
export type ModelPick = Pick<Configuration, 'agent' | 'model' | 'effort'>;
export const pickOf = ({ agent, model, effort }: ModelPick): ModelPick => ({ agent, model, ...(effort === undefined ? {} : { effort }) });
// The roles a bench configuration sets per risk class: its build model, and its reviewer where it names one.
export type Role = 'build' | 'review';
// A role's current candidates in a risk class, and why a user config change of it would not take: a later layer (owner, local or
// project) sets it, or the user config sets it as one list or grade for every class, which config set cannot write one class of.
// more: the role holds more than candidates lists (another reviewer, a command, another candidate of the reviewer).
// sized: build keeps candidates for issues of one size, which a change of its list would drop.
export type Current = { candidates: ModelPick[]; held: 'layer' | 'flat' | null; more?: true; sized?: true };
export type Held = 'variant' | 'flow' | 'layer' | 'flat' | 'effort' | 'sized' | 'pair';

// How a configuration compares with the best of its class: not significantly worse (within MARGIN on SIGN_TASKS tasks or more),
// significantly worse (the interval of the difference below 0), or undecided, with the k per task that would likely decide it: the
// interval's half width would shrink with the square root of the runs, so k grows by the square of how much narrower it must be to
// clear MARGIN or 0, at most 99; a lower bound, as the spread between tasks does not shrink with k. null where more runs per task
// cannot decide it: fewer than SIGN_TASKS tasks ran both, or the rule of three's 3 / tasks alone keeps it from MARGIN.
function verdictOf(d: ReturnType<typeof report>['differences'][number] | undefined, label: string, k: number): { verdict: 'as good' | 'worse' | 'undecided'; k: number | null } {
  if (d === undefined || d.tasks < SIGN_TASKS || d.low === null || d.high === null) return { verdict: 'undecided', k: null };
  const [low, high, mean] = d.a === label ? [d.low, d.high, d.difference] : [-d.high, -d.low, -d.difference];
  if (clears(low, mean, d.tasks, MARGIN)) return { verdict: 'as good', k: null };
  if (high < 0) return { verdict: 'worse', k: null };
  // The half width that would clear MARGIN (as good) or 0 (worse); the rule of three's 3 / tasks shrinks with tasks alone.
  const room = Math.max(mean - 3 / d.tasks >= -MARGIN ? mean + MARGIN : 0, -mean);
  return { verdict: 'undecided', k: room > 0 ? Math.min(99, Math.ceil(k * ((high - low) / 2 / room) ** 2)) : null };
}

// bench promote: per risk class of suite's held-out runs in repo (the dev split never decides), each configuration's solve rate with
// its 95% interval, tokens and minutes per solved task, and how it compares with the best (the highest rate of those that solved a task,
// fewer tokens per solved task on a tie); the pick, the cheapest configuration by tokens per solved task that is the best or not
// significantly worse, decided when at least two configurations ran, the best on SIGN_TASKS tasks or more, and no undecided
// configuration is cheaper and none as good has its tokens unread (undecided says which of these failed); and, for a decided pick of variant full without a version, the
// models.build change of that class it suggests against current, and the models.review change where the pick names its reviewer, each
// in held instead where the pick's variant, version, flow, settings or tokenCap, or current, keeps a user config change from taking. models.verify is never
// suggested: only settings vary it.
// The runs promote judges: the suite's held-out runs in repo.
export function heldRuns(all: Run[], suite: Suite, repo: string | null): Run[] {
  const heldout = new Set(ofSplit(suite, 'heldout').tasks.map((t) => t.title));
  return all.filter((r) => r.suite === suite.name && heldout.has(r.task) && sameRepo(r.repo ?? ENTRY.exec(r.task)?.[1], repo));
}

// How the configurations of one class compare, and its pick.
export type Compared = ReturnType<typeof compared>;
function compared({ rates, differences }: ReturnType<typeof report>) {
  const ranked = rates.filter((r) => r.solved > 0).toSorted((a, b) => b.rate - a.rate || (a.tokensPerSolved ?? Infinity) - (b.tokensPerSolved ?? Infinity));
  const best = ranked[0];
  const configurations = rates.map((r) => {
    const d = differences.find((x) => (x.a === r.configuration && x.b === best?.configuration) || (x.b === r.configuration && x.a === best?.configuration));
    return { ...r, ...(r.configuration === best?.configuration ? { verdict: 'best' as const, k: null } : verdictOf(d, r.configuration, Math.ceil(r.runs / r.tasks))) };
  });
  const cost = (r: { tokensPerSolved: number | null }) => r.tokensPerSolved ?? Infinity;
  const pick = configurations.filter((r) => r.verdict === 'best' || r.verdict === 'as good').toSorted((a, b) => cost(a) - cost(b))[0];
  const open = pick === undefined ? [] : configurations.filter((r) => r !== pick && ((r.verdict === 'undecided' && cost(r) < cost(pick)) || (r.verdict !== 'worse' && r.solved > 0 && r.tokensPerSolved === null)));
  const undecided = pick === undefined ? null : configurations.length < 2 ? 'alone' as const : best!.tasks < SIGN_TASKS ? 'tasks' as const : open.length ? 'cheaper' as const : null;
  const k = undecided !== 'cheaper' || open.some((r) => r.k === null) ? null : Math.max(...open.map((r) => r.k!));
  return { configurations, pick: pick?.configuration ?? null, decided: pick !== undefined && undecided === null, undecided, k };
}
// The comparison of runs, each configuration by its label alone.
export const compareRuns = (runs: Run[]): Compared => compared(report(runs, undefined, undefined, (r) => labelOf(r.configuration)));

export function promote(all: Run[], suite: Suite, repo: string | null, current: (risk: Risk, role: Role) => Current) {
  const runs = currentModel(heldRuns(all, suite, repo));
  return reportByRisk(runs).map(({ risk, ...rest }) => {
    const { configurations, pick, decided, undecided, k } = compared(rest);
    const chosen = decided && risk !== 'unknown' ? runs.find((r) => labelOf(r.configuration) === pick)!.configuration : undefined;
    const changes: { scope: 'user'; key: string; current: ModelPick[]; value: ModelPick[] | ModelPick[][] }[] = [];
    const held: { key: string; reason: Held }[] = [];
    // The roles whose current value is not already the pick alone.
    const differing: { key: string; role: Role; pick: ModelPick; was: Current }[] = [];
    for (const role of chosen === undefined || risk === 'unknown' ? [] : (['build', 'review'] as const)) {
      const now = role === 'build' ? chosen! : chosen!.review;
      if (now === undefined) continue;
      const was = current(risk as Exclude<Risk, 'unknown'>, role);
      const candidates = was.candidates.map(pickOf);
      const pick = pickOf(now);
      if (was.more !== true && candidates.length === 1 && labelOf({ ...candidates[0]!, variant: 'full' }) === labelOf({ ...pick, variant: 'full' })) continue;
      differing.push({ key: `models.${role}.${risk}`, role, pick, was });
    }
    // A build with sized candidates is held, even where its fallback is the pick: the reviewer would pair with a build the sizes keep.
    if (differing.length > 0 && !differing.some((d) => d.role === 'build') && chosen !== undefined && risk !== 'unknown') {
      const was = current(risk, 'build');
      if (was.sized === true) differing.unshift({ key: `models.build.${risk}`, role: 'build', pick: pickOf(chosen), was });
    }
    // Only a full configuration without a version or flow measured the models alone; a candidate on a host that needs an effort takes the one the run had.
    const reasonOf = ({ pick, was }: (typeof differing)[number]): Held | null =>
      chosen!.variant !== 'full' || chosen!.version !== undefined || chosen!.settings !== undefined || chosen!.tokenCap !== undefined ? 'variant' : chosen!.flow !== undefined ? 'flow' : BENCH_HOSTS[pick.agent].needsEffort && pick.effort === undefined ? 'effort' : was.sized === true ? 'sized' : was.held;
    // The roles were measured together: where one is held, the other is too.
    const reasons = differing.map(reasonOf);
    const withheld = reasons.some((r) => r !== null);
    differing.forEach(({ key, role, pick, was }, i) => {
      const reason = reasons[i] ?? (withheld ? 'pair' : null);
      // A reviewer is a candidate list, so the review row holds one reviewer of one candidate.
      if (reason === null) changes.push({ scope: 'user', key, current: was.candidates.map(pickOf), value: role === 'build' ? [pick] : [[pick]] });
      else held.push({ key, reason });
    });
    return { risk, configurations, pick, decided, undecided, k, changes, held };
  });
}

// Why a pick is undecided, and why a change is held, as bench promote prints them.
export const UNDECIDED = {
  alone: (pick: string) => `${pick} is the only configuration that ran: run another to compare`,
  tasks: (pick: string) => `${pick} ran fewer than ${SIGN_TASKS} tasks: more tasks decide it`,
  cheaper: (pick: string, k: number | null) => `a cheaper configuration may be as good as ${pick}; ${k === null ? `more tasks decide it (${SIGN_TASKS} or more that both ran)` : `at least k ${k} runs per task would decide it`}`,
};
export const HELD = {
  variant: 'the pick is not a full configuration of the installed plugin on your settings, so its models alone were not measured',
  flow: 'the pick ran a flow, so its models were measured in that flow alone',
  layer: 'an owner, local or project config sets it, which a user config change would not override',
  flat: 'your user config sets it as one list for every risk class: set it per class to take this change',
  effort: 'the pick ran without an effort, which a Claude or Codex candidate needs: run it with one',
  sized: 'build keeps candidates for issues of one size, which a change would drop or pair with the reviewer unmeasured: set it by hand',
  pair: 'its build model and reviewer were measured together, and the other of them is held',
};

// bench promote as lines: per risk class its configurations, then its pick or why it is undecided, and the config set command of a
// suggested change, which it never runs.
export function promoteLines(classes: ReturnType<typeof promote>): string[] {
  const n = (x: number | null) => (x === null ? '-' : x.toFixed(3));
  return classes.flatMap((c) => [
    `${c.risk}:`,
    ...c.configurations.map((r) => `  ${r.configuration}: solved ${r.solved}/${r.runs} on ${r.tasks} tasks, rate ${n(r.rate)} (95% ${r.low === null ? 'interval needs 2 tasks' : `${n(r.low)} to ${n(r.high)}`}), ${r.tokensPerSolved ?? '-'} tokens and ${r.minutesPerSolved ?? '-'} min per solved task, ${r.roundsPerRun === null ? '' : `${r.roundsPerRun.toFixed(2)} fix rounds per run, `}${r.verdict}`),
    c.pick === null ? '  no configuration solved a task' : c.decided ? `  pick: ${c.pick}` : `  undecided: ${UNDECIDED[c.undecided!](c.pick, c.k)}`,
    ...c.changes.map((x) => `  suggest: cedarloom config set ${x.key} '${JSON.stringify(x.value)}' (now ${x.current.map((y) => labelOf({ ...y, variant: 'full' })).join(', ') || 'none'})`),
    ...c.held.map((x) => `  no ${x.key} change: ${HELD[x.reason]}`),
  ]);
}
