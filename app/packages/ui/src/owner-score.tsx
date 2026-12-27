import { endedInQueue, OwnerReason, OwnerVerdict } from '@cedarloom/core';
import { Button, Checkbox, Group, Popover, Stack, Text, TextInput } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import type { Task } from './task-measures.ts';

type RubricScores = components['schemas']['RubricScores'];
type Mine = RubricScores['mine'][number];

/** The rubric scores of the last 90 days, with the owner's own scores of all time. */
export const useRecentScores = (client: Api) =>
  useAnswer(['scores', { since: '90d' }], () => client.GET('/api/scores', { params: { query: { since: '90d' } } }));

// The reasons to tap and the note.
const Why = ({
  reasons,
  note,
  setReasons,
  setNote,
}: {
  reasons: readonly OwnerReason[];
  note: string;
  setReasons: (reasons: OwnerReason[]) => void;
  setNote: (note: string) => void;
}): ReactNode => (
  <>
    {OwnerReason.options.map((reason) => (
      <Checkbox
        key={reason}
        size="xs"
        label={text('ui.owner-score.reason', { reason: reason.replaceAll('-', '_') })}
        checked={reasons.includes(reason)}
        onChange={({ currentTarget: { checked } }) =>
          setReasons(checked ? [...reasons, reason] : reasons.filter((other) => other !== reason))
        }
      />
    ))}
    <TextInput
      size="xs"
      w="100%"
      label={text('ui.owner-score.note')}
      maxLength={500}
      value={note}
      onChange={(event) => setNote(event.currentTarget.value)}
    />
  </>
);

// The verdicts, each kept on its tap.
const Verdicts = ({
  task,
  verdict,
  sending,
  send,
}: {
  task: string;
  verdict: OwnerVerdict | undefined;
  sending: OwnerVerdict | undefined;
  send: (verdict: OwnerVerdict) => void;
}): ReactNode => (
  <Group gap="xs" role="group" aria-label={text('ui.owner-score.of', { task })}>
    {OwnerVerdict.options.map((one) => (
      <Button
        key={one}
        size="xs"
        variant={one === verdict ? 'filled' : 'default'}
        aria-pressed={one === verdict}
        loading={one === sending}
        onClick={() => send(one)}
      >
        {text('ui.owner-score.verdict', { verdict: one })}
      </Button>
    ))}
  </Group>
);

/** Reads again what a new score or verdict changes: the scores, the tasks left for the judge and the failures left to group. */
export const readAgain = (queries: QueryClient): Promise<unknown> =>
  Promise.all(['scores', 'score-unscored', 'causes-plan'].map((key) => queries.invalidateQueries({ queryKey: [key] })));

type FormProps = { client: Api; task: string; mine: Mine | undefined; kept: (mine: Mine | null) => void };

// The verdicts, then the reasons and the note to the one given, kept with Save.
const Form = ({ client, task, mine, kept }: FormProps): ReactNode => {
  const queries = useQueryClient();
  const [verdict, setVerdict] = useState(mine?.verdict);
  const [reasons, setReasons] = useState<readonly OwnerReason[]>(mine?.reasons ?? []);
  const [note, setNote] = useState(mine?.note ?? '');
  // Whether a reason or the note changed since the last send, so Saved no longer holds.
  const [changed, setChanged] = useState(false);
  const keep = useRequest(async (next: OwnerVerdict) => {
    const body = { task, verdict: next, reasons: [...reasons], note };
    accepted(await client.POST('/api/score/mine', { body }));
    setVerdict(next);
    kept(body);
    // The read that follows holds this score, or a newer one of the command line.
    void readAgain(queries).then(() => kept(null));
    return text('ui.owner-score.kept');
  });
  // One at a time, as the newest row counts: two at once could land in the other order.
  const send = (next: OwnerVerdict): void => {
    if (keep.sending) return;
    setChanged(false);
    void keep.send(next);
  };
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      setChanged(true);
      set(value);
    };
  return (
    <Stack gap="xs" align="flex-start">
      <Verdicts task={task} verdict={verdict} sending={keep.sending ? keep.variables : undefined} send={send} />
      {verdict !== undefined && (
        <>
          <Why reasons={reasons} note={note} setReasons={change(setReasons)} setNote={change(setNote)} />
          <Button size="xs" variant="default" loading={keep.sending} onClick={() => send(verdict)}>
            {text('ui.owner-score.save')}
          </Button>
        </>
      )}
      <div role="status">{keep.data !== undefined && !changed && <Text size="xs">{keep.data}</Text>}</div>
      <SentAnswer failed={keep.error} />
    </Stack>
  );
};

/** A finished task as the owner scores it: its issue, else its pull request; null for another task. */
export const scoredRef = (
  task: Pick<Task, 'repo' | 'issue' | 'pr' | 'outcome'> & (Pick<Task, 'phases' | 'jobs'> | { inQueue: boolean }),
): string | null => {
  const target = task.issue ?? task.pr;
  const inQueue = 'inQueue' in task ? task.inQueue : endedInQueue(task);
  return target === null || task.outcome === null || inQueue ? null : `${task.repo}#${String(target)}`;
};

/** The owner's own score of the finished task `task` (scoredRef) behind one button, which names the verdict once given. */
export const OwnerScoreMenu = ({
  client,
  task,
  scores,
  size,
}: {
  client: Api;
  task: string;
  scores: ReturnType<typeof useRecentScores>;
  size: 'xs' | 'compact-sm';
}): ReactNode => {
  // The score just kept: a form opened again before the next read arrives must not start from the one before.
  const [last, setLast] = useState<Mine | null>(null);
  const find = (mine: Mine[]): Mine | undefined =>
    last ?? mine.find((one) => one.task.toLowerCase() === task.toLowerCase());
  const verdict = find(dataOf(scores.answered)?.mine ?? [])?.verdict;
  const open = text('ui.owner-score.open');
  const given = verdict === undefined ? null : text('ui.owner-score.verdict', { verdict });
  return (
    <Popover position="bottom-end" withinPortal trapFocus returnFocus shadow="md">
      <Popover.Target>
        <Button variant="default" size={size} {...(given !== null && { 'aria-label': `${open}: ${given}` })}>
          {given ?? open}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Shown {...scores}>{({ mine }) => <Form client={client} task={task} mine={find(mine)} kept={setLast} />}</Shown>
      </Popover.Dropdown>
    </Popover>
  );
};

const WrongButton = ({ client, job, scorer }: { client: Api; job: string; scorer: string }): ReactNode => {
  const queries = useQueryClient();
  const wrong = useRequest(async () => {
    accepted(await client.POST('/api/score/wrong', { body: { job, scorer } }));
    await readAgain(queries);
  });
  return (
    <Stack gap="xs" align="flex-start">
      <Button miw="6rem" size="xs" variant="default" loading={wrong.sending} onClick={() => void wrong.send()}>
        {text('ui.owner-score.wrong')}
      </Button>
      <SentAnswer failed={wrong.error} />
    </Stack>
  );
};

/** A failed row's action: a button that keeps the owner's verdict that the judge was wrong, or that they said so; null where no judge graded it. */
export const judgeWrong = (client: Api, { job, scorer, judged, wrong }: RubricScores['failed'][number]): ReactNode => {
  if (wrong) return text('ui.owner-score.was-wrong');
  return judged && job !== null ? <WrongButton client={client} job={job} scorer={scorer} /> : null;
};
