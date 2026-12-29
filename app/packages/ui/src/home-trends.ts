import { endedInQueue, GAVE_UP, type Report } from '@cedarloom/core';
import { costSumText, costText } from './task-format.ts';
import type { Task } from './task-measures.ts';

const DAY_MS = 86_400_000;
const WEEK = 7;

/** Counts per day of the last 7, oldest first; a day is a span of 24 hours, the last one ending now. */
type Days = number[];

/** What Home's tiles and its chart of tasks per day show of the tasks that ended. */
export interface Trends {
  /** The date each day ends on, as YYYY-MM-DD in UTC. */
  days: string[];
  /** Merged in the last day, and per day. */
  merged: { count: number; days: Days };
  /** Failed in the last 7 days, per day, and in the 7 days before. */
  failed: { count: number; days: Days; before: number };
  /** Each outcome of the last 7 days, in alphabetical order, per day. */
  outcomes: { outcome: string; days: Days }[];
}

const gaveUp = (outcome: string): boolean => GAVE_UP.has(outcome);

const sum = (counts: readonly number[]): number => counts.reduce((total, n) => total + n, 0);

/** What the tokens of `rows` cost, a part without a price named; null before they are read. */
export const spentText = (rows: Report['tokens'] | null): string | null => {
  if (rows === null) return null;
  return rows.length === 0 ? costText(0) : costSumText(rows.map(({ costUsd }) => costUsd));
};

/** The trends of the tasks that ended within 14 days before `now`, in milliseconds. */
export const trendsOf = (tasks: readonly Task[], now: number): Trends => {
  // The clock reads up to a minute late, so a task that ended after its reading counts in the last day.
  const ended = tasks.flatMap((task) =>
    task.outcome === null || task.end === null || endedInQueue(task)
      ? []
      : [{ outcome: task.outcome, back: Math.max(0, Math.floor((now - Date.parse(task.end)) / DAY_MS)) }],
  );
  // The counts of the outcomes `counts` takes, in the 7 days that end `skip` days before now.
  const week = (counts: (outcome: string) => boolean, skip = 0): Days =>
    Array.from({ length: WEEK }, (_, index) => {
      const back = skip + WEEK - 1 - index;
      return ended.filter((task) => counts(task.outcome) && task.back === back).length;
    });
  const failed = week(gaveUp);
  const merged = week((outcome) => outcome === 'merged');
  return {
    days: Array.from({ length: WEEK }, (_, index) =>
      new Date(now - (WEEK - 1 - index) * DAY_MS).toISOString().slice(0, 10),
    ),
    merged: { count: merged.at(-1) ?? 0, days: merged },
    failed: { count: sum(failed), days: failed, before: sum(week(gaveUp, WEEK)) },
    outcomes: [...new Set(ended.filter(({ back }) => back < WEEK).map(({ outcome }) => outcome))]
      .toSorted()
      .map((outcome) => ({ outcome, days: week((one) => one === outcome) })),
  };
};
