import type { TaskRecords } from './cedarloom.ts';

/**
 * Why a task failed, stopped or was capped: the reason of its last job, whose outcome is the task's; null for a task that
 * runs, merged or closed, and where cedarloom gave no reason.
 */
export const failureReason = ({ outcome, jobs }: Pick<TaskRecords[number], 'outcome' | 'jobs'>): string | null =>
  outcome === null || outcome === 'merged' || outcome === 'closed' ? null : (jobs.at(-1)?.reason?.text ?? null);
