import type { Api } from './api.ts';
import { type ProjectMatrixData, projectMatrix, partialMatrix } from './project-matrix.ts';
import { useLinks } from './github-page.ts';
import { dataOf, useAnswer } from './load.tsx';
import { useOverview } from './overview-read.ts';
import type { Task } from './task-measures.ts';
import { useStuckMinutes } from './use-stuck-minutes.ts';
import { useNow } from './when.tsx';

const REFRESH_MS = 60_000;

// The reads the matrix is built from beside the task records. Home and Health read the overview, Queue the start
// order: Projects and a task's page share their answers.
export const useProjectReads = (client: Api) => ({
  overviewRead: useOverview(client),
  queueRead: useAnswer(['queue'], () => client.GET('/api/queue')),
  journal: dataOf(useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS).answered),
  stuckMinutes: useStuckMinutes(client),
  links: useLinks(),
});

/**
 * The matrix across every watched repository with `tasks`, the task records the caller read, refreshed with the
 * watcher's poll; null until the overview and the start order are read.
 */
export const useProjectMatrix = (client: Api, tasks: readonly Task[]): ProjectMatrixData | null => {
  const { overviewRead, queueRead, journal, stuckMinutes, links } = useProjectReads(client);
  const now = useNow();
  const overview = dataOf(overviewRead.answered);
  const queue = dataOf(queueRead.answered);
  if (overview === null || queue === null) return null;
  return (overviewRead.partial ? partialMatrix : projectMatrix)(overview, {
    queue,
    tasks,
    journal,
    stuckMinutes,
    now,
    links,
  });
};
