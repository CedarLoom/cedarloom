// The plan's measures of one window, as JSON, from the watcher's tasks.jsonl, watcher.log and run journals (docs/monitor.md#kaizen-measures).
// Reads only; every measure but the window's two times is a number or an object of numbers, 0 where the window holds nothing to measure.
// --by prints them per UTC day or week, --rows one row per job instead; --repo and --owner narrow either to those repositories.
// --propose instead records a local fence-prune proposal (packages/watcher/src/proposals.mts) for each flow point step that ran in the last
// kaizen.unusedFenceDays days without a hold, and ran before them too, and a reference-prune one for each unread reference file
// (reference-prune.mts); it files no issue.
// Usage: node kaizen.mts [--since <n>m|h|d | <date>] [--until <n>m|h|d | <date>] [--by day|week | --rows] [--repo <owner/repo>]...
//        [--owner <owner>]...   (default: the last 7 days)
//        node kaizen.mts --propose [--repo <owner/repo>]... [--owner <owner>]...
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { hookSettings, resolveConfig } from '@cedarloom/config/config';
import { POINT_NAMES } from '@cedarloom/config/flow';
import { listRuns } from '@cedarloom/flow/journal';
import { recordProposals, type ProposalInput } from '@cedarloom/watcher/proposals';
import { holds, readLog } from '@cedarloom/shared/log';
import { builder } from '@cedarloom/config/grade';
import { footprintThreshold } from '@cedarloom/watcher/footprint';
import { scope } from '@cedarloom/config/scope';
import { firstTry, fold, medians, read, score, since, tasksFile } from '@cedarloom/watcher/tasks';
import { continued, endedInQueue, total, type Task } from '@cedarloom/shared/task-record';
import { help } from '@cedarloom/shared/help';
import { sameRepo } from '@cedarloom/shared/repository';
import { unreadReferences } from './reference-prune.mts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;
const median = (n: number[]) => {
  if (!n.length) return 0;
  const s = n.toSorted((a, b) => a - b);
  return (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2;
};
const hours = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / HOUR;
type Held = ReturnType<typeof holds>;

// A flow point step's verdict in a run journal: its repository, point and step, by its name without its place in the list, when, whether
// it held and its run time (0 where its run did not record one). merge.before journals each run's verdict; pr.before only each job's last
// gate run (packages/watcher/src/run-journal.mts points), so a hold a later run passed is not there; the other points journal no verdict.
type PointRun = { repo: string; point: string; step: string; at: string; held: boolean; ms: number };
function pointRuns(): { points: PointRun[]; unreadable: string[] } {
  const { runs, unreadable } = listRuns();
  const points = runs.flatMap((run) => (run.repo === null ? [] : run.verdicts
    .filter((v) => (POINT_NAMES as string[]).includes(v.step))
    .map((v) => ({ repo: run.repo!, point: v.step, step: v.reviewer.replace(/^\d+\. /, ''), at: v.recordedAt, held: v.verdict === 'fail', ms: v.durationMs ?? 0 }))));
  return { points, unreadable: unreadable.map((u) => u.runId) };
}

// Per point and step, its runs, holds and run time in milliseconds in [from, until). Built as maps: a step named as an Object member, as
// __proto__, stays a step of its own.
function flowPoints(points: PointRun[], from: string, until: string) {
  const out = new Map<string, Map<string, { runs: number; holds: number; ms: number }>>();
  for (const p of points.filter((p) => p.at >= from && p.at < until).sort((a, b) => a.point.localeCompare(b.point) || a.step.localeCompare(b.step))) {
    const steps = out.get(p.point) ?? out.set(p.point, new Map()).get(p.point)!;
    const m = steps.get(p.step) ?? steps.set(p.step, { runs: 0, holds: 0, ms: 0 }).get(p.step)!;
    m.runs++;
    m.holds += p.held ? 1 : 0;
    m.ms += p.ms;
  }
  return Object.fromEntries([...out].map(([point, steps]) => [point, Object.fromEntries(steps)]));
}

// The point whose steps --propose judges: the only one that journals every run's verdict (PointRun).
const FENCED = 'merge.before';

// A fence-prune proposal per repository in scope for each merge.before step that ran in the last days days without a hold and has a run
// before them: a check that never catches a failure adds run time and nothing else. A user config step runs in every repository, so a
// hold in any of them keeps it.
function fences(points: PointRun[], days: number, now: number, inScope: (repo: string) => boolean): Map<string, ProposalInput[]> {
  const since = new Date(now - days * DAY).toISOString();
  const until = new Date(now).toISOString();
  const fenced = points.filter((p) => p.point === FENCED && p.at <= until);
  const heldSomewhere = new Set(fenced.filter((p) => p.held && p.at >= since && p.step.endsWith(' (user)')).map((p) => p.step));
  const steps = new Map<string, PointRun[]>();
  for (const p of fenced.filter((p) => inScope(p.repo))) {
    const key = JSON.stringify([p.repo.toLowerCase(), p.step]);
    steps.set(key, [...(steps.get(key) ?? []), p]);
  }
  const out = new Map<string, ProposalInput[]>();
  for (const runs of steps.values()) {
    const recent = runs.filter((p) => p.at >= since);
    if (!recent.length || recent.some((p) => p.held) || !runs.some((p) => p.at < since) || heldSomewhere.has(runs[0]!.step)) continue;
    const { repo, point, step: full } = runs[0]!;
    // A proposal's key, title and fields are one line of at most 500 or 200 characters (proposals.mts); a cut key keeps the whole name's hash.
    const step = full.length > 120 ? `${full.slice(0, 117)}...` : full;
    const named = full.length > 400 ? `${full.slice(0, 383)} ${createHash('sha256').update(full).digest('hex').slice(0, 16)}` : full;
    const seconds = Math.round(recent.reduce((s, p) => s + p.ms, 0) / 1000);
    const at = [...out.keys()].find((r) => sameRepo(r, repo)) ?? repo;
    out.set(at, [...(out.get(at) ?? []), {
      key: `fence-prune ${point} ${named}`,
      title: `Remove the ${point} step ${step}: no hold in ${days} days`,
      why: `It ran ${recent.length} times in the last ${days} days and held none.`,
      impact: `Its removal saves ${seconds} s of run time per ${days} days.`,
      evidence: `${recent.length} runs, 0 holds and ${seconds} s since ${since}, in this machine's run journals.`,
      removal: true,
      body: `The flow.points ${point} step ${step} ran ${recent.length} times on ${repo} since ${since} without a hold, ${seconds} s in all. A check that never catches a failure adds run time and nothing else: remove it from the config that sets it, or dismiss this proposal to keep it.\n`,
    }]);
  }
  return out;
}

// The measures of the tasks that ended, those that ended in the queue left out (endedInQueue), and the jobs that ended in [from, until), and of the starts the log held then. A job counts
// whatever its outcome: a failed, stopped or conflict job's tokens are part of what a merged change costs.
function measures(tasks: Task[], log: Held, points: PointRun[], from: string, until: string, footprint: number | null) {
  const inWindow = (t: string | null) => t !== null && t >= from && t < until;
  const ended = tasks.filter((t) => t.outcome !== null && !continued(t.outcome) && !endedInQueue(t) && inWindow(t.end));
  const merged = ended.filter((t) => t.outcome === 'merged');
  const jobs = tasks.flatMap((t) => t.jobs).filter((j) => inWindow(j.end));
  const byAgent: Record<string, number> = {};
  for (const r of jobs.flatMap((j) => j.tokens ?? [])) byAgent[r.agent ?? 'unknown'] = (byAgent[r.agent ?? 'unknown'] ?? 0) + total([r])!;
  const spent = Object.values(byAgent).reduce((s, n) => s + n, 0);
  const perMerge = (n: number) => (merged.length ? Math.round(n / merged.length) : 0);
  // A count of the merged tasks per merged task, to two digits.
  const eachMerge = (count: (t: Task) => number) => (merged.length ? round(merged.reduce((s, t) => s + count(t), 0) / merged.length, 2) : 0);
  const firstTries = merged.filter(firstTry);
  const held = log.filter((h) => inWindow(h.at));
  const heldByReason: Record<string, number> = {};
  for (const h of held) heldByReason[h.kind] = (heldByReason[h.kind] ?? 0) + 1;
  // Per merged change, from its claim (else its start) to its pull request, the pull request to the owner's first phase, that phase to
  // the merge (both over the changes with an owner phase) and the claim to the merge.
  const claim = (t: (typeof merged)[number]) => t.phases.claimed?.start ?? t.start;
  const owned = merged.filter((t) => t.phases.owner.length);
  // The merged changes a commit reverted (tasks.mts REVERT_DAYS), counted by the agent and the model of the worker that built them (builder).
  const reverted = merged.filter((t) => t.reverted !== null);
  const tally = (key: (t: Task) => string) => {
    const counts: Record<string, number> = {};
    for (const t of reverted) counts[key(t)] = (counts[key(t)] ?? 0) + 1;
    return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  };
  // Per review bot login, its threads on the merged changes and the share a later commit of the pull request addressed (tasks.mts botThreads).
  const byBot = Map.groupBy(merged.flatMap((t) => t.bots), (b) => b.bot);
  const addressedRate = Object.fromEntries([...byBot].sort(([a], [b]) => a.localeCompare(b)).map(([bot, threads]) => {
    const addressed = threads.filter((b) => b.addressed).length;
    return [bot, { threads: threads.length, addressed, rate: round(addressed / threads.length, 3) }];
  }));
  // The review bot threads of the second or later follow-ups that ended in the window, and the share the round gate would skip
  // (tasks.mts roundGate).
  const gated = jobs.flatMap((j) => (j.roundGate ? [j.roundGate] : []));
  const gateThreads = gated.reduce((s, g) => s + g.wouldStart + g.wouldSkip, 0);
  const wouldSkip = gated.reduce((s, g) => s + g.wouldSkip, 0);
  return {
    tokensPerMerge: perMerge(spent),
    tokensPerMergeByAgent: Object.fromEntries(Object.entries(byAgent).sort(([a], [b]) => a.localeCompare(b)).map(([h, n]) => [h, perMerge(n)])),
    merges: merged.length,
    mergesPerDay: round(merged.length / (hours(from, until) / 24), 2),
    firstTryRate: ended.length ? round(firstTries.length / ended.length, 3) : 0,
    ownerStops: jobs.filter((j) => j.outcome === 'stopped').length,
    heldStarts: held.length,
    heldByReason,
    medianHours: {
      claimToPr: round(median(merged.map((t) => hours(claim(t), t.phases.push!.end!))), 2),
      prToOwner: round(median(owned.map((t) => hours(t.phases.push!.end!, t.phases.owner[0]!.start))), 2),
      ownerToMerge: round(median(owned.map((t) => hours(t.phases.owner[0]!.start, t.end!))), 2),
      claimToMerge: round(median(merged.map((t) => hours(claim(t), t.end!))), 2),
    },
    ownerTouchesPerMerge: eachMerge((t) => t.phases.owner.length + t.counts.questions),
    conflictsPerMerge: eachMerge((t) => t.counts.conflicts),
    ciRunsPerMerge: eachMerge((t) => t.counts.ciRed + t.counts.ciGreen),
    reverts: reverted.length,
    revertRate: merged.length ? round(reverted.length / merged.length, 3) : 0,
    fixedAfterRate: merged.length ? round(merged.filter((t) => t.fixedAfter !== null).length / merged.length, 3) : 0,
    revertsByAgent: tally((t) => builder(t)?.agent ?? 'unknown'),
    revertsByModel: tally((t) => builder(t)?.model ?? 'unknown'),
    addressedRate,
    roundGate: { threads: gateThreads, wouldSkip, wouldSkipShare: gateThreads ? round(wouldSkip / gateThreads, 3) : 0 },
    runs: { tasks: ended.length, jobs: jobs.length, tokensUnread: jobs.filter((j) => !j.tokens).length, withOwner: owned.length },
    flowPoints: flowPoints(points, from, until),
    footprintThreshold: footprint,
    window: { since: from, until },
  };
}

// The UTC days, or weeks from Monday, that [from, until) touches, each cut to the window.
function periods(from: string, until: string, by: 'day' | 'week'): [string, string][] {
  const a = Date.parse(from);
  const b = Date.parse(until);
  const day = Math.floor(a / DAY) * DAY;
  const step = by === 'day' ? DAY : 7 * DAY;
  const out: [string, string][] = [];
  for (let t = by === 'day' ? day : day - ((new Date(day).getUTCDay() + 6) % 7) * DAY; t < b; t += step) {
    out.push([new Date(Math.max(t, a)).toISOString(), new Date(Math.min(t + step, b)).toISOString()]);
  }
  return out;
}

// The rubric scores of scores.jsonl in the CedarLoom state folder per repository and job, by scorer; a later row of a scorer wins.
function rubric(): Map<string, Record<string, number>> {
  let text = '';
  try { text = readFileSync(join(dirname(dirname(tasksFile())), 'scores.jsonl'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const found = new Map<string, Record<string, number>>();
  for (const line of text.split('\n')) {
    let row: { repo?: unknown; job?: unknown; scorer?: unknown; score?: unknown } | null;
    try { row = JSON.parse(line) as typeof row; } catch { continue; }
    if (!row || typeof row.repo !== 'string' || typeof row.job !== 'string' || typeof row.scorer !== 'string' || typeof row.score !== 'number') continue;
    const k = `${row.repo.toLowerCase()} ${row.job}`;
    found.set(k, { ...found.get(k), [row.scorer]: row.score });
  }
  return found;
}

// One row per job that ended in [from, until), by its end: its task, why it failed, its counted signals (tokens without cache reads, null where
// unread; failed and repeated tool calls), its task's outcome and score, and its rubric scores. all: every task, for the median
// tokens per job kind the task score weighs against, as cedarloom tasks computes it.
function rows(tasks: Task[], all: Task[], from: string, until: string) {
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const graded = rubric();
  return tasks.flatMap((t) => {
    const taskScore = score(t, kinds, scores);
    return t.jobs.filter((j) => j.end >= from && j.end < until).map((j) => ({
      repo: t.repo, issue: t.issue, pr: t.pr, job: j.job, kind: j.kind, agent: j.agent, start: j.start, end: j.end, outcome: j.outcome, reason: j.reason,
      tokens: total(j.tokens) ?? null, calls: j.calls, taskOutcome: t.outcome, taskScore, scores: graded.get(`${t.repo.toLowerCase()} ${j.job}`) ?? {},
    }));
  }).sort((a, b) => a.end.localeCompare(b.end));
}

function main(args: string[]) {
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, until: { type: 'string' }, by: { type: 'string' }, rows: { type: 'boolean' }, propose: { type: 'boolean' }, repo: { type: 'string', multiple: true }, owner: { type: 'string', multiple: true } } });
  if (values.propose) {
    if (values.since !== undefined || values.until !== undefined || values.by !== undefined || values.rows) throw new Error('--propose takes only --repo and --owner: its window is kaizen.unusedFenceDays');
    const days = resolveConfig({ project: null, skipProject: true }).kaizen.unusedFenceDays;
    const { points, unreadable } = pointRuns();
    // A run journal it cannot read may hold the hold that keeps a step.
    if (unreadable.length) throw new Error(`run journals not readable, so no proposal is recorded: ${unreadable.join(', ')}`);
    const inScope = scope(values.repo ?? [], values.owner ?? []);
    let references: ReturnType<typeof unreadReferences> = [];
    try { references = unreadReferences(inScope); } catch (e) { console.error(`kaizen: no reference-prune proposal recorded: ${(e as Error).message}`); }
    const proposed = [...fences(points, days, Date.now(), inScope), ...references].map(([repo, items]) => ({ repo, ...recordProposals({ origin: 'kaizen', repo, items }) }));
    console.log(JSON.stringify({ added: proposed.flatMap((p) => p.added.map((a) => ({ repo: p.repo, ...a }))), skipped: proposed.flatMap((p) => p.skipped.map((s) => ({ repo: p.repo, ...s }))) }, null, 2));
    return;
  }
  const from = since(values.since ?? '7d');
  const until = values.until === undefined ? new Date().toISOString() : since(values.until);
  if (from >= until) throw new Error(`--since ${from} is not before --until ${until}`);
  const by = values.by;
  if (by !== undefined && by !== 'day' && by !== 'week') throw new Error(`--by takes day or week, not ${by}`);
  if (by && values.rows) throw new Error('--by and --rows do not go together');
  const inScope = scope(values.repo ?? [], values.owner ?? []);
  const file = tasksFile();
  const events = read(file);
  const all = fold(events);
  const tasks = all.filter((t) => inScope(t.repo));
  let out: unknown;
  if (values.rows) out = rows(tasks, all, from, until);
  else {
    const log = readLog(dirname(file), from);
    // A held start's key names its repository as its first owner/repo word: owner/repo#n, queue owner/repo#n, owner/repo ready issues.
    const held = holds(log).filter((h) => inScope(/(?:^|\s)([^\s#]+\/[^\s#]+)/.exec(h.key)?.[1] ?? ''));
    const read = pointRuns();
    if (read.unreadable.length) console.error(`kaizen: run journals not readable, left out of flowPoints: ${read.unreadable.join(', ')}`);
    const points = read.points.filter((p) => inScope(p.repo));
    const footprint = footprintThreshold(events);
    out = by ? periods(from, until, by).map(([a, b]) => measures(tasks, held, points, a, b, footprint)) : measures(tasks, held, points, from, until, footprint);
  }
  console.log(JSON.stringify(out, null, 2));
}

if (!help(import.meta.url, process.argv.slice(2))) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`kaizen: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
