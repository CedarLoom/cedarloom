// The lines of bench.jsonl and their statistics: a run's configuration and line, reading them back (benchLines), each configuration's
// solve rate with its interval and the paired differences (report, reportByRisk), and whether one candidate is within a margin of
// another (withinMargin). The watcher's start of critical work reads them, so this module imports no part of the bench that runs flows.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelOnAgent } from '@cedarloom/config/config';
import { TEMPLATE_ID } from '@cedarloom/config/flow';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { stateFolder } from '@cedarloom/shared/state';
import { AGENTS, workerOf, type Agent } from '@cedarloom/hosts/registry';
import { ENTRY } from './queue.mts';

type Env = Record<string, string | undefined>;
type Doc = Record<string, unknown>;

// A harness variant switches off one layer of the full harness: extension agent plugins, the always-loaded working rules, the
// workflow's review and fix steps, or only the recheck of a fix round.
export const VARIANTS = ['full', 'no-plugins', 'no-rules', 'no-review', 'no-recheck'] as const;
export type Variant = (typeof VARIANTS)[number];

// version: the CedarLoom ref the workers run (a tag, a branch, a commit id or pull/<n>); none runs the installed plugin.
// review: the one reviewer of the review and fix rounds of its runs, in place of the user config's models.review.
export type Reviewer = { agent: Agent; model: string; effort?: string };
// flow: the flow template a flow run of the configuration runs through the watcher's flow runner, its build steps on the configuration's
// model and its reviews on review; none for a replay, one worker session.
// settings: the settings of its runs that differ from the user config, as a partial user config; tokenCap: the tokens of each of its runs,
// in place of the suite's.
export type Configuration = { agent: Agent; model: string; effort?: string; variant: Variant; review?: Reviewer; version?: string; flow?: string; settings?: Doc; tokenCap?: number };

export type Tokens = { input_tokens: number; output_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number };

