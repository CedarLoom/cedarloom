import { taskRef } from '@cedarloom/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { matrixTaskOf } from './board-matrix.ts';
import { useBoardMatrix } from './board-read.ts';
import { dataOf } from './load.tsx';
import type { AgentStop } from './stop-agent.tsx';
import { OpenTaskButton, PanelActions } from './task-actions.tsx';
import { useRecentTasks } from './task-reads.ts';

/**
 * The buttons of the task `name` (`owner/repo#n`) on a problem's card: the Board's where it holds the task, else
 * `fallback` and the way to the task's page where a record has one.
 */
export const ProblemWork = ({
  name,
  client,
  stop,
  fallback,
}: {
  name: string;
  client: Api;
  stop: AgentStop;
  fallback: ReactNode;
}): ReactNode => {
  const tasks = dataOf(useRecentTasks(client).answered)?.tasks ?? [];
  const data = useBoardMatrix(client, tasks);
  const [, repo, number] = /^(.+)#(\d+)$/.exec(name) ?? [];
  const card = data === null || repo === undefined ? undefined : matrixTaskOf(data, repo, Number(number));
  if (card !== undefined) return <PanelActions task={card} client={client} stop={stop} />;
  const record = tasks.filter((task) => taskRef(task) === name).toSorted((a, b) => b.start.localeCompare(a.start))[0];
  return (
    <>
      {fallback}
      {record !== undefined && <OpenTaskButton record={record} />}
    </>
  );
};
