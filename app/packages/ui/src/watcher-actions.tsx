import { Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { type Outcome, outcomeOf, SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { text } from './message.ts';
import { Question } from './question.tsx';
import { useRequest } from './request.ts';

type Kind = 'watcher-restart' | 'watcher-stop';

const Controls = ({
  sending,
  restart,
  stop,
}: {
  sending: boolean;
  restart: () => void;
  stop: () => void;
}): ReactNode => (
  <Group gap="xs">
    <Button size="compact-sm" variant="default" disabled={sending} onClick={restart}>
      {text('ui.watcher.action', { action: 'restart' })}
    </Button>
    <Button size="compact-sm" variant="default" disabled={sending} onClick={stop}>
      {text('ui.watcher.action', { action: 'stop' })}
    </Button>
  </Group>
);

// What the last request answered; a restart says that the workers go on, unless it was refused.
const Said = ({
  restarting,
  sending,
  outcome,
}: {
  restarting: boolean;
  sending: boolean;
  outcome?: Outcome;
}): ReactNode => (
  <>
    {restarting && (sending || (outcome !== undefined && 'shown' in outcome)) && (
      <Text size="sm" role="status">
        {text('ui.watcher.restart', { done: String(!sending) })}
      </Text>
    )}
    {!sending && outcome !== undefined && <SentAnswer {...outcome} focus />}
  </>
);

const StopQuestion = ({
  workers,
  ...question
}: {
  workers: number;
  sending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): ReactNode => (
  <Question
    {...question}
    label={text('ui.palette.action', { action: 'stop' })}
    prompt={text('ui.watcher.stop-ask', { workers })}
    danger
    confirmLabel={text('ui.watcher.action', { action: 'stop' })}
  >
    {null}
  </Question>
);

/**
 * Restart and Stop of the running watcher, each with what the command answered. Stop asks first, as it ends the
 * `workers` too; a restart keeps them running.
 */
export const WatcherActions = ({
  client,
  running,
  workers,
}: {
  client: Api;
  running: boolean;
  workers: number;
}): ReactNode => {
  const readOnly = useReadOnly();
  const queries = useQueryClient();
  const [asked, setAsked] = useState(false);
  const request = useRequest(async (kind: Kind) => {
    const outcome = await outcomeOf(
      () => client.POST('/api/fix', { body: { kind } }),
      ({ output }) => output,
    );
    setAsked(false);
    // Not awaited: the answer shows while the views read anew.
    void queries.invalidateQueries();
    return outcome;
  });
  if (readOnly) return null;
  const outcome = request.error === null ? request.data : { failed: request.error };
  return (
    <Stack gap="xs" mt="xs" align="flex-start">
      {running && (
        <Controls
          sending={request.sending}
          restart={() => void request.send('watcher-restart')}
          stop={() => setAsked(true)}
        />
      )}
      <Said
        restarting={request.variables === 'watcher-restart'}
        sending={request.sending}
        {...(outcome !== undefined && { outcome })}
      />
      {asked && (
        <StopQuestion
          workers={workers}
          sending={request.sending}
          onConfirm={() => void request.send('watcher-stop')}
          onCancel={() => setAsked(false)}
        />
      )}
    </Stack>
  );
};