// One line of bench.jsonl. repo: the owner/repo of the origin of the repository bench run runs in, null without a GitHub one.
// started: when its suite run started; planned: the runs that suite run plans, tasks times configurations not refused times k; k and
// cells: that k and the task and configuration of each planned cell, so a cell with no recorded run reads missing. heading: its task's
// issue title, none for a task without one.
// plugin: the version in the manifest of the CedarLoom plugin folder the worker loaded (null when unread) and a pinned one's commit;
// agentVersion: the version the agent's --version prints before the run, null when unread. inventory: the hash of what was active in the run (docs/monitor.md#inventory), none where unread. texts: the hash of the flow template and the rules file its configuration names, none without either. models: the models the run's own sessions
// ran (not their subagents'), as the sessions name them; none where unread. reviewModels: those of a flow run's sessions on another
// model than the configuration's, its reviewers'. checks: each check's exit status in order,
// null for one stopped at its time limit; none for a run that was capped, timed out or failed. error: why the worker failed (its error
// result, no result, its usage limit or its exit). After a run that ended at its agent's usage limit or signed out (halt), the suite
// runs nothing more on that agent, and stops once no agent is left; it goes on after any other error. account: the hash of the signed-in Claude account, as the
// usage scan names it; null when unread and on another agent. plugin.version is null on another agent.
// findings: the valid findings left in its final diff (findingsLeft), null where the review did not run; a line before it has none.
// contaminated: its worker's tool calls reached a forge or named its task's issue (readsAnswer); bench report leaves it out and counts it.
// trial: the folder of its retained diff and transcript (bench.retainTrials), under the suite's folder in bench-trials. scored: per
// scorer, the key of the checks or the review that graded it (scoreKey); bench rescore grades again where the key differs.
// steps: a flow run's agent steps in the order they ran, each with the agent and model it ran on and its tokens; none for a replay, one
// session. escalated: where and why its flow run ended escalated, a review that gave no result among them; its checks grade it all the
// same. risk: its task's risk class (riskOf); a line without one, of a task of unknown risk, reports as unknown. size and language: its
// task's, by its tags, none without the tag.
// failure: what ended a run with an error: its worker (crash), its agent's usage limit or sign-in (halt), or the bench, which could not set it up or
// read it (bench). before: whether each check passed at the task's start. defects: the findings findings counts. judge: the judge's score
// of a solved run from 0 to 1, why, and who judged. spend: its tokens and list-price dollars per agent and model, reviewers on another CLI included, usd null without
// a price. waitMs: the time its tools ran. questions: those it asked; repeats: its tool calls equal to an earlier one; refused: its
// refused tool calls. scope: the files and lines of its final diff. Each is absent where it was not read.
// shares: its tokens, time and dollars per plugin, skill, subagent type and MCP server it used, a kind that was not read absent and usd null
// where part of its tokens has no price.
// content: the hash of what its task was: its start commit, prompt, install commands and checks (contentOf); none where a rescore graded it
// as another task, or in a clone that lacks a branch or tag the task names.
// settings: the settings by which the run's user config differed from the owner's, by their paths (changedSettings). userConfig: all
// settings of that user config, by their paths (appliedSettings); none on a line from before it was recorded.
// One plugin's, skill's, subagent type's or MCP server's share of a run: its tokens, the time its calls ran and their list-price dollars.
export const FACTORS = ['plugin', 'skill', 'subagent', 'mcp'] as const;
type Share = { name: string; tokens: Tokens; ms: number; usd: number | null };
export type Shares = Partial<Record<(typeof FACTORS)[number], Share[]>>;
export type Run = { at: string; repo: string | null; suite: string; started: string; planned: number; k: number; cells: { task: string; configuration: Configuration; tries?: number }[]; best?: number; added?: string; cap?: number; task: string; heading?: string; configuration: Configuration; plugin: { version: string | null; commit?: string }; agentVersion: string | null; inventory?: string; texts?: string; models?: string[]; reviewModels?: string[]; run: number; solved: boolean; capped: boolean; timedOut: boolean; error: string | null; checks: (number | null)[]; account: string | null; tokens: Tokens; wallMs: number; findings?: number | null; risk?: Risk; contaminated?: true; trial?: string; scored?: Partial<Record<Scorer, string>>; rounds?: number; steps?: StepSpend[]; escalated?: string; settings?: Doc; userConfig?: Doc; size?: string; language?: string; failure?: Failure; before?: boolean[]; defects?: Defect[]; judge?: { score: number; reason: string; by: string }; spend?: Spend[]; waitMs?: number; questions?: number; repeats?: number; refused?: number; content?: string; scope?: { files: number; added: number; removed: number }; shares?: Shares };
type Failure = 'crash' | 'halt' | 'bench';
// A finding's severity, as the reviews of the workflow rank them.
export const SEVERITIES = ['blocking', 'important', 'minor'] as const;
export type Defect = { severity: (typeof SEVERITIES)[number]; text: string };
export type Spend = { agent: string; model: string; tokens: Tokens; usd: number | null };
export type StepSpend = { step: string; agent: Agent; model: string; tokens: Tokens };

// The scorers bench rescore grades again: the task's checks (solved, checks), the review of the final diff (findings) and the judge's
// score of a solved run (judge).
export const SCORERS = ['checks', 'findings', 'judge'] as const;
export type Scorer = (typeof SCORERS)[number];

// Whether a run counts for its configuration: one its worker crashed counts as unsolved; one its usage limit or the bench ended, or that
// may have read the answer, counts for nothing.
export const counts = (r: Run): boolean => r.contaminated !== true && (r.error === null || r.failure === 'crash');

// A version: pull/<n>, or a tag, a branch or a commit id. It starts with a letter or digit, so git never reads it as an option.
export const VERSION = /^(?:pull\/[1-9]\d{0,9}|[A-Za-z0-9][\w./-]{0,199})$/;

