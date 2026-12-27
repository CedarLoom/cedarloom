import type { Api } from './api.ts';
import { type BoardMatrixData, boardMatrix, partialMatrix } from './board-matrix.ts';
import { useLinks } from './github-page.ts';
import { dataOf, useAnswer } from './load.tsx';
import { useOverview } from './overview-read.ts';
import type { Task } from './task-measures.ts';
import { useStuckMinutes } from './use-stuck-minutes.ts';
import { useNow } from './when.tsx';

const REFRESH_MS = 60_000;

// The reads the board's tasks are built from beside the task records. Home and Health read the overview, Queue the start
// order: the board and a task's page share their answers.
export const useBoardReads = (client: Api) => ({
  overviewRead: useOverview(client),
  queueRead: useAnswer(['queue'], () => client.GET('/api/queue')),
  journal: dataOf(useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS).answered),
  stuckMinutes: useStuckMinutes(client),
  links: useLinks(),
});

/**
 * The board's data across every watched repository with `tasks`, the task records the caller read, refreshed with the
 * watcher's poll; null until the overview and the start order are read.
 */
export const useBoardMatrix = (client: Api, tasks: readonly Task[]): BoardMatrixData | null => {
  const { overviewRead, queueRead, journal, stuckMinutes, links } = useBoardReads(client);
  const now = useNow();
  const overview = dataOf(overviewRead.answered);
  const queue = dataOf(queueRead.answered);
  if (overview === null || queue === null) return null;
  return (overviewRead.partial ? partialMatrix : boardMatrix)(overview, {
    queue,
    tasks,
    journal,
    stuckMinutes,
    now,
    links,
  });
};
