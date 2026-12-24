// What a merged pull request costs (docs/monitor.md#cost-per-merged-pull-request): per UTC week the median over the merged tasks, split into
// what built, reviewed and fixed them, what went into work that never merged, and the setting changes and new CedarLoom versions between.
import { continued, median, total } from '@cedarloom/watcher/tasks';
import { endedInQueue, type Job, type StepTokens, type Task } from '@cedarloom/shared/task-record';

const DAY = 86_400_000;
const WEEKS = 8;

const PARTS = ['build', 'review', 'fix', 'other'] as const;
type Part = (typeof PARTS)[number];
// One unit's figures of a week. merges: the merged tasks the figures rest on; median: what one cost, null without one; parts: the median
// split by each part's share of what all of them cost; tenth: what the cheapest of the most expensive tenth cost, at least one task;
// unmerged: the sum over the tasks that ended without a merge; unknown: the tasks left out, as a job's tokens or their price is not known.
type Figures = { merges: number; median: number | null; parts: Record<Part, number>; tenth: number | null; unmerged: number; unknown: number };
type Change = { at: string; kind: 'setting' | 'version'; name: string };
// unsized: the ended tasks whose issue names no size, which count in all alone.
export type Week = { since: string; changes: Change[]; unsized: number; sizes: Record<'all' | 'small' | 'large', { usd: Figures; tokens: Figures }> };
// A setting change of cedarloom history --json.
export type Entry = { at: string; repo: string | null; outcome: string | null; config: { key: string } | null };

// The part a token row counts for: a reviewer's or verifier's is review whichever job started it, and a conflict's is other.
const partOf = (job: Job, row: StepTokens): Part => {
  if (job.kind === 'review' || row.step === 'review' || row.step === 'verify') return 'review';
  if (job.kind === 'follow-up') return 'fix';
  return job.kind === 'conflict' ? 'other' : 'build';
};

// What each part of a task took by valueOf, null where a job's rows or a row's value is not known.
function partsOf(task: Task, valueOf: (job: Job, row: StepTokens, index: number) => number | null): Record<Part, number> | null {
  const parts = { build: 0, review: 0, fix: 0, other: 0 };
  for (const job of task.jobs) {
    if (!job.tokens) return null;
    for (const [index, row] of job.tokens.entries()) {
      const value = valueOf(job, row, index);
      if (value === null) return null;
      parts[partOf(job, row)] += value;
    }
  }
  return parts;
}

const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);

function figures(tasks: Task[], valueOf: Parameters<typeof partsOf>[1]): Figures {
  const known = tasks.flatMap((task) => { const parts = partsOf(task, valueOf); return parts ? [{ merged: task.outcome === 'merged', parts, cost: sum(Object.values(parts)) }] : []; });
  const merged = known.filter((k) => k.merged), costs = merged.map((k) => k.cost).sort((a, b) => b - a);
  const middle = costs.length ? median(costs) : null, whole = sum(costs);
  return {
    merges: merged.length,
    median: middle,
    parts: Object.fromEntries(PARTS.map((part) => [part, whole ? (sum(merged.map((k) => k.parts[part])) / whole) * middle! : 0])) as Record<Part, number>,
    tenth: costs[Math.ceil(costs.length / 10) - 1] ?? null,
    unmerged: sum(known.filter((k) => !k.merged).map((k) => k.cost)),
    unknown: tasks.length - known.length,
  };
}

// The first start of each version after the first one the records name.
function versions(tasks: Task[]): Change[] {
  const firsts = new Map<string, string>();
  for (const { version, start } of tasks.flatMap((t) => t.jobs).sort((a, b) => a.start.localeCompare(b.start))) if (version !== null && !firsts.has(version)) firsts.set(version, start);
  return [...firsts].slice(1).map(([name, at]) => ({ at, kind: 'version', name }));
}

// The last WEEKS weeks from Monday, the running one last. costs: per job, the dollars of each of its token rows; inScope: the repositories
// that count (tasks.mts scope): a setting of no repository counts for each, and a version is the machine's, so every task names it.
export function mergeCosts(all: Task[], costs: Map<string, (number | null)[]>, history: Entry[], inScope: (repo: string | null) => boolean, now: number): { weeks: Week[]; repos: string[] } {
  const today = Math.floor(now / DAY) * DAY, monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY;
  const starts = Array.from({ length: WEEKS }, (_, i) => new Date(monday - (WEEKS - 1 - i) * 7 * DAY).toISOString());
  const ended = all.filter((t) => t.outcome !== null && !continued(t.outcome) && !endedInQueue(t) && t.jobs.length > 0 && t.end !== null && t.end >= starts[0]!);
  const settings = history.flatMap((e): Change[] => (e.config && e.outcome === 'ok' && (e.repo === null || inScope(e.repo)) ? [{ at: e.at, kind: 'setting', name: e.config.key }] : []));
  const changes = [...settings, ...versions(all)].sort((a, b) => a.at.localeCompare(b.at));
  const of = (tasks: Task[]) => ({ usd: figures(tasks, (job, _, index) => costs.get(job.job)?.[index] ?? null), tokens: figures(tasks, (_, row) => total([row])!) });
  const weeks = starts.map((since, i) => {
    const within = (at: string) => at >= since && (starts[i + 1] === undefined || at < starts[i + 1]!);
    const tasks = ended.filter((t) => inScope(t.repo) && within(t.end!));
    return { since, changes: changes.filter((c) => within(c.at)), unsized: tasks.filter((t) => t.size === null).length, sizes: { all: of(tasks), small: of(tasks.filter((t) => t.size === 'S' || t.size === 'M')), large: of(tasks.filter((t) => t.size === 'L')) } };
  });
  return { weeks, repos: [...new Set(ended.map((t) => t.repo))].sort() };
}
