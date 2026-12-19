import { Button, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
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
  // The hold a successful command set, until a fresh overview differs from the one it started from.
  const [changed, setChanged] = useState<{ from: boolean; to: boolean } | null>(null);
  if (task.state !== 'queued' || task.number === null || task.hold === null) return null;
  const issue = `${task.repo}#${String(task.number)}`;
  const from = task.hold;
  const held = changed !== null && changed.from === from ? changed.to : from;
  const action = held ? 'release' : 'hold';
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        size="compact-sm"
        variant="default"
        loading={sent === 'sending'}
        aria-label={text('ui.hold.action-task', { action, task: issue })}
        onClick={() =>
          void send(
            () => client.POST('/api/watcher/hold', { body: { issue, hold: !held } }),
            ({ output }) => output,
          ).then((answered) => {
            if (answered) setChanged({ from, to: !held });
          })
        }
      >
        {text('ui.hold.action', { action })}
      </Button>
      <SentAnswer sent={sent} />
    </Stack>
  );
};
