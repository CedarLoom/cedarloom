import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Empty, Listing } from './listing.tsx';
import { dataOf, focused, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { type HeldDetail, type HeldReadyIssue, heldDetail } from './row-details.ts';
import { Section } from './section.tsx';
import { START_COLUMNS, startCells } from './starts.tsx';
import { When } from './when.tsx';

const ReadyIssueSection = ({ ready }: { ready: HeldReadyIssue }): ReactNode => (
  <Section title={text('ui.details.held.section', { section: 'ready' })}>
    <Stack gap="xs">
      <Text fw={500}>{ready.title}</Text>
      <Group gap="sm">
        {ready.priority !== null && <Text size="sm">{text('ui.priority', { priority: ready.priority })}</Text>}
        {ready.size !== null && <Text size="sm">{text('ui.board.size', { size: ready.size })}</Text>}
        {ready.blocks !== null && ready.blocks > 0 && (
          <Text size="sm">{text('ui.board.unblocks', { count: ready.blocks })}</Text>
        )}
      </Group>
      {ready.blockers.length > 0 && (
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {text('ui.details.held.blockers')}
          </Text>
          {ready.blockers.map(({ ref, url }) =>
            url === null ? (
              <Text key={ref} size="sm">
                {ref}
              </Text>
            ) : (
              <Anchor key={ref} href={url} size="sm">
                {ref}
              </Anchor>
            ),
          )}
        </Group>
      )}
    </Stack>
  </Section>
);

const HeldLogs = ({ logs }: { logs: HeldDetail['logs'] }): ReactNode =>
  logs.length === 0 ? null : (
    <Section title={text('ui.details.held.section', { section: 'logs' })}>
      <Listing
        columns={['time', 'level', 'line']}
        rows={logs.map((line, index) => [
          String(index),
          <When time={line.time} />,
          <StatusBadge kind="level" status={line.level}>
            {text('ui.logs.level', { level: line.level })}
          </StatusBadge>,
          line.text,
        ])}
      />
    </Section>
  );

const HeldBody = ({ detail }: { detail: HeldDetail }): ReactNode => (
  <Stack gap="xl" w="100%">
    {(detail.reason !== null || detail.time !== null) && (
      <Group gap="md" align="center">
        {detail.reason !== null && (
          <StatusBadge kind="start" status="held">
            {detail.reason}
          </StatusBadge>
        )}
        {detail.time !== null && <When time={detail.time} />}
      </Group>
    )}
    {detail.ready !== null && <ReadyIssueSection ready={detail.ready} />}
    <Section title={text('ui.details.held.section', { section: 'held' })}>
      {detail.held.length === 0 ? (
        <Empty>{text('ui.details.held.none')}</Empty>
      ) : (
        <Listing
          columns={['what', 'reason', 'time']}
          rows={detail.held.map(({ at, reason, time, url }) => [
            `${at} ${time}`,
            url === null ? at : <Anchor href={url}>{at}</Anchor>,
            <StatusBadge kind="start" status="held">
              {reason}
            </StatusBadge>,
            <When time={time} />,
          ])}
        />
      )}
    </Section>
    {detail.starts.length > 0 && (
      <Section title={text('ui.details.held.section', { section: 'starts' })}>
        <Listing
          columns={START_COLUMNS}
          numbers={['position']}
          rows={detail.starts.map(({ start }, index) => [String(index), ...startCells(start, index)])}
        />
      </Section>
    )}
    <HeldLogs logs={detail.logs} />
  </Stack>
);

/** Details page for a held start or held-start reason class, reading overview, queue and logs. */
export const HeldDetailView = ({ client }: { client: Api }): ReactNode => {
  const search = useSearch({ from: '/health/held' });
  const { history } = useRouter();
  const navigate = useNavigate();
  const queue = useAnswer(['queue'], () => client.GET('/api/queue'));
  const logs = useAnswer(['logs', { since: '7d', level: 'info' }], () =>
    client.GET('/api/logs', { params: { query: { since: '7d', level: 'info' } } }),
  );
  const back = (): void => {
    if (history.canGoBack()) history.back();
    else void navigate({ to: '/health' });
  };
  const heading =
    search.at ??
    (search.reason === undefined
      ? text('ui.details.held.reason')
      : text('ui.health.reason', {
          key: search.reason.replaceAll(' ', '_').replaceAll('-', '_'),
          reason: search.reason,
        }));
  return (
    <Load queryKey={['overview']} request={() => client.GET('/api/overview')} reads="pulls">
      {(overview) => {
        const detail = heldDetail(
          { overview, queue: dataOf(queue.answered), logs: dataOf(logs.answered)?.lines ?? [] },
          search,
        );
        return (
          <Stack align="flex-start">
            <Button variant="subtle" onClick={back} ref={focused}>
              {text('ui.details.held.back')}
            </Button>
            <Group gap="md" align="center">
              <Title order={2}>{heading}</Title>
              {detail.githubUrl !== null && <Anchor href={detail.githubUrl}>{text('ui.details.github')}</Anchor>}
            </Group>
            <HeldBody detail={detail} />
          </Stack>
        );
      }}
    </Load>
  );
};
