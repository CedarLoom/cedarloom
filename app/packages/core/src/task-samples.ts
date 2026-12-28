import type { TaskRecords } from './measures.ts';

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

/** For tests: the phases of a task that spent time in none. */
export const NO_PHASES: TaskRecord['phases'] = {
  queued: null,
  claimed: null,
  build: null,
  push: null,
  ci: [],
  review: [],
  fix: [],
  owner: [],
  merge: null,
};

/** For tests: the waits of a task that waited on nothing. */
export const NO_WAITS: TaskRecord['waits'] = { queue: 0, owner: 0, ci: 0, limit: 0 };

/** For tests: what a task record holds when no read gave its tracker, title, author, class or flow. */
export const UNREAD = {
  tracker: null,
  title: null,
  author: null,
  authorGroup: null,
  priority: null,
  flow: null,
  risk: null,
  reverted: null,
} satisfies Partial<TaskRecord>;
