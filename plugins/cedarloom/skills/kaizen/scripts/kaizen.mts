// The plan's measures of one window, as JSON, from the watcher's tasks.jsonl and watcher.log (docs/monitor.md#kaizen-measures). Reads
// only; every measure but the window's two times is a number or an object of numbers, 0 where the window holds nothing to measure.
// --by prints them per UTC day or week, --rows one row per job instead; --repo and --owner narrow either to those repositories.
// Usage: node kaizen.mts [--since <n>m|h|d | <date>] [--until <n>m|h|d | <date>] [--by day|week | --rows] [--repo <owner/repo>]...
//        [--owner <owner>]...   (default: the last 7 days)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { hookSettings } from '../../../core/config.mts';
import { holds, readLog } from '../../../watcher/log.mts';
import { firstTry, fold, medians, read, scope, score, since, tasksFile, total, type Task } from '../../../watcher/tasks.mts';
import { help } from '../../../core/help.mts';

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

// The measures of the tasks that ended and the jobs that ended in [from, until), and of the starts the log held then. A job counts
// whatever its outcome: a failed, stopped or conflict job's tokens are part of what a merged change costs.
function measures(tasks: Task[], log: Held, from: string, until: string) {
  const inWindow = (t: string | null) => t !== null && t >= from && t < until;
  const ended = tasks.filter((t) => t.outcome !== null && t.outcome !== 'limit' && inWindow(t.end));
  const merged = ended.filter((t) => t.outcome === 'merged');
  const jobs = tasks.flatMap((t) => t.jobs).filter((j) => inWindow(j.end));
  const byAgent: Record<string, number> = {};
  for (const r of jobs.flatMap((j) => j.tokens ?? [])) byAgent[r.agent] = (byAgent[r.agent] ?? 0) + total([r])!;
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
  // The merged changes a commit reverted (tasks.mts REVERT_DAYS), counted by the agent and the model of the worker that built them:
  // the last build or fix job, as an earlier attempt's did not merge.
  const reverted = merged.filter((t) => t.reverted !== null);
  const builder = (t: Task) => t.jobs.findLast((j) => j.kind === 'build' || j.kind === 'fix');
  const tally = (key: (t: Task) => string) => {
    const counts: Record<string, number> = {};
    for (const t of reverted) counts[key(t)] = (counts[key(t)] ?? 0) + 1;
    return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  };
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
    revertsByAgent: tally((t) => builder(t)?.agent ?? 'unknown'),
    revertsByModel: tally((t) => builder(t)?.model ?? 'unknown'),
    runs: { tasks: ended.length, jobs: jobs.length, tokensUnread: jobs.filter((j) => !j.tokens).length, withOwner: owned.length },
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
  const { values } = parseArgs({ args, options: { since: { type: 'string' }, until: { type: 'string' }, by: { type: 'string' }, rows: { type: 'boolean' }, repo: { type: 'string', multiple: true }, owner: { type: 'string', multiple: true } } });
  const from = since(values.since ?? '7d');
  const until = values.until === undefined ? new Date().toISOString() : since(values.until);
  if (from >= until) throw new Error(`--since ${from} is not before --until ${until}`);
  const by = values.by;
  if (by !== undefined && by !== 'day' && by !== 'week') throw new Error(`--by takes day or week, not ${by}`);
  if (by && values.rows) throw new Error('--by and --rows do not go together');
  const inScope = scope(values.repo ?? [], values.owner ?? []);
  const file = tasksFile();
  const all = fold(read(file));
  const tasks = all.filter((t) => inScope(t.repo));
  let out: unknown;
  if (values.rows) out = rows(tasks, all, from, until);
  else {
    const log = readLog(dirname(file), from);
    // A held start's key names its repository as its first owner/repo word: owner/repo#n, queue owner/repo#n, owner/repo ready issues.
    const held = holds(log).filter((h) => inScope(/(?:^|\s)([^\s#]+\/[^\s#]+)/.exec(h.key)?.[1] ?? ''));
    out = by ? periods(from, until, by).map(([a, b]) => measures(tasks, held, a, b)) : measures(tasks, held, from, until);
  }
  console.log(JSON.stringify(out, null, 2));
}

if (!help(import.meta.url, process.argv.slice(2))) {
  try { main(process.argv.slice(2)); } catch (e) {
    console.error(`kaizen: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
