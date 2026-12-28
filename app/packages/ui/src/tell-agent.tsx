import { Button, Stack, Text, Textarea } from '@mantine/core';
import { MAX_NOTE } from '@cedarloom/core';
import { type ReactNode, type RefObject, useId, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import type { RunningJob } from './board-matrix.ts';
import { useReadOnly } from './client-context.ts';
import { SidePane, useLost } from './frame.tsx';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { useReadAnew } from './stop-agent.tsx';

// The form of a note to one job, and what the command answered. A refused note stays in its field.
const Note = ({ client, job, close }: { client: Api; job: RunningJob; close: () => void }): ReactNode => {
  const lost = useLost();
  const form = useId();
  const readAnew = useReadAnew();
  const [note, setNote] = useState('');
  const telling = useRequest(
    async () =>
      accepted(await client.POST('/api/watcher/tell', { body: { task: job.task, job: job.job, note } })).output,
  );
  const send = async (): Promise<void> => {
    if (await telling.send()) setNote('');
    await readAnew();
  };
  const off = lost || telling.sending || note.trim() === '';
  return (
    <SidePane
      title={text('ui.tell.action')}
      onClose={close}
      foot={
        <Button type="submit" form={form} size="xs" loading={telling.sending} disabled={off}>
          {text('ui.tell.confirm')}
        </Button>
      }
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!off) void send();
        }}
      >
        <Stack gap="md">
          <Text size="sm">{text('ui.tell.about', { task: job.task })}</Text>
          <Textarea
            label={text('ui.tell.note')}
            rows={6}
            maxLength={MAX_NOTE}
            value={note}
            readOnly={telling.sending}
            onChange={({ currentTarget }) => setNote(currentTarget.value)}
            ref={focusedInPlace}
          />
          <SentAnswer key={telling.submittedAt} shown={telling.data} failed={telling.error} focus />
        </Stack>
      </form>
    </SidePane>
  );
};

/**
 * Sends the user's note to a running agent with `cedarloom tell`, which stops it and has it go on with the note. The form stays
 * open with the command's answer when the agent's run ends meanwhile, and `home` then takes the focus as it closes. Nothing where
 * the app only reads.
 */
export const TellAgent = ({
  job,
  client,
  home,
}: {
  job: RunningJob | null;
  client: Api;
  home: RefObject<HTMLElement | null>;
}): ReactNode => {
  const readOnly = useReadOnly();
  const lost = useLost();
  const [told, setTold] = useState<RunningJob | null>(null);
  if (readOnly) return null;
  const close = (): void => {
    setTold(null);
    if (job === null) home.current?.focus({ preventScroll: true });
  };
  return (
    <>
      {job !== null && (
        <Button
          size="compact-sm"
          variant="default"
          disabled={lost}
          aria-label={text('ui.tell.action-task', { task: job.task })}
          onClick={() => setTold(job)}
        >
          {text('ui.tell.action')}
        </Button>
      )}
      {told !== null && <Note key={told.job} client={client} job={told} close={close} />}
    </>
  );
};
