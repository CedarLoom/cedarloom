import './task.css';
import { failureReason, GAVE_UP } from '@cedarloom/core';
import { Box, Group, Paper, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { LiveLog } from './live-log.tsx';
import { text } from './message.ts';
import { LoadRuns } from './task-runs.tsx';
import { numberText } from './task-format.ts';
import type { Task } from './task-measures.ts';

/** Whether the task's last job ended without success and nothing merged or closed the task since. */
export const unfinished = ({ outcome }: Task): boolean =>
  outcome !== null && outcome !== 'merged' && outcome !== 'closed';

// A question, a usage limit, a cap, a stop or a takeover is no failure: only its reason shows.
const verdictOf = (task: Task): string | null => {
  if (task.outcome === 'merged') return text('ui.tasks.verdict', { why: 'merged', reason: '' });
  const reason = failureReason(task);
  if (!GAVE_UP.has(task.outcome)) return reason;
  return text('ui.tasks.verdict', { why: reason === null ? 'none' : 'said', reason: reason ?? '' });
};

const toneOf = (task: Task): 'ok' | 'bad' | undefined => {
  if (task.outcome === 'merged') return 'ok';
  return GAVE_UP.has(task.outcome) ? 'bad' : undefined;
};

/** How a task ended, in words; nothing while it runs. */
export const Verdict = ({ task }: { task: Task }): ReactNode => {
  const said = verdictOf(task);
  return said === null ? null : <Text fw={600}>{said}</Text>;
};

/** What a task's page says first: its `state`, its score and how it ended. */
export const Answer = ({ task, state }: { task: Task; state: ReactNode }): ReactNode => (
  <Paper withBorder p="sm" w="100%" className="task-answer" data-tone={toneOf(task)}>
    <Group gap="sm">
      {state}
      {task.score !== null && (
        <Text size="sm" c="dimmed">
          {text('ui.tasks.scored', { score: numberText(task.score) })}
        </Text>
      )}
    </Group>
    <Verdict task={task} />
  </Paper>
);

/** The last output of the last run of a task that did not finish. */
export const LastOutput = ({ task, client }: { task: Task; client: Api }): ReactNode =>
  !unfinished(task) || (task.issue === null && task.pr === null) ? null : (
    <Box w="100%">
      <LoadRuns task={task} client={client} every={null}>
        {(runs) => {
          const run = runs.at(-1);
          const step = run?.steps.at(-1)?.step;
          return run === undefined || step === undefined ? (
            <Text size="sm" c="dimmed">
              {text('ui.runs.last-output-none')}
            </Text>
          ) : (
            <LiveLog runId={run.runId} step={step} ended />
          );
        }}
      </LoadRuns>
    </Box>
  );
