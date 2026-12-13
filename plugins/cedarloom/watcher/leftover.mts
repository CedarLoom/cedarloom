// The watcher's leftover runs (docs/watcher-scheduled.md#leftover-runs), without I/O: a bench run (bench.mts) or a scoring batch
// (score.mts) on usage room that the signed-in account's next 7-day reset would discard, and a bench run for each Claude model that
// models.json gains, which waits for such room too. A leftover run never takes room the build workers could use before that reset.
import { counted, type Burn, type Usage } from './account-usage.mts';
import type { Host, Lines } from './host-usage.mts';

// The hours one task run of a bench takes at most: its worker stops after 60 minutes (bench.mts), and its checks run after it.
export const BENCH_RUN_HOURS = 1.5;
// shortcut: a scoring batch counts as one worker-hour, which a judge's tool-free calls stay below; measure it from scores.jsonl
// once batches have run.
export const JUDGE_HOURS = 1;
const DAY = 86_400_000;

export type Kind = 'bench' | 'judge';
// The room the next 7-day reset of host's signed-in account would discard: the points left under the account's weekly line, less
// what workers build workers burning b7 points per worker-hour could use until that reset; hours: the time until the reset.
export type Left = { points: number; hours: number; resetsAt: number; b7: number };
// What leftover.json keeps: seen, the Claude models of models.json at the last read (null before the first); pending, the models whose
// bench run waits; used, per kind the 7-day reset whose room its last run took.
export type Kept = { seen: string[] | null; pending: string[]; used: Partial<Record<Kind, number>> };
// The run to start: a bench run, for model or the suite's own models (null), or a scoring batch; hours, the most it takes.
export type Next = { kind: 'bench'; model: string | null; hours: number } | { kind: 'judge'; hours: number };

const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const time = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : undefined);

// leftover.json's state; a missing or hand-edited value counts as never seen.
export function keptOf(doc: Record<string, unknown>): Kept {
  const used = typeof doc['used'] === 'object' && doc['used'] !== null ? doc['used'] as Record<string, unknown> : {};
  const bench = time(used['bench']), judge = time(used['judge']);
  return { seen: texts(doc['seen']) ? doc['seen'] : null, pending: texts(doc['pending']) ? doc['pending'] : [], used: { ...(bench ? { bench } : {}), ...(judge ? { judge } : {}) } };
}

// The Claude models of models.json's grade table, each once.
export function claudeModels(doc: unknown): string[] {
  const grades = (doc as { grades?: { claude?: Record<string, { model?: unknown }> } } | null)?.grades?.claude ?? {};
  return [...new Set(Object.values(grades).flatMap((g) => (typeof g?.model === 'string' ? [g.model] : [])))];
}

// kept after a read of models: a model not seen at the last read waits for its bench run while bench is on. The first read only
// records the models, so no model counts as new on the watcher's first start.
export function withModels(kept: Kept, models: string[], bench: boolean): Kept {
  const added = kept.seen === null || !bench ? [] : models.filter((m) => !kept.seen?.includes(m));
  return { ...kept, seen: models, pending: [...kept.pending.filter((m) => models.includes(m)), ...added.filter((m) => !kept.pending.includes(m))] };
}

// The room the next 7-day reset of host's signed-in account would discard, or null while unknown: no reading of that account read
// ok, no 7-day reset ahead, or no measured 7-day burn. workers: the most build workers that can run at once.
export function leftover(usage: Usage, host: Host, rate: Burn, workers: number, lines: Lines, now: number): Left | null {
  const reading = usage.state === 'on' ? usage.hosts.find((h) => h.host === host) : undefined;
  const a = reading?.state === 'read' ? counted(reading.accounts).find((x) => x.active) : undefined;
  const seven = a?.seven;
  if (!a || !seven || seven.resetsAt === null || seven.resetsAt <= now || rate.b7 === null) return null;
  const hours = (seven.resetsAt - now) / 3_600_000;
  return { points: Math.max(0, (a.lines ?? lines).weekly - seven.pct) - workers * rate.b7 * hours, hours, resetsAt: seven.resetsAt, b7: rate.b7 };
}

// The leftover run to start now, or null. Each kind runs once per 7-day window, and only when its hours end before the reset and
// its burn over those hours fits in the room left. bench: its room and its task runs (tasks times configurations, one run each), or
// null while features.bench is off or there is no suite; a waiting model's run goes first. judge: its room, or null while
// features.judge is off.
export function nextRun(kept: Kept, bench: { left: Left | null; runs: number } | null, judge: Left | null): Next | null {
  const fits = (left: Left | null, hours: number, kind: Kind): left is Left => left !== null && hours <= left.hours && hours * left.b7 <= left.points
    && !(kept.used[kind] !== undefined && Math.abs(left.resetsAt - kept.used[kind]) < DAY);
  if (bench && fits(bench.left, bench.runs * BENCH_RUN_HOURS, 'bench')) return { kind: 'bench', model: kept.pending[0] ?? null, hours: bench.runs * BENCH_RUN_HOURS };
  if (fits(judge, JUDGE_HOURS, 'judge')) return { kind: 'judge', hours: JUDGE_HOURS };
  return null;
}
