import { Button, Group } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import type { MatrixTask } from './board-matrix.ts';
import { HoldTask } from './hold-task.tsx';
import { text } from './message.ts';
import { type AgentStop, StopAgent } from './stop-agent.tsx';
import { type Task, taskKey } from './task-measures.ts';

/** A task's next step by its state: a ready one's place in the start order, the others to its GitHub page. */
export const TaskAction = ({ task }: { task: MatrixTask }): ReactNode => {
  const actionLabel = text('ui.board.matrix.action', { state: task.state });
  return task.state === 'queued' ? (
    <Button
      size="compact-sm"
      variant="filled"
      renderRoot={(props) => <Link to="/board" search={{ tab: 'queue' }} {...props} />}
    >
      {actionLabel}
    </Button>
  ) : (
    task.url !== null && (
      <Button size="compact-sm" variant="filled" component="a" href={task.url}>
        {actionLabel}
      </Button>
    )
  );
};

/** What the Board's panel does with a task: its next step, its hold, its page and the stop of its agent. */
export const PanelActions = ({ task, client, stop }: { task: MatrixTask; client: Api; stop: AgentStop }): ReactNode => {
  const detailsLabel = text('ui.board.matrix.details');
  return (
    <Group gap="xs">
      <TaskAction task={task} />
      <HoldTask client={client} task={task} />
      {task.taskId !== null ? (
        <Button
          size="compact-sm"
          variant="default"
          renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId: task.taskId ?? '' }} {...props} />}
        >
          {detailsLabel}
        </Button>
      ) : (
        task.url !== null && (
          <Button size="compact-sm" variant="default" component="a" href={task.url}>
            {detailsLabel}
          </Button>
        )
      )}
      <StopAgent job={task.running} stop={stop} />
    </Group>
  );
};

/** The way from a pane to its task's page. */
export const OpenTaskButton = ({ record }: { record: Task }): ReactNode => (
  <Button
    size="xs"
    renderRoot={(props) => <Link to="/tasks/$taskId" params={{ taskId: taskKey(record) }} {...props} />}
  >
    {text('ui.home.open-task')}
  </Button>
);
