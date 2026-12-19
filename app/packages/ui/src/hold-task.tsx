import { Button, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { SentAnswer, useSent } from './action.tsx';
import type { Api } from './api.ts';
import type { MatrixTask } from './board-matrix.ts';
import { text } from './message.ts';

/**
 * Hold or Release on a queued task's issue, with `cedarloom hold` and `cedarloom release`: a held start waits until it is
 * released. Shows what the command printed or why it refused; nothing for a task whose ready read recorded no hold, as an
 * outside tracker's issue or a repository without the ready read has.
 */
export const HoldTask = ({ client, task }: { client: Api; task: MatrixTask }): ReactNode => {
  const { sent, send } = useSent();
  if (task.state !== 'queued' || task.number === null || task.hold === null) return null;
  const issue = `${task.repo}#${String(task.number)}`;
  const action = task.hold ? 'release' : 'hold';
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        size="compact-sm"
        variant="default"
        loading={sent === 'sending'}
        aria-label={text('ui.hold.action-task', { action, task: issue })}
        onClick={() =>
          void send(
            () => client.POST('/api/watcher/hold', { body: { issue, hold: !task.hold } }),
            ({ output }) => output,
          )
        }
      >
        {text('ui.hold.action', { action })}
      </Button>
      <SentAnswer sent={sent} />
    </Stack>
  );
};