export const isObject = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isCap = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;
export const text = (v: unknown) => typeof v === 'string' && v.trim() !== '';
export const modelLabel = (m: Reviewer) => [m.agent, m.model, ...(m.effort === undefined ? [] : [m.effort])].join('/');
// The settings of doc by their dotted paths, sorted: an object's fields each, an empty one none, any other value whole.
export const leavesOf = (doc: Doc, at = ''): [string, unknown][] => Object.keys(doc).toSorted().flatMap((key): [string, unknown][] => { const value = doc[key]; return isObject(value) ? leavesOf(value, `${at}${key}.`) : [[`${at}${key}`, value]]; });
// The settings over over base: an object's fields each go over those of the same path, any other value replaces it.
export const mergedSettings = (base: Doc, over: Doc): Doc => ({ ...base, ...Object.fromEntries(Object.entries(over).map(([key, value]) => { const was = base[key]; return [key, isObject(was) && isObject(value) ? mergedSettings(was, value) : value]; })) });
export const labelOf = (c: Configuration) => {
  const settings = leavesOf(c.settings ?? {}).map(([path, value]) => `${path}=${JSON.stringify(value)}`);
  return `${modelLabel(c)}/${c.variant}${c.review === undefined ? '' : `+review:${modelLabel(c.review)}`}${c.flow === undefined ? '' : `+flow:${c.flow}`}${c.tokenCap === undefined ? '' : `+cap:${c.tokenCap}`}${settings.length ? `+{${settings.join(',')}}` : ''}${c.version === undefined ? '' : `@${c.version}`}`;
};
// Why a configuration may not run flow as a flow run, undefined when it may or names none: a flow run follows its template's steps on the
// installed plugin, so it takes the full variant alone and no version.
export function flowRefusal(flow: unknown, variant: unknown, version: unknown): string | undefined {
  if (flow === undefined) return undefined;
  if (typeof flow !== 'string' || !TEMPLATE_ID.test(flow)) return 'must be the id of a flow, as cedarloom flow list names it';
  if (variant !== 'full') return 'a flow run takes the full variant alone: its template sets the review steps';
  return version === undefined ? undefined : 'a flow run runs the installed plugin and takes no version';
}

// A reviewer as a configuration names it: an agent that runs a worker, its model and effort; undefined when it is none, or when
// models.review would refuse it (the effort Claude Code and Codex need).
export function reviewerOf(v: unknown): Reviewer | undefined {
  if (!isObject(v) || !(AGENTS as readonly unknown[]).includes(v['agent']) || !text(v['model']) || !(v['effort'] === undefined || typeof v['effort'] === 'string')) return undefined;
  try { workerOf({ agent: v['agent'] as string, model: v['model'] as string, effort: v['effort'] }); } catch { return undefined; }
  const reviewer = { agent: v['agent'] as Agent, model: v['model'] as string, ...(v['effort'] === undefined ? {} : { effort: v['effort'] }) };
  return modelOnAgent(reviewer.agent, reviewer, 'review').length ? undefined : reviewer;
}

// A model as a session names it; any other string is none.
export const MODEL_ID = /^[A-Za-z0-9][\w.:@/[\]-]*$/;
// The row of a run in a report or a matrix: its configuration's label, then the models it ran where they were read, so an alias that
// moved to a new model is not pooled with the old one.
export const rowOf = (r: Run) => `${labelOf(r.configuration)}${r.models ? ` [${r.models.join('+')}]` : ''}`;

// The row of each of runs: rowOf, and, where a configuration that names a reviewer ran under more than one reviewers' model, that
// model too, so its alias is not pooled either. Until then a run that reached no review stays in the one row.
// A run that ended with an error before it named a model is of the model its configuration's run before it ran, else the first one's after
// it, so it counts beside them.
export function rowsOf(all: Run[]): (r: Run) => string {
  const ran = Map.groupBy(all.filter((r) => r.models).toSorted((a, b) => a.at.localeCompare(b.at)), (r) => labelOf(r.configuration));
  const named = (r: Run): Run => {
    const own = r.error === null || r.models ? undefined : ran.get(labelOf(r.configuration));
    return own ? { ...r, models: (own.findLast((o) => o.at <= r.at) ?? own[0]!).models! } : r;
  };
  const runs = all.map(named);
  const reviews = new Map<string, Set<string>>();
  for (const r of runs) if (r.configuration.review && r.reviewModels) reviews.set(rowOf(r), (reviews.get(rowOf(r)) ?? new Set()).add(r.reviewModels.join('+')));
  return (given) => { const r = named(given), row = rowOf(r); return (reviews.get(row)?.size ?? 0) > 1 ? `${row} review [${r.reviewModels?.join('+') ?? 'unread'}]` : row; };
}

