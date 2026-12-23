// Where tokens went (docs/monitor.md#tokens-per-step): their mean, median and share per flow, flow step and reviewer over the task records,
// the rework each step's output caused, what each reviewer's findings cost, and what followed the merges. bench report counts its runs'
// steps with the same functions.
// Usage: node breakdown.mts [--json] [--since <n>m|h|d | <date>] [--repo <owner/repo>]... [--risk routine|elevated|critical]
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { builder } from '@cedarloom/config/grade';
import { escaped, printableJson } from '@cedarloom/shared/child';
import type { Risk } from '@cedarloom/shared/ranks';
import type { Job, StepTokens, Task, Tokens } from '@cedarloom/shared/task-record';
import { continued, fold, hoursToMerge, median, PICKS, picked, read, tasksFile, tokensKnown } from './tasks.mts';

type Spent = Pick<Tokens, 'input_tokens' | 'output_tokens' | 'cache_creation_input_tokens' | 'cache_read_input_tokens'>;
// fresh: input, output and cache writes; all: with the cache reads.
type Amount = { fresh: number; all: number };
type Figure = { mean: number; median: number; share: number | null };
type Use = { count: number; fresh: Figure; all: Figure };
type StepUse = { flow: string | null; step: string } & Use;

const adding = (amounts: Amount[]): Amount => amounts.reduce((s, a) => ({ fresh: s.fresh + a.fresh, all: s.all + a.all }), { fresh: 0, all: 0 });
const sum = (rows: Spent[]): Amount => adding(rows.map((r) => {
  const fresh = r.input_tokens + r.output_tokens + r.cache_creation_input_tokens;
  return { fresh, all: fresh + r.cache_read_input_tokens };
}));
const round = (n: number, by = 1) => Math.round(n * by) / by;
// The use of one key: parts holds what each task or run that has it spent there, whole what the share is of.
function use(parts: Amount[], whole: Amount): Use {
  const total = adding(parts);
  const figure = (k: keyof Amount): Figure => ({ mean: round(total[k] / parts.length), median: round(median(parts.map((p) => p[k]))), share: whole[k] ? round(total[k] / whole[k], 1000) : null });
  return { count: parts.length, fresh: figure('fresh'), all: figure('all') };
}
// The rows with the most fresh tokens first.
const heaviest = <T extends { use: Use | null }>(rows: T[]) => {
  const spent = ({ use: u }: T) => (u ? u.fresh.mean * u.count : 0);
  return rows.toSorted((a, b) => spent(b) - spent(a));
};

// The use of each step of a flow, over units (tasks or bench runs) with their token rows per step; the share is of the flow's tokens.
export function stepsOf(units: { flow: string | null; rows: (Spent & { step: string })[] }[]): StepUse[] {
  const steps = [...Map.groupBy(units, (u) => u.flow)].flatMap(([flow, mine]) => {
    const whole = adding(mine.map((u) => sum(u.rows)));
    const parts = mine.flatMap((u) => [...Map.groupBy(u.rows, (r) => r.step)].map(([step, rows]) => ({ step, amount: sum(rows) })));
    return [...Map.groupBy(parts, (p) => p.step)].map(([step, ps]) => ({ flow, step, use: use(ps.map((p) => p.amount), whole) }));
  });
  return heaviest(steps).map(({ use: u, ...key }) => ({ ...key, ...u }));
}

const nameOf = (r: Pick<Tokens, 'agent' | 'model'>) => `${r.agent} ${r.model}`;
// The rows of a job's reviewers: those it started, else, in a job that is a review itself, its own session's. A read-only step that
// reviews nothing, as a spec, is a review job by kind alone.
function reviewRows(j: Job): StepTokens[] {
  const rows = (j.tokens ?? []).filter((r) => r.role === 'reviewer');
  return rows.length || j.kind !== 'review' || !(j.reviews.length || j.step === 'review') ? rows : (j.tokens ?? []).filter((r) => r.role === 'main');
}
// The agent and model among rows that a verdict's reviewer, a name its session wrote, means: the one that holds the most of the name's
// words. The name itself where none or more than one does.
function reviewerOf(name: string, rows: StepTokens[]): string {
  const words = name.toLowerCase().split(/\s+/);
  const scored = [...new Map(rows.map((r) => [nameOf(r), { id: nameOf(r), held: words.filter((w) => w === r.agent || r.model.toLowerCase().includes(w)).length }])).values()];
  const most = Math.max(...scored.map((s) => s.held));
  const best = scored.filter((s) => s.held === most);
  return most > 0 && best.length === 1 ? best[0]!.id : name;
}

