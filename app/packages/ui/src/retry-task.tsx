import { Button, Checkbox, Stack, Text, Textarea } from '@mantine/core';
import { MAX_NOTE } from '@cedarloom/core';
import { type ReactNode, type RefObject, useId, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import type { MatrixTask } from './board-matrix.ts';
import { useReadOnly } from './client-context.ts';
import { SidePane, useLost } from './frame.tsx';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { itemOf } from './starts.tsx';
import { useReadAnew } from './stop-agent.tsx';
import type { Task } from './task-measures.ts';
import { failed } from './task-verdict.tsx';

interface Asked {
  fresh: boolean;
  note: string;
}

// Whether to start afresh, which a pull request cannot, and the note.
const Fields = ({
  pull,
  asked,
  change,
  sending,
}: {
  pull: boolean;
  asked: Asked;
  change: (asked: Asked) => void;
  sending: boolean;
}): ReactNode => (
  <>
    {!pull && (
      <Checkbox
        label={text('ui.retry.fresh')}
        description={text('ui.retry.fresh-about')}
        checked={asked.fresh}
        disabled={sending}
        onChange={({ currentTarget }) => change({ ...asked, fresh: currentTarget.checked })}
      />
    )}
    <Textarea
      label={text('ui.retry.note')}
      rows={6}
      maxLength={MAX_NOTE}
      value={asked.note}
      readOnly={sending}
      onChange={({ currentTarget }) => change({ ...asked, note: currentTarget.value })}
      ref={focusedInPlace}
    />
  </>
);

// The form of a retry, and what the command answered. A refused one keeps its fields.
const Retry = ({
  client,
  task,
  pull,
  close,
}: {
  client: Api;
  task: string;
  pull: boolean;
  close: () => void;
}): ReactNode => {
  const lost = useLost();
  const form = useId();
  const readAnew = useReadAnew();
  const [asked, setAsked] = useState<Asked>({ fresh: false, note: '' });
  const retrying = useRequest(async () => {
    const body = { task, fresh: asked.fresh, ...(asked.note.trim() === '' ? {} : { note: asked.note }) };
    return accepted(await client.POST('/api/watcher/retry', { body })).output;
  });
  const send = async (): Promise<void> => {
    if (await retrying.send()) setAsked({ ...asked, note: '' });
    await readAnew();
  };
  const off = lost || retrying.sending;
  return (
    <SidePane
      title={text('ui.retry.action')}
      onClose={close}
      foot={
        <Button type="submit" form={form} size="xs" loading={retrying.sending} disabled={off}>
          {text('ui.retry.action')}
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
          <Text size="sm">{text('ui.retry.about', { task, pull: String(pull) })}</Text>
          <Fields pull={pull} asked={asked} change={setAsked} sending={retrying.sending} />
          <SentAnswer key={retrying.submittedAt} shown={retrying.data} failed={retrying.error} focus />
        </Stack>
      </form>
    </SidePane>
  );
};

// A task whose last job failed, or whose pull request waits for the user, with no agent at work. The command refuses one that waits for
// something else than a retry, and says for what. A pull request past its token or time limit goes on with a new limit instead.
const stoppedShort = (task: Task, card: MatrixTask | undefined): boolean =>
  card?.running == null && (failed(task) || (task.pr !== null && card?.state === 'needs' && !card.capped));

/**
 * Has the watcher go on with a failed task or a stopped pull request with `cedarloom retry`. The form stays open with the command's
 * answer when the task starts meanwhile, and `home` then takes the focus as it closes. Nothing where the app only reads, and
 * nothing for an issue of a tracker outside the repository, whose key the task does not hold.
 */
export const RetryTask = ({
  task,
  card,
  client,
  home,
}: {
  task: Task;
  card: MatrixTask | undefined;
  client: Api;
  home: RefObject<HTMLElement | null>;
}): ReactNode => {
  const readOnly = useReadOnly();
  const lost = useLost();
  const [open, setOpen] = useState(false);
  const number = task.issue ?? task.pr;
  if (readOnly || task.tracker !== null || number === null) return null;
  const ref = itemOf({ repo: task.repo, number });
  const offered = stoppedShort(task, card);
  const close = (): void => {
    setOpen(false);
    if (!offered) home.current?.focus({ preventScroll: true });
  };
  return (
    <>
      {offered && (
        <Button
          size="compact-sm"
          variant="default"
          disabled={lost}
          aria-label={text('ui.retry.action-task', { task: ref })}
          onClick={() => setOpen(true)}
        >
          {text('ui.retry.action')}
        </Button>
      )}
      {open && <Retry client={client} task={ref} pull={task.pr !== null} close={close} />}
    </>
  );
};
