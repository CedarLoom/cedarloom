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
  // What the last answered request set, until the overview reads the task's hold anew.
  const [set, setSet] = useState<{ from: boolean | null; hold: boolean } | null>(null);
  if (task.state !== 'queued' || task.number === null || task.hold === null) return null;
  const issue = `${task.repo}#${String(task.number)}`;
  const held = set !== null && set.from === task.hold ? set.hold : task.hold;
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
          ).then((answered) => answered && setSet({ from: task.hold, hold: !held }))
        }
      >
        {text('ui.hold.action', { action })}
      </Button>
      <SentAnswer sent={sent} />
    </Stack>
  );
};
