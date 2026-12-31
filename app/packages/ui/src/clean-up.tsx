import { Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { SidePane } from './frame.tsx';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Question } from './question.tsx';
import { accepted, useRequest } from './request.ts';
import { numberText } from './task-format.ts';

type Row = components['schemas']['CleanPlan']['rows'][number];

// How often the list is read while the watcher cleans up.
const CLEANING_MS = 5000;

const sizeText = (bytes: number | null): string =>
  bytes === null ? '?' : text('ui.resources.gib', { amount: numberText(bytes / 2 ** 30) });

const Rows = ({ title, rows }: { title: string; rows: readonly Row[] }): ReactNode => (
  <Stack gap="xs">
    <Title order={3} size="sm">
      {title}
    </Title>
    {rows.length === 0 ? (
      <Text size="sm" c="dimmed">
        {text('ui.clean.none')}
      </Text>
    ) : (
      <Stack component="ul" gap="xs" m={0} p={0} style={{ listStyle: 'none' }} aria-label={title}>
        {rows.map(({ job, repo, pr, bytes, reason }) => (
          <li key={job}>
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
              {[
                repo === null ? job : `${repo}${pr === null ? '' : `#${String(pr)}`} (${job.slice(0, 8)})`,
                sizeText(bytes),
              ].join(', ')}
            </Text>
            <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {reason}
            </Text>
          </li>
        ))}
      </Stack>
    )}
  </Stack>
);

// What the cleanup did with the rows it was asked for, by the list read since. It only asks the watcher, so a row
// counts as cleared once the list no longer has it, or no longer prunes it; salvaged work moved and freed nothing.
const progress = (asked: readonly Row[], now: readonly Row[]) => {
  const after = new Map(now.map((row) => [row.job, row]));
  const cleared = asked.filter((row) =>
    row.verdict === 'prune dependencies' ? after.get(row.job)?.verdict !== row.verdict : !after.has(row.job),
  );
  const freed = cleared
    .filter(({ verdict }) => verdict !== 'salvage')
    .reduce((sum, row) => sum + Math.max(0, (row.bytes ?? 0) - (after.get(row.job)?.bytes ?? 0)), 0);
  const waiting = asked.some((row) => !cleared.includes(row) && after.get(row.job)?.verdict !== 'keep');
  return { cleared, freed, waiting };
};

const kept = (rows: readonly Row[]): Row[] => rows.filter(({ verdict }) => verdict === 'keep');

const Cleared = ({ asked, now }: { asked: readonly Row[]; now: readonly Row[] }): ReactNode => {
  const { cleared, freed, waiting } = progress(asked, now);
  return (
    <Stack gap="md">
      <Text size="sm" role="status">
        {text('ui.clean.freed', { done: String(!waiting), size: sizeText(freed) })}
      </Text>
      <Rows title={text('ui.clean.list', { list: 'cleared' })} rows={cleared} />
      <Rows title={text('ui.clean.list', { list: 'kept' })} rows={kept(now)} />
    </Stack>
  );
};

/** The list of what `cedarloom clean` would remove and keep, the question before it runs it, and then what it freed. */
export const CleanUp = ({ client, onClose }: { client: Api; onClose: () => void }): ReactNode => {
  const queries = useQueryClient();
  const [asked, setAsked] = useState<readonly Row[] | null>(null);
  const plan = useAnswer(['clean'], () => client.GET('/api/clean'), asked === null ? undefined : CLEANING_MS);
  const request = useRequest(async (rows: readonly Row[]) => {
    accepted(await client.POST('/api/fix', { body: { kind: 'clean' } }));
    setAsked(rows);
  });
  const title = text('ui.clean.title');
  // The next opening reads the list anew.
  const close = (): void => {
    onClose();
    queries.removeQueries({ queryKey: ['clean'] });
  };
  if (asked !== null)
    return (
      <SidePane title={title} onClose={close}>
        <Shown {...plan}>{({ rows }) => <Cleared asked={asked} now={rows} />}</Shown>
      </SidePane>
    );
  const read = plan.answered === null || plan.answered === 'unreachable' ? undefined : plan.answered.answer.data;
  const going = (read?.rows ?? []).filter(({ verdict }) => verdict !== 'keep');
  return (
    <Question
      label={title}
      prompt={text('ui.clean.ask')}
      sending={request.sending}
      disabled={read === undefined}
      danger
      confirmLabel={title}
      onConfirm={() => void request.send(going)}
      onCancel={close}
    >
      {request.error !== null && (
        <Text size="sm" c="var(--cl-danger-text)" role="alert">
          {request.error}
        </Text>
      )}
      <Shown {...plan}>
        {({ rows }) => (
          <Stack gap="md">
            <Rows title={text('ui.clean.list', { list: 'going' })} rows={going} />
            <Rows title={text('ui.clean.list', { list: 'kept' })} rows={kept(rows)} />
          </Stack>
        )}
      </Shown>
    </Question>
  );
};