// What bench promote and critical work's start judge: of each configuration whose counted runs name a model, the runs on the models
// of its newest such run, as its alias now picks those, and the runs since the first of them whose model was not read; each without
// its models, so report names it by the configuration alone. Older runs that name no model may be of an earlier one and are left out.
export function currentModel(runs: Run[]): Run[] {
  const row = rowsOf(runs);
  // Whether each model the label names was read: the reviewer's too, where it names one.
  const read = (r: Run) => r.models !== undefined && (r.configuration.review === undefined || r.reviewModels !== undefined);
  const counted = runs.filter((r) => r.error === null && r.contaminated !== true && read(r));
  const newest = new Map<string, Run>(), since = new Map<string, string>();
  for (const r of counted) if (r.at > (newest.get(labelOf(r.configuration))?.at ?? '')) newest.set(labelOf(r.configuration), r);
  for (const r of counted) {
    const label = labelOf(r.configuration);
    if (row(r) === row(newest.get(label)!) && r.at < (since.get(label) ?? '~')) since.set(label, r.at);
  }
  return runs.filter((r) => {
    const last = newest.get(labelOf(r.configuration));
    return !last || (read(r) ? row(r) === row(last) : r.at >= since.get(labelOf(r.configuration))!);
  }).map((r) => { const bare = { ...r }; delete bare.models; return bare; });
}

// One line per configuration whose runs ran more than one model, or whose flow or rules file changed between them, and per agent that ran
// at more than one version.
export function changes(runs: Run[]): string[] {
  const models = new Map<string, Set<string>>(), reviews = new Map<string, Set<string>>(), texts = new Map<string, Set<string>>(), versions = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string) => map.set(key, (map.get(key) ?? new Set()).add(value));
  for (const r of runs) {
    if (r.models) add(models, labelOf(r.configuration), r.models.join('+'));
    if (r.reviewModels) add(reviews, labelOf(r.configuration), r.reviewModels.join('+'));
    if (r.texts) add(texts, labelOf(r.configuration), r.texts);
    if (typeof r.agentVersion === 'string') add(versions, r.configuration.agent, r.agentVersion);
  }
  const changed = (map: Map<string, Set<string>>, what: string) => [...map].flatMap(([key, seen]) => (seen.size > 1 ? [`${key}: ${what} changed: ${[...seen].join(', ')}`] : []));
  return [...changed(models, 'the model'), ...changed(reviews, "the reviewers' model"), ...changed(texts, 'its flow or rules file (by hash)'), ...changed(versions, "the agent's version")];
}

// The tokens a cap and a cell count: input, output and cache writes.
export const spent = (t: Tokens) => t.input_tokens + t.output_tokens + t.cache_creation_input_tokens;

// The tokens of a run: those its sessions gave, or the usage scan's where it saw more, as a reviewer on another CLI; null where none was
// read, as a session uses some unless its worker crashed before its first answer.
export const tokensOf = (r: Run): number | null => Math.max(spent(r.tokens), (r.spend ?? []).reduce((n, s) => n + spent(s.tokens), 0)) || (r.failure === 'crash' ? 0 : null);

