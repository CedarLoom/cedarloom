import { taskRef } from '@cedarloom/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { matrixTaskOf, type RunningJob } from './project-matrix.ts';
import { useProjectMatrix } from './project-read.ts';
import { dataOf } from './load.tsx';
import { type AgentStop, StopAgent } from './stop-agent.tsx';
import { OpenTaskButton, PanelActions } from './task-actions.tsx';
import { useRecentTasks } from './task-reads.ts';

// The matrix keeps one job a task, and another agent on it may be at work: Stop ends the one the card names.
const agentOf = (name: string, job: string | null): RunningJob | null =>
  job !== null && name.includes('#') ? { task: name, job } : null;

/**
 * The buttons of the task `name` (`owner/repo#n`) on a problem's card: the matrix's where it holds the task, else
 * `fallback`, the way to the task's page where a record has one, and the stop of `job`, the agent the problem is about.
 */
export const ProblemWork = ({
  name,
  job,
  client,
  stop,
  fallback,
}: {
  name: string;
  job: string | null;
  client: Api;
  stop: AgentStop;
  fallback: ReactNode;
}): ReactNode => {
  const tasks = dataOf(useRecentTasks(client).answered)?.tasks ?? [];
  const data = useProjectMatrix(client, tasks);
  const [, repo, number] = /^(.+)#(\d+)$/.exec(name) ?? [];
  const card = data === null || repo === undefined ? undefined : matrixTaskOf(data, repo, Number(number));
  const running = agentOf(name, job);
  if (card !== undefined)
    return <PanelActions task={running === null ? card : { ...card, running }} client={client} stop={stop} />;
  const record = tasks.filter((task) => taskRef(task) === name).toSorted((a, b) => b.start.localeCompare(a.start))[0];
  return (
    <>
      {fallback}
      {record !== undefined && <OpenTaskButton record={record} />}
      <StopAgent job={running} stop={stop} />
    </>
  );
};
