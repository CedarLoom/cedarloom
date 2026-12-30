import { Button, Stack } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import type { MatrixTask } from './project-matrix.ts';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';

/**
 * Hold or Release on a queued task's issue, with `cedarloom hold` and `cedarloom release`: a held start waits until it is
 * released. Shows what the command printed or why it refused; nothing for a task whose ready read recorded no hold, as an
 * outside tracker's issue or a repository without the ready read has.
 */
export const HoldTask = ({ client, task }: { client: Api; task: MatrixTask }): ReactNode => {
  const holding = useRequest(
    async (body: { issue: string; hold: boolean }) => accepted(await client.POST('/api/watcher/hold', { body })).output,
  );
  // The hold a successful command set, until a fresh overview differs from the one it started from.
  const [changed, setChanged] = useState<{ issue: string; from: boolean; to: boolean } | null>(null);
  const issue = `${task.repo}#${String(task.number)}`;
  // Another issue, or an overview that no longer reads what the command started from, ends the hold it set.
  if (changed !== null && (changed.issue !== issue || changed.from !== task.hold)) setChanged(null);
  if (task.state !== 'queued' || task.number === null || task.hold === null) return null;
  const from = task.hold;
  const held = changed === null ? from : changed.to;
  const action = held ? 'release' : 'hold';
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        size="compact-sm"
        variant="default"
        loading={holding.sending}
        aria-label={text('ui.hold.action-task', { action, task: issue })}
        onClick={() =>
          void holding.send({ issue, hold: !held }).then((answered) => {
            if (answered) setChanged({ issue, from, to: !held });
          })
        }
      >
        {text('ui.hold.action', { action })}
      </Button>
      <SentAnswer shown={holding.data} failed={holding.error} />
    </Stack>
  );
};
