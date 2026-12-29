import { endedInQueue, GAVE_UP, type Report } from '@cedarloom/core';
import { costSumText, costText } from './task-format.ts';
import type { Task } from './task-measures.ts';

const DAY_MS = 86_400_000;

/** How many tasks merged and failed in the last 24 hours. */
export interface Today {
  merged: number;
  failed: number;
}

/** What the tokens of `rows` cost, a part without a price named; null before they are read. */
export const spentText = (rows: Report['tokens'] | null): string | null => {
  if (rows === null) return null;
  return rows.length === 0 ? costText(0) : costSumText(rows.map(({ costUsd }) => costUsd));
};

/** What ended within 24 hours before `now`, in milliseconds. */
export const endedToday = (tasks: readonly Task[], now: number): Today => {
  // The clock reads up to a minute late, so a task that ended after its reading counts too.
  const outcomes = tasks.flatMap((task) =>
    task.outcome === null || task.end === null || endedInQueue(task) || now - Date.parse(task.end) >= DAY_MS
      ? []
      : [task.outcome],
  );
  return {
    merged: outcomes.filter((outcome) => outcome === 'merged').length,
    failed: outcomes.filter((outcome) => GAVE_UP.has(outcome)).length,
  };
};
