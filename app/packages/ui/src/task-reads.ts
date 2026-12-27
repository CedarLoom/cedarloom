import type { TaskList, TaskOpened } from '@cedarloom/core';
import type { Api } from './api.ts';
import { type Answer, dataOf, type Renewed, useAnswer } from './load.tsx';

// The days Home's trends count; within them ends each task the Board, the queue and the running list look up.
const RECENT_HOURS = 14 * 24;

/**
 * The tasks that ended in the last 14 days, or within the hours a failed task stays a problem where those are more, and those
 * that have not ended. The pages without a list of all tasks share it.
 */
export const useRecentTasks = (client: Api): Renewed<TaskList> => {
  const thresholds = useAnswer(['thresholds'], () => client.GET('/api/thresholds'));
  const since = `${String(Math.max(RECENT_HOURS, dataOf(thresholds.answered)?.failedTaskHours ?? 0))}h`;
  return useAnswer(['tasks', { since }], () => client.GET('/api/tasks', { params: { query: { since } } }));
};

/** A read of one task: the key its views share and its request. */
export interface OpenedRead {
  queryKey: readonly unknown[];
  request: () => Promise<Answer<TaskOpened>>;
}

/** How to read the whole record of the task of an issue or pull request, that which started at `start` where given. */
export const openedRead = (
  client: Api,
  { repo, issue, pr, start }: { repo: string; issue: number | null; pr: number | null; start?: string },
): OpenedRead => {
  const query = {
    repo,
    ...(issue !== null && { issue }),
    ...(pr !== null && { pr }),
    ...(start !== undefined && { start }),
  };
  return {
    queryKey: ['tasks', 'opened', query],
    request: () => client.GET('/api/tasks/opened', { params: { query } }),
  };
};
