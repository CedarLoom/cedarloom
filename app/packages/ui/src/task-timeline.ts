import type { FullTask } from './task-measures.ts';

type Span = { start: string; end: string | null };

/** A phase's spans: none for the time in no phase. */
export const spansOf = (task: FullTask, phase: keyof FullTask['phases'] | 'wait'): Span[] =>
  phase === 'wait' ? [] : ([] as (Span | null)[]).concat(task.phases[phase]).filter((span) => span !== null);

/** The roles of a task's timeline, one lane each. */
const LANES = ['build', 'review', 'fix', 'ci', 'owner', 'merge'] as const;
type Lane = (typeof LANES)[number];

/** A stretch of a task's time as fractions of it from its start; `ms` its length. */
export type Bar = { from: number; to: number; ms: number };
export type Timeline = { lanes: { lane: Lane; bars: Bar[] }[]; idle: Bar[] };

const IDLE_MS = 3_600_000;

/**
 * Each lane's bars on a task's time from its start to its end, or to `now` while it runs, and each gap of more than an hour
 * in which it was in no phase. A span without an end lasts to the task's end; one past its start or end shows up to it.
 */
export const timelineOf = (task: FullTask, now: number): Timeline => {
  const start = Date.parse(task.start);
  const end = task.end === null ? now : Date.parse(task.end);
  const whole = Math.max(end - start, 1);
  const at = (time: number): number => Math.min(end, Math.max(start, time));
  const times = (spans: readonly Span[]): [number, number][] =>
    spans.map((span) => [at(Date.parse(span.start)), at(span.end === null ? end : Date.parse(span.end))]);
  const bar = ([from, to]: [number, number]): Bar => ({
    from: (from - start) / whole,
    to: (to - start) / whole,
    ms: to - from,
  });
  const idle: Bar[] = [];
  let busy = start;
  const all = ([] as (Span | null)[]).concat(...Object.values(task.phases)).filter((span) => span !== null);
  for (const [from, to] of times(all).toSorted(([a], [b]) => a - b)) {
    if (from - busy > IDLE_MS) idle.push(bar([busy, from]));
    busy = Math.max(busy, to);
  }
  if (end - busy > IDLE_MS) idle.push(bar([busy, end]));
  return { lanes: LANES.map((lane) => ({ lane, bars: times(spansOf(task, lane)).map(bar) })), idle };
};
