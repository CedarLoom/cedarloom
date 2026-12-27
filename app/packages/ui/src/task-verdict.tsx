import { failureReason } from '@cedarloom/core';
import { Box, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { LiveLog } from './live-log.tsx';
import { text } from './message.ts';
import { LoadRuns } from './task-runs.tsx';
import type { Task } from './task-measures.ts';

const failed = ({ outcome }: Task): boolean => outcome !== null && outcome !== 'merged' && outcome !== 'closed';

/** Why a failed, stopped or capped task did not work, in words, then the last output of its last run. */
export const FailedTask = ({ task, client }: { task: Task; client: Api }): ReactNode => {
  if (!failed(task)) return null;
  const reason = failureReason(task);
  return (
    <>
      <Text fw={600}>{text('ui.tasks.verdict', { why: reason === null ? 'none' : 'said', reason: reason ?? '' })}</Text>
      {(task.issue !== null || task.pr !== null) && (
        <LoadRuns task={task} client={client} every={null}>
          {(runs) => {
            const run = runs.at(-1);
            const step = run?.steps.at(-1)?.step;
            return run === undefined || step === undefined ? (
              <Text size="sm" c="dimmed">
                {text('ui.runs.last-output-none')}
              </Text>
            ) : (
              <Box w="100%">
                <LiveLog runId={run.runId} step={step} ended />
              </Box>
            );
          }}
        </LoadRuns>
      )}
    </>
  );
};
