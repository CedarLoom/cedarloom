import { MAX_NOTE } from '@cedarloom/core';
import { Button, NativeSelect, Radio, Stack, Text, Textarea } from '@mantine/core';
import { type ReactNode, type RefObject, useId, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { CopyLine } from './copy-line.tsx';
import { SidePane, useLost } from './frame.tsx';
import { dataOf, Failed, focused, focusedInPlace, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { itemOf } from './starts.tsx';
import { useReadAnew } from './stop-agent.tsx';
import type { Task } from './task-measures.ts';

type Handback = components['schemas']['TaskHandbackInput'];

const CHANGES = ['keep', 'push', 'discard'] as const;
// `here` passes no stage: the watcher goes on from where the job stood.
const STAGES = ['here', 'build', 'review', 'merge'] as const;

interface HeldJob {
  taken: boolean;
  /** What `cedarloom take` and `handback` name it by; null for an outside tracker's issue without a pull request. */
  ref: string | null;
}

// The job of `task` that the user holds, else the one whose agent runs; null without either.
const useHeldJob = (client: Api, task: Task): HeldJob | null => {
  const overview = dataOf(useAnswer(['overview'], () => client.GET('/api/overview')).answered);
  const jobs = (overview?.inProgress ?? []).filter(
    (job) =>
      job.repo.toLowerCase() === task.repo.toLowerCase() &&
      [task.issue, task.pr].some((number) => number !== null && job.numbers.includes(number)),
  );
  const job = jobs.find(({ status }) => status === 'taken') ?? jobs.find(({ status }) => status === 'running');
  if (job === undefined) return null;
  // The app names no outside tracker's issue, so such a task goes by its pull request.
  const number = [task.pr, task.tracker === null ? task.issue : null].find(
    (own) => own !== null && job.numbers.includes(own),
  );
  return {
    taken: job.status === 'taken',
    ref: number === undefined ? null : itemOf({ repo: task.repo, number }),
  };
};

// Where the taken work lies and how to open its agent's session, which take the focus as the buttons go.
const Taken = ({ worktree, session }: components['schemas']['TaskTaken']): ReactNode => (
  <Stack gap="xs" tabIndex={-1} ref={focused}>
    <Text size="sm">{text('ui.take.folder', { named: String(worktree !== null) })}</Text>
    {worktree !== null && <CopyLine line={worktree} />}
    {session !== null && (
      <>
        <Text size="sm">{text('ui.take.session')}</Text>
        <CopyLine line={session.open} />
      </>
    )}
  </Stack>
);

// The question before the agent stops, then where its work lies.
const Take = ({ client, task, close }: { client: Api; task: string; close: () => void }): ReactNode => {
  const lost = useLost();
  const readAnew = useReadAnew();
  const taking = useRequest(async () => accepted(await client.POST('/api/watcher/take', { body: { task } })));
  const send = async (): Promise<void> => {
    await taking.send();
    await readAnew();
  };
  const leave = (): void => {
    if (!taking.sending) close();
  };
  return (
    <SidePane
      title={text('ui.take.ask')}
      onClose={leave}
      foot={
        taking.data === undefined && (
          <>
            {/* The focus starts on Cancel, so a held Enter key takes nothing over. */}
            <Button size="xs" variant="default" disabled={taking.sending} onClick={close} ref={focusedInPlace}>
              {text('ui.feature.cancel')}
            </Button>
            <Button size="xs" loading={taking.sending} disabled={lost} onClick={() => void send()}>
              {text('ui.take.action')}
            </Button>
          </>
        )
      }
    >
      <Stack gap="md">
        <Text size="sm">{text('ui.take.about', { task })}</Text>
        {taking.data !== undefined && <Taken {...taking.data} />}
        {taking.error !== null && <Failed message={taking.error} focus />}
      </Stack>
    </SidePane>
  );
};

type Choice = Required<Pick<Handback, 'changes'>> & { stage: (typeof STAGES)[number]; summary: string };

// What happens to the user's changes, where the watcher goes on and what they did.
const Choices = ({
  choice,
  change,
  sending,
}: {
  choice: Choice;
  change: (choice: Choice) => void;
  sending: boolean;
}): ReactNode => (
  <>
    <Radio.Group<Choice['changes']>
      label={text('ui.give-back.changes')}
      value={choice.changes}
      onChange={(changes) => change({ ...choice, changes })}
    >
      <Stack gap="xs" mt="xs">
        {CHANGES.map((changes) => (
          <Radio
            key={changes}
            value={changes}
            disabled={sending}
            label={text('ui.give-back.change', { changes })}
            ref={changes === choice.changes ? focusedInPlace : undefined}
          />
        ))}
      </Stack>
    </Radio.Group>
    <NativeSelect
      label={text('ui.give-back.stage')}
      description={text('ui.give-back.stage-about')}
      value={choice.stage}
      disabled={sending}
      data={STAGES.map((stage) => ({ value: stage, label: text('ui.give-back.stage-option', { stage }) }))}
      onChange={({ currentTarget }) =>
        change({ ...choice, stage: STAGES.find((stage) => stage === currentTarget.value) ?? 'here' })
      }
    />
    <Textarea
      label={text('ui.give-back.summary')}
      rows={4}
      maxLength={MAX_NOTE}
      value={choice.summary}
      readOnly={sending}
      onChange={({ currentTarget }) => change({ ...choice, summary: currentTarget.value })}
    />
  </>
);

// Sends the choices to `cedarloom handback`; a discard is asked about once more.
const useGiving = (client: Api, task: string) => {
  const readAnew = useReadAnew();
  const [choice, setChoice] = useState<Choice>({ changes: 'keep', stage: 'here', summary: '' });
  const [asking, setAsking] = useState(false);
  const giving = useRequest(async () => {
    const { changes, stage, summary } = choice;
    const body: Handback = {
      task,
      changes,
      ...(stage === 'here' ? {} : { stage }),
      ...(summary.trim() === '' ? {} : { summary }),
    };
    return accepted(await client.POST('/api/watcher/handback', { body })).output;
  });
  const send = async (): Promise<void> => {
    await giving.send();
    setAsking(false);
    await readAnew();
  };
  const submit = (): void => {
    if (giving.sending || giving.data !== undefined) return;
    if (choice.changes === 'discard') setAsking(true);
    else void send();
  };
  return { choice, setChoice, asking, setAsking, giving, send, submit };
};

// Give back, or the question a discard asks.
const Foot = ({ form, state }: { form: string; state: ReturnType<typeof useGiving> }): ReactNode => {
  const lost = useLost();
  const { asking, setAsking, giving, send } = state;
  if (!asking) {
    return (
      <Button key="send" type="submit" form={form} size="xs" loading={giving.sending} disabled={lost}>
        {text('ui.give-back.action')}
      </Button>
    );
  }
  return (
    <>
      {/* The focus starts on Cancel, so a held Enter key discards nothing. */}
      <Button
        key="cancel"
        size="xs"
        variant="default"
        disabled={giving.sending}
        onClick={() => setAsking(false)}
        ref={focusedInPlace}
      >
        {text('ui.feature.cancel')}
      </Button>
      <Button
        key="discard"
        size="xs"
        color="red.9"
        loading={giving.sending}
        disabled={lost}
        onClick={() => void send()}
      >
        {text('ui.give-back.discard')}
      </Button>
    </>
  );
};

// The form that gives a task back. A refused one keeps its choices.
const GiveBack = ({ client, task, close }: { client: Api; task: string; close: () => void }): ReactNode => {
  const form = useId();
  const state = useGiving(client, task);
  const { choice, setChoice, asking, giving, submit } = state;
  const leave = (): void => {
    if (!giving.sending) close();
  };
  return (
    <SidePane
      title={text('ui.give-back.action')}
      onClose={leave}
      footKey={asking ? 'discard' : null}
      foot={giving.data === undefined && <Foot form={form} state={state} />}
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Stack gap="md">
          <Text size="sm">{text('ui.give-back.about', { task })}</Text>
          {giving.data === undefined && !asking && (
            <Choices choice={choice} change={setChoice} sending={giving.sending} />
          )}
          {asking && <Text size="sm">{text('ui.give-back.discard-ask')}</Text>}
          <SentAnswer key={giving.submittedAt} shown={giving.data} failed={giving.error} focus />
        </Stack>
      </form>
    </SidePane>
  );
};

interface Opened {
  taken: boolean;
  ref: string;
}

const Opener = ({ taken, task, open }: { taken: boolean; task: string; open: (opened: Opened) => void }): ReactNode => {
  const lost = useLost();
  return (
    <Button
      size="compact-sm"
      variant="default"
      disabled={lost}
      aria-label={text(taken ? 'ui.give-back.action-task' : 'ui.take.action-task', { task })}
      onClick={() => open({ taken, ref: task })}
    >
      {text(taken ? 'ui.give-back.action' : 'ui.take.action')}
    </Button>
  );
};

/**
 * Take over of a running task with `cedarloom take`, and Give back of one that is taken, wherever it was taken, with
 * `cedarloom handback`. The pane stays open with its answer as the task changes, and `home` then takes the focus as it
 * closes. Nothing where the app only reads.
 */
export const TakeTask = ({
  task,
  client,
  home,
}: {
  task: Task;
  client: Api;
  home: RefObject<HTMLElement | null>;
}): ReactNode => {
  const readOnly = useReadOnly();
  const held = useHeldJob(client, task);
  const [open, setOpen] = useState<Opened | null>(null);
  if (readOnly) return null;
  const ref = held?.ref ?? null;
  const close = (): void => {
    // The button that opened the pane is gone once the task changed.
    if (held?.taken !== open?.taken) home.current?.focus({ preventScroll: true });
    setOpen(null);
  };
  const Pane = open?.taken === true ? GiveBack : Take;
  return (
    <>
      {held !== null && ref !== null && <Opener taken={held.taken} task={ref} open={setOpen} />}
      {open !== null && <Pane client={client} task={open.ref} close={close} />}
    </>
  );
};

/** That the watcher waits and the task holds a place, while it is taken. */
export const TakenNotice = ({ task, client }: { task: Task; client: Api }): ReactNode =>
  useHeldJob(client, task)?.taken === true ? <Text fw={600}>{text('ui.take.waits')}</Text> : null;