// The 97.5% quantile of Student's t by degrees of freedom, for a two-sided 95% interval: 1 to 30, then 40, 60 and 120. A count
// between two listed ones, or past 120, takes the lower one's, the wider interval.
const T975: [number, number][] = [[1, 12.706], [2, 4.303], [3, 3.182], [4, 2.776], [5, 2.571], [6, 2.447], [7, 2.365], [8, 2.306], [9, 2.262], [10, 2.228], [11, 2.201], [12, 2.179], [13, 2.16], [14, 2.145], [15, 2.131], [16, 2.12], [17, 2.11], [18, 2.101], [19, 2.093], [20, 2.086], [21, 2.08], [22, 2.074], [23, 2.069], [24, 2.064], [25, 2.06], [26, 2.056], [27, 2.052], [28, 2.048], [29, 2.045], [30, 2.042], [40, 2.021], [60, 2], [120, 1.98]];
export const t975 = (df: number) => T975.findLast(([at]) => at <= df)![1];

// The mean of xs, its standard error s / sqrt(n) (s^2 the sample variance, over n - 1) and the 95% interval, mean -/+ t * se with t of
// n - 1 degrees of freedom; the error and interval are null with fewer than 2 values. flat: every value is the same, so se is 0, but
// for float rounding: 3/10 - 1/10 and 2/10 differ in the last bit.
function estimate(xs: number[]) {
  const n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n, flat = xs.every((x) => Math.abs(x - xs[0]!) < 1e-9);
  if (n < 2) return { mean, se: null, low: null, high: null, flat };
  const se = Math.sqrt(xs.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (n - 1) / n);
  return { mean, se, low: mean - t975(n - 1) * se, high: mean + t975(n - 1) * se, flat };
}

// The fewest tasks that the same nonzero difference on each makes separable: the two-sided sign test's p, 2 * 0.5^n, is 0.031 at 6.
export const SIGN_TASKS = 6;

// A task is its repository, a line without one that of its title owner/repo#n, else an unknown one; its suite; and its title.
export const taskKey = (r: Run) => JSON.stringify([(r.repo ?? ENTRY.exec(r.task)?.[1])?.toLowerCase() ?? null, r.suite, r.task]);

// The report of bench.jsonl's runs of suite (any without) at or after since, those that count (counts). Per configuration and the models it ran (rowOf): its tasks, runs
// and solve rate, the mean over tasks of each task's solved share, with its standard error clustered by task (each task's share one
// value) and 95% interval. Per two configurations, on the tasks both ran: the paired difference, the mean of the per-task differences
// of the shares, with its error and interval; separable when the interval holds no 0. With the same difference on each task the
// interval has no width, so it is separable only from SIGN_TASKS tasks on.
export function report(all: Run[], suite?: string, since?: string, row = rowsOf(all)) {
  const taken = all.filter((r) => (suite === undefined || r.suite === suite) && (since === undefined || r.at >= since));
  const runs = taken.filter(counts);
  const byConfiguration = new Map<string, Map<string, { solved: number; k: number }>>();
  // Per configuration: its tokens, its time, and its fix rounds over its flow runs.
  const sums = new Map<string, { tokens: number | null; wallMs: number; rounds: number; flowed: number }>();
  for (const r of runs) {
    const used = tokensOf(r), sum = sums.get(row(r)) ?? { tokens: 0, wallMs: 0, rounds: 0, flowed: 0 };
    sums.set(row(r), { tokens: sum.tokens === null || used === null ? null : sum.tokens + used, wallMs: sum.wallMs + r.wallMs, rounds: sum.rounds + (r.rounds ?? 0), flowed: sum.flowed + (r.rounds === undefined ? 0 : 1) });
    const tasks = byConfiguration.get(row(r)) ?? new Map<string, { solved: number; k: number }>();
    const task = taskKey(r);
    const cell = tasks.get(task) ?? { solved: 0, k: 0 };
    tasks.set(task, { solved: cell.solved + (r.solved ? 1 : 0), k: cell.k + 1 });
    byConfiguration.set(row(r), tasks);
  }
  const shares = new Map([...byConfiguration].map(([label, tasks]) => [label, new Map([...tasks].map(([task, c]) => [task, c.solved / c.k]))]));
  const rates = [...byConfiguration].map(([configuration, tasks]) => {
    const { mean, se, low, high } = estimate([...shares.get(configuration)!.values()]);
    const solved = [...tasks.values()].reduce((n, c) => n + c.solved, 0);
    const { tokens, wallMs, rounds, flowed } = sums.get(configuration)!;
    return { configuration, tasks: tasks.size, runs: [...tasks.values()].reduce((n, c) => n + c.k, 0), solved, rate: mean, se, low, high, tokensPerSolved: solved && tokens !== null ? Math.round(tokens / solved) : null, minutesPerSolved: solved ? Math.round(wallMs / solved / 60_000) : null, roundsPerRun: flowed ? rounds / flowed : null };
  });
  const labels = [...shares.keys()];
  const differences = labels.flatMap((a, i) => labels.slice(i + 1).flatMap((b) => {
    const [sa, sb] = [shares.get(a)!, shares.get(b)!];
    const both = [...sa.keys()].filter((t) => sb.has(t));
    if (!both.length) return [];
    const { mean, se, low, high, flat } = estimate(both.map((t) => sa.get(t)! - sb.get(t)!));
    const separable = low !== null && high !== null && (low > 0 || high < 0) && (!flat || both.length >= SIGN_TASKS);
    return [{ a, b, tasks: both.length, difference: mean, se, low, high, separable }];
  }));
  return { rates, differences };
}