// tasks: those counted; unread: those left out, as a job's tokens are unread; a task no worker had is in neither. rework: the jobs each step's output caused (Job causedBy)
// and their tokens, which their own step counts too; by: null for a follow-up that recorded no cause. reviewers: use null for one whose
// tokens no row holds; raised, rejected and takeRate leave out a verdict without a raised count; takenPer100k: the findings taken per
// 100,000 fresh tokens of the jobs it gave a verdict in. merged: the merged tasks, those with unread tokens too; hours: the median from
// start to merge; retries: workers past the first on the step that built the change.
type Breakdown = {
  tasks: number; unread: number;
  flows: ({ flow: string | null } & Use)[];
  steps: StepUse[];
  rework: ({ flow: string | null; by: string | null; jobs: number } & Amount)[];
  reviewers: { reviewer: string; use: Use | null; raised: number; taken: number; rejected: number; takeRate: number | null; takenPer100k: number | null }[];
  merged: { flow: string | null; model: string | null; risk: Risk | null; tasks: number; reverted: number; fixedAfter: number; hours: number; retries: number; questions: number }[];
};

function reworkOf(tasks: Task[]): Breakdown['rework'] {
  const jobs = tasks.flatMap((t) => t.jobs.filter((j) => j.causedBy !== null || j.kind === 'follow-up').map((j) => ({ flow: t.flow, by: j.causedBy, ended: !continued(j.outcome), spent: sum(j.tokens!) })));
  return [...Map.groupBy(jobs, (j) => JSON.stringify([j.flow, j.by])).values()]
    .map((js) => ({ flow: js[0]!.flow, by: js[0]!.by, jobs: js.filter((j) => j.ended).length, ...adding(js.map((j) => j.spent)) })).toSorted((a, b) => b.fresh - a.fresh);
}

function reviewersOf(tasks: Task[], whole: Amount): Breakdown['reviewers'] {
  const uses = tasks.flatMap((t) => [...Map.groupBy(t.jobs.flatMap(reviewRows), nameOf)].map(([reviewer, rows]) => ({ reviewer, amount: sum(rows) })));
  // A run that continued leaves its verdicts to the run that continues it, whose worktree still holds them.
  const verdicts = tasks.flatMap((t) => t.jobs.filter((j) => !continued(j.outcome)).flatMap((j) => {
    const rows = reviewRows(j);
    return [...Map.groupBy(j.reviews, (r) => reviewerOf(r.reviewer, rows))].map(([reviewer, given]) => ({ reviewer, given, fresh: sum(rows.filter((r) => nameOf(r) === reviewer)).fresh }));
  }));
  return heaviest([...new Set([...uses, ...verdicts].map((r) => r.reviewer))].map((reviewer) => {
    const spent = uses.filter((u) => u.reviewer === reviewer).map((u) => u.amount);
    const mine = verdicts.filter((v) => v.reviewer === reviewer), given = mine.flatMap((v) => v.given);
    const counted = given.filter((v) => v.raised !== null);
    const raised = counted.reduce((s, v) => s + v.raised!, 0), kept = counted.reduce((s, v) => s + v.taken, 0);
    const taken = given.reduce((s, v) => s + v.taken, 0), fresh = mine.reduce((s, v) => s + v.fresh, 0);
    return { reviewer, use: spent.length ? use(spent, whole) : null, raised, taken, rejected: raised - kept, takeRate: raised ? round(kept / raised, 1000) : null, takenPer100k: fresh ? round((taken * 100_000) / fresh, 100) : null };
  }));
}

