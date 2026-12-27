import { Box, Button, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { CapChange } from './cap-change.tsx';
import { SidePane } from './frame.tsx';
import { LiveLog, openRunOf } from './live-log.tsx';
import { dataOf, focusedInPlace, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { itemOf } from './starts.tsx';
import { type AgentStop, StopAgent, useAgentStop } from './stop-agent.tsx';
import type { Task } from './task-measures.ts';
import { FailedTask } from './task-verdict.tsx';
import { agentOf, TaskState, TaskSummary, useBoardTask } from './task.tsx';

// What an agent at work on the task puts out now.
const Output = ({ task, client }: { task: Task; client: Api }): ReactNode => {
  const runs = dataOf(useAnswer(['journal'], () => client.GET('/api/journal')).answered)?.runs ?? [];
  const running = openRunOf(task, runs);
  if (running === null) return null;
  return (
    <Box w="100%">
      <LiveLog runId={running.runId} step={running.step} />
    </Box>
  );
};

// The task's state, title and output, then its token limit, Stop and numbers.
const Body = ({
  task,
  tasks,
  client,
  stop,
}: {
  task: Task;
  tasks: readonly Task[];
  client: Api;
  stop: AgentStop;
}): ReactNode => {
  const board = useBoardTask(task, tasks, client);
  const card = board?.card;
  const ref = itemOf({ repo: task.repo, number: task.issue ?? task.pr });
  return (
    <Stack gap="md" align="flex-start">
      <TaskState task={task} board={board} />
      <Box>
        {/* Takes the focus once a stopped agent's button is gone. */}
        <Text fw={600} tabIndex={-1} ref={(node: HTMLElement | null) => void (stop.home.current = node)}>
          {card?.title ?? task.title ?? ref}
        </Text>
        <Text size="sm" c="dimmed">
          {ref}
        </Text>
      </Box>
      <FailedTask task={task} client={client} />
      <Output task={task} client={client} />
      {card !== undefined && <CapChange client={client} task={card} />}
      <StopAgent job={agentOf(task, card, stop)} stop={stop} />
      <TaskSummary task={task} />
    </Stack>
  );
};

/** A task beside its list: its state, why it failed or what it puts out, its token limit and Stop, and the way to its page. */
export const TaskPane = ({
  task,
  tasks,
  client,
  open,
  close,
}: {
  task: Task;
  tasks: readonly Task[];
  client: Api;
  open: () => void;
  close: () => void;
}): ReactNode => {
  const stop = useAgentStop(client);
  return (
    <>
      {stop.dialog}
      <SidePane
        title={text('ui.tasks.pane')}
        onClose={close}
        foot={
          <Button size="xs" onClick={open} ref={focusedInPlace}>
            {text('ui.tasks.open')}
          </Button>
        }
      >
        <Body task={task} tasks={tasks} client={client} stop={stop} />
      </SidePane>
    </>
  );
};