// The report of each risk class that has runs, and of the runs of unknown risk.
export function reportByRisk(all: Run[], suite?: string, since?: string) {
  // One model of a crashed run in each class.
  const row = rowsOf(all);
  return [...RISKS, 'unknown' as const].flatMap((risk) => {
    const mine = all.filter((r) => (r.risk ?? 'unknown') === risk);
    return mine.length ? [{ risk, ...report(mine, suite, since, row) }] : [];
  });
}

// Whether the bench shows candidate c at most margin below candidate first in solve rate: of their `full` configurations without a
// version, the paired difference c - first over the tasks both ran (report) has a low end of at least -margin, on SIGN_TASKS tasks or
// more. The low end is the lower of the 95% interval's and the mean less 3 / tasks (the rule of three: no task going worse among n
// bounds the share that would at 3 / n), so a tie or a near tie on few tasks, whose t interval is narrow, never holds. False without such runs.
export function withinMargin(runs: Run[], c: Pick<Configuration, 'agent' | 'model' | 'effort'>, first: Pick<Configuration, 'agent' | 'model' | 'effort'>, margin: number): boolean {
  const label = (x: Pick<Configuration, 'agent' | 'model' | 'effort'>) => labelOf({ agent: x.agent, model: x.model, ...(x.effort === undefined ? {} : { effort: x.effort }), variant: 'full' });
  const [a, b] = [label(c), label(first)];
  const d = report(currentModel(runs)).differences.find((d) => (d.a === a && d.b === b) || (d.a === b && d.b === a));
  if (d === undefined || d.tasks < SIGN_TASKS || d.low === null || d.high === null) return false;
  const [low, mean] = d.a === a ? [d.low, d.difference] : [-d.high, -d.difference];
  return clears(low, mean, d.tasks, margin);
}

// Whether a paired difference to the first or best is not significantly worse: its interval's low end and its mean less the rule of
// three's 3 / tasks both start no lower than -margin.
export const clears = (low: number, mean: number, tasks: number, margin: number) => Math.min(low, mean - 3 / tasks) >= -margin;

// How far below the best configuration's solve rate another's may lie, at the low end of their paired difference (withinMargin), to
// count as not significantly worse: for bench promote and for critical work's build candidates.
export const MARGIN = 0.05;

