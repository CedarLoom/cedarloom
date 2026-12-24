import { endedInQueue, OwnerReason, OwnerVerdict } from '@cedarloom/core';
import { Button, Checkbox, Group, Popover, Stack, Text, TextInput } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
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

// The verdicts, each kept on its tap, then the reasons and the note to it, kept with Save.
const Form = ({ client, task, mine }: { client: Api; task: string; mine: Mine | undefined }): ReactNode => {
  const queries = useQueryClient();
  const [verdict, setVerdict] = useState(mine?.verdict);
  const [reasons, setReasons] = useState<readonly OwnerReason[]>(mine?.reasons ?? []);
  const [note, setNote] = useState(mine?.note ?? '');
  const keep = useRequest(async (next: OwnerVerdict) => {
    accepted(await client.POST('/api/score/mine', { body: { task, verdict: next, reasons: [...reasons], note } }));
    setVerdict(next);
    void queries.invalidateQueries({ queryKey: ['scores'] });
    return text('ui.owner-score.kept');
  });
  // One at a time, as the newest row counts: two at once could land in the other order.
  const send = (next: OwnerVerdict): void => void (keep.sending || keep.send(next));
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="xs" role="group" aria-label={text('ui.owner-score.of', { task })}>
        {OwnerVerdict.options.map((one) => (
          <Button
            key={one}
            size="xs"
            variant={one === verdict ? 'filled' : 'default'}
            aria-pressed={one === verdict}
            loading={keep.sending && keep.variables === one}
            onClick={() => send(one)}
          >
            {text('ui.owner-score.verdict', { verdict: one })}
          </Button>
        ))}
      </Group>
      {verdict !== undefined && (
        <>
          <Why reasons={reasons} note={note} setReasons={setReasons} setNote={setNote} />
          <Button size="xs" variant="default" loading={keep.sending} onClick={() => send(verdict)}>
            {text('ui.owner-score.save')}
          </Button>
        </>
      )}
      <div role="status">{keep.data !== undefined && <Text size="xs">{keep.data}</Text>}</div>
      <SentAnswer failed={keep.error} />
    </Stack>
  );
};

// A finished task as the owner scores it: its issue, else its pull request; null for another task.
const scoredRef = (task: Task): string | null => {
  const target = task.issue ?? task.pr;
  return target === null || task.outcome === null || endedInQueue(task) ? null : `${task.repo}#${String(target)}`;
};

/** The owner's own score of a finished task behind one button, which names the verdict once given; nothing for another task. */
export const OwnerScoreMenu = ({ client, task }: { client: Api; task: Task }): ReactNode => {
  const scores = useRecentScores(client);
  const ref = scoredRef(task);
  if (ref === null) return null;
  const names = new Set([task.issue, task.pr].map((number) => `${task.repo}#${String(number)}`.toLowerCase()));
  const find = (mine: Mine[]): Mine | undefined => mine.find((one) => names.has(one.task.toLowerCase()));
  const verdict = find(dataOf(scores.answered)?.mine ?? [])?.verdict;
  const open = text('ui.owner-score.open');
  const given = verdict === undefined ? null : text('ui.owner-score.verdict', { verdict });
  return (
    <Popover position="bottom-end" withinPortal trapFocus returnFocus shadow="md">
      <Popover.Target>
        <Button variant="default" size="xs" {...(given !== null && { 'aria-label': `${open}: ${given}` })}>
          {given ?? open}
        </Button>
      </Popover.Target>
      <Popover.Dropdown>
        <Shown {...scores}>{({ mine }) => <Form client={client} task={ref} mine={find(mine)} />}</Shown>
      </Popover.Dropdown>
    </Popover>
  );
};

/** On a judge's failed row: a button that keeps the owner's verdict that the judge was wrong, or that they said so. */
export const JudgeWrong = ({ client, run }: { client: Api; run: RubricScores['failed'][number] }): ReactNode => {
  const queries = useQueryClient();
  const { job, scorer } = run;
  const wrong = useRequest(async (body: { job: string; scorer: string }) => {
    accepted(await client.POST('/api/score/wrong', { body }));
    await queries.invalidateQueries({ queryKey: ['scores'] });
  });
  if (run.wrong) return text('ui.owner-score.was-wrong');
  if (!run.judged || job === null) return null;
  return (
    <Stack gap="xs" align="flex-start">
      <Button size="xs" variant="default" loading={wrong.sending} onClick={() => void wrong.send({ job, scorer })}>
        {text('ui.owner-score.wrong')}
      </Button>
      <SentAnswer failed={wrong.error} />
    </Stack>
  );
};