function mergedOf(tasks: Task[]): Breakdown['merged'] {
  const merged = tasks.flatMap((t) => {
    const hours = hoursToMerge(t);
    return hours === null ? [] : [{ t, hours, built: builder(t) }];
  });
  return [...Map.groupBy(merged, ({ t, built }) => JSON.stringify([t.flow, built?.model ?? null, t.risk])).values()].map((ms) => {
    const count = (n: (m: (typeof ms)[number]) => number) => ms.reduce((s, m) => s + n(m), 0);
    const { t, built } = ms[0]!;
    return {
      flow: t.flow, model: built?.model ?? null, risk: t.risk, tasks: ms.length,
      reverted: count((m) => Number(m.t.reverted !== null)), fixedAfter: count((m) => Number(m.t.fixedAfter !== null)), hours: round(median(ms.map((m) => m.hours)), 10),
      retries: count((m) => Math.max(0, m.t.jobs.filter((j) => j.step === m.built?.step && !continued(j.outcome)).length - 1)), questions: count((m) => m.t.counts.questions),
    };
  }).toSorted((a, b) => b.tasks - a.tasks);
}

export function breakdown(all: Task[]): Breakdown {
  const worked = all.filter((t) => t.jobs.length > 0), known = worked.filter(tokensKnown);
  const units = known.map((t) => ({ flow: t.flow, rows: t.jobs.flatMap((j) => j.tokens!) }));
  const whole = adding(units.map((u) => sum(u.rows)));
  const flows = [...Map.groupBy(units, (u) => u.flow)].map(([flow, us]) => ({ flow, use: use(us.map((u) => sum(u.rows)), whole) }));
  return { tasks: known.length, unread: worked.length - known.length, flows: heaviest(flows).map(({ flow, use: u }) => ({ flow, ...u })), steps: stepsOf(units), rework: reworkOf(known), reviewers: reviewersOf(known, whole), merged: mergedOf(all) };
}

// rows as a table, its heads first; none without a row below them.
function table(rows: (string | number)[][]): string[] {
  const text = rows.map((r) => r.map((c) => escaped(String(c))));
  const widths = text[0]!.map((_, i) => Math.max(...text.map((r) => r[i]!.length)));
  return rows.length < 2 ? [] : text.map((r) => r.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd());
}
const percent = (share: number | null) => (share === null ? '-' : `${round(share * 100, 10)}%`);
const HEADS = ['FRESH MEAN', 'MEDIAN', 'SHARE', 'ALL MEAN', 'MEDIAN', 'SHARE'];
const cells = (u: Use | null) => (u ? [u.fresh, u.all].flatMap((f) => [f.mean, f.median, percent(f.share)]) : HEADS.map(() => '-'));

// The steps of stepsOf as a table: group heads the flow's column, unit the count's.
export const stepLines = (steps: StepUse[], group: string, unit: string): string[] => table([[group, 'STEP', unit, ...HEADS], ...steps.map((s) => [s.flow ?? '-', s.step, s.count, ...cells(s)])]);

function breakdownLines(b: Breakdown): string[] {
  const tables = [
    table([['FLOW', 'TASKS', ...HEADS], ...b.flows.map((f) => [f.flow ?? '-', f.count, ...cells(f)])]),
    stepLines(b.steps, 'FLOW', 'TASKS'),
    table([['FLOW', 'REWORK CAUSED BY', 'JOBS', 'FRESH', 'ALL'], ...b.rework.map((r) => [r.flow ?? '-', r.by ?? 'not recorded', r.jobs, r.fresh, r.all])]),
    table([['REVIEWER', 'TASKS', ...HEADS, 'RAISED', 'TAKEN', 'REJECTED', 'TAKE RATE', 'TAKEN/100K'], ...b.reviewers.map((r) => [r.reviewer, r.use?.count ?? '-', ...cells(r.use), r.raised, r.taken, r.rejected, percent(r.takeRate), r.takenPer100k ?? '-'])]),
    table([['FLOW', 'BUILD MODEL', 'RISK', 'MERGED', 'REVERTED', 'FIXED AFTER', 'HOURS TO MERGE', 'RETRIES', 'QUESTIONS'], ...b.merged.map((m) => [m.flow ?? '-', m.model ?? '-', m.risk ?? '-', m.tasks, m.reverted, m.fixedAfter, m.hours, m.retries, m.questions])]),
  ];
  return [`${b.tasks} tasks counted, ${b.unread} left out as their tokens are unread`, ...tables.flatMap((t) => (t.length ? ['', ...t] : []))];
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    const { values } = parseArgs({ options: PICKS });
    const spent = breakdown(picked(fold(read(tasksFile())), values));
    console.log(values.json ? printableJson(spent, 2) : breakdownLines(spent).join('\n'));
  } catch (e) {
    console.error(`tasks: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