// Whether the measures a line holds are such ones as a run records.
function measured(r: Doc): boolean {
  const count = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
  const list = (v: unknown, is: (x: Doc) => boolean) => v === undefined || (Array.isArray(v) && v.every((x) => isObject(x) && is(x)));
  const [judge, scope, before] = [r['judge'], r['scope'], r['before']];
  return [r['waitMs'], r['questions'], r['repeats'], r['refused']].every(count) && [r['size'], r['language']].every((v) => v === undefined || typeof v === 'string')
    && (r['failure'] === undefined || ['crash', 'halt', 'bench'].includes(r['failure'] as Failure)) && (before === undefined || (Array.isArray(before) && before.every((b) => typeof b === 'boolean')))
    && (judge === undefined || (isObject(judge) && typeof judge['score'] === 'number' && judge['score'] >= 0 && judge['score'] <= 1 && typeof judge['reason'] === 'string' && typeof judge['by'] === 'string'))
    && (scope === undefined || (isObject(scope) && ['files', 'added', 'removed'].every((k) => scope[k] !== undefined && count(scope[k]))))
    && (r['userConfig'] === undefined || isObject(r['userConfig']))
    && (r['shares'] === undefined || (isObject(r['shares']) && FACTORS.every((f) => list((r['shares'] as Doc)[f], (s) => typeof s['name'] === 'string' && isObject(s['tokens']) && Object.values(s['tokens']).every((n) => typeof n === 'number') && count(s['ms']) && (s['usd'] === null || typeof s['usd'] === 'number')))))
    && list(r['defects'], (d) => SEVERITIES.includes(d['severity'] as Defect['severity']) && typeof d['text'] === 'string')
    && list(r['spend'], (s) => typeof s['agent'] === 'string' && typeof s['model'] === 'string' && isObject(s['tokens']) && Object.values(s['tokens']).every((n) => typeof n === 'number') && (s['usd'] === null || typeof s['usd'] === 'number'));
}

// The runs of bench.jsonl in the state folder: each line that parses as a run; none without the file.
export function benchLines(env: Env): Run[] {
  let source: string;
  try { source = readFileSync(join(stateFolder(env), 'bench.jsonl'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  return source.split('\n').flatMap((line) => {
    let r: unknown;
    try { r = JSON.parse(line); } catch { return []; }
    // A configuration as suiteOf() resolves it, so labelOf() cannot give a malformed one another's label.
    if (!isObject(r)) return [];
    // A class this version does not name reports as unknown.
    if (!RISKS.includes(r['risk'] as Risk)) delete r['risk'];
    const c = r['configuration'];
    const worker = () => { try { return isObject(c) && !!workerOf({ agent: c['agent'] as string, model: c['model'] as string, effort: c['effort'] as string | undefined }); } catch { return false; } };
    const configured = isObject(c) && typeof c['agent'] === 'string' && typeof c['model'] === 'string' && (c['effort'] === undefined || typeof c['effort'] === 'string') && worker() && VARIANTS.includes(c['variant'] as Variant) && (c['review'] === undefined || reviewerOf(c['review']) !== undefined) && (c['version'] === undefined || (typeof c['version'] === 'string' && VERSION.test(c['version']))) && flowRefusal(c['flow'], c['variant'], c['version']) === undefined && (c['settings'] === undefined || isObject(c['settings'])) && (c['tokenCap'] === undefined || isCap(c['tokenCap']));
    return typeof r['at'] === 'string' && (r['repo'] === undefined || r['repo'] === null || typeof r['repo'] === 'string') && typeof r['suite'] === 'string' && typeof r['task'] === 'string' && configured && typeof r['solved'] === 'boolean' && isObject(r['tokens']) && ['input_tokens', 'output_tokens', 'cache_creation_input_tokens'].every((k) => typeof (r['tokens'] as Doc)[k] === 'number') && [r['texts'], r['content']].every((v) => v === undefined || typeof v === 'string') && (r['findings'] === undefined || r['findings'] === null || Number.isSafeInteger(r['findings'])) && (r['rounds'] === undefined || (Number.isSafeInteger(r['rounds']) && (r['rounds'] as number) >= 0)) && [r['models'], r['reviewModels']].every((list) => list === undefined || (Array.isArray(list) && list.every((m) => typeof m === 'string' && MODEL_ID.test(m)))) && measured(r) ? [r as Run] : [];
  });
}
