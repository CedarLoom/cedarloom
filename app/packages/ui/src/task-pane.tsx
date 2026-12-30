import './inbox.css';
import './pulls.css';
import { roundsOf } from '@cedarloom/core';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { CapChange } from './cap-change.tsx';
import { SidePane } from './frame.tsx';
import { None } from './listing.tsx';
import { LiveLog, openRunOf } from './live-log.tsx';
import { dataOf, focusedInPlace, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { itemOf } from './starts.tsx';
import { type AgentStop, StopAgent, useAgentStop } from './stop-agent.tsx';
import { valueText } from './task-filters.tsx';
import { durationText, numberText, tokensText } from './task-format.ts';
import { hoursToMerge, type Task, tokensOf } from './task-measures.ts';
import { LastOutput, Verdict } from './task-verdict.tsx';
import { agentOf, TaskState, useMatrixTask } from './task.tsx';
import { When } from './when.tsx';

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

// Who created a task and their group; none is named for a deleted account or an integration.
const authorOf = ({ author, authorGroup }: Task): string =>
  authorGroup === null
    ? valueText('created-by', 'unknown')
    : `${author ?? text('ui.tasks.no-author')}, ${text('ui.tasks.group', { group: authorGroup })}`;

// What the list has no column for, and the numbers of its columns.
const Facts = ({ task }: { task: Task }): ReactNode => {
  const hours = hoursToMerge(task);
  const facts = [
    ['score', task.score === null ? null : numberText(task.score)],
    ['tokens', tokensOf(task) === null ? null : tokensText(tokensOf(task))],
    ['to_merge', hours === null ? null : durationText(hours * 3_600_000)],
    ['rounds', String(roundsOf(task))],
    ['created_by', authorOf(task)],
  ] as const;
  return (
    <dl className="inbox-facts">
      {facts.map(([column, value]) => (
        <div key={column}>
          <dt>{text('ui.column', { column })}</dt>
          <dd>{value ?? <None inherit />}</dd>
        </div>
      ))}
    </dl>
  );
};

// The task's state, title, end in words and output, then its token limit, Stop and numbers.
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
  const matrix = useMatrixTask(task, tasks, client);
  const card = matrix?.card;
  const ref = itemOf({ repo: task.repo, number: task.issue ?? task.pr });
  return (
    <Stack gap="md" align="flex-start" className="pull-text">
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs" w="100%">
        <Box miw={0}>
          <TaskState task={task} matrix={matrix} />
        </Box>
        <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          <When time={task.end ?? task.start} />
        </Text>
      </Group>
      <Box>
        {/* Takes the focus once a stopped agent's button is gone. */}
        <Text fw={600} tabIndex={-1} ref={(node: HTMLElement | null) => void (stop.home.current = node)}>
          {card?.title ?? task.title ?? ref}
        </Text>
        <Text size="sm" c="dimmed">
          {ref}
        </Text>
      </Box>
      <Verdict task={task} />
      <LastOutput task={task} client={client} />
      <Output task={task} client={client} />
      {card !== undefined && <CapChange client={client} task={card} />}
      <StopAgent job={agentOf(task, card, stop)} stop={stop} />
      <Facts task={task} />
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
