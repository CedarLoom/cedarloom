import type { TaskRecords } from './cedarloom.ts';

type TaskRecord = TaskRecords[number];

/** For tests: the counts `cedarloom tasks --json` prints for a task with no CI round, finding, follow-up or question. */
export const QUIET_COUNTS: TaskRecord['counts'] = {
  ciRed: 0,
  ciGreen: 0,
  findings: { blocking: 0, important: 0, minor: 0 },
  followUps: 0,
  conflicts: 0,
  questions: 0,
};

/** For tests: the waits of a task that waited on nothing. */
export const NO_WAITS: TaskRecord['waits'] = { queue: 0, owner: 0, ci: 0, limit: 0 };
