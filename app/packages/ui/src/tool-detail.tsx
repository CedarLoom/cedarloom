import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Empty, Listing } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import { type ToolCallDetail as ToolInfo, toolCallDetail } from './row-details.ts';
import { Section } from './section.tsx';
import { numberText, percentText } from './task-format.ts';
import { Tiles } from './tiles.tsx';

const tileName = (tile: string): string => text('ui.details.tool.tile', { tile });

const ToolBody = ({ detail }: { detail: ToolInfo }): ReactNode => (
  <Stack gap="xl" w="100%">
    <Tiles
      tiles={[
        { name: tileName('calls'), value: numberText(detail.count) },
        { name: tileName('errors'), value: numberText(detail.errors) },
        { name: tileName('rate'), value: percentText(detail.errorRate) },
        ...(detail.sessions === null ? [] : [{ name: tileName('sessions'), value: numberText(detail.sessions) }]),
        { name: tileName('repeats'), value: numberText(detail.repeats) },
      ]}
    />
    <Section title={text('ui.details.tool.section', { section: 'repos' })}>
      <Listing
        columns={['repo', 'calls', 'errors', 'error_rate', 'sessions']}
        numbers={['calls', 'errors', 'error_rate', 'sessions']}
        empty={text('ui.empty')}
        rows={detail.repos.map(({ repo, url, count, errors, errorRate, sessions }) => [
          repo ?? 'none',
          repo === null || url === null ? text('ui.usage.no-repo') : <Anchor href={url}>{repo}</Anchor>,
          numberText(count),
          numberText(errors),
          percentText(errorRate),
          sessions === null ? text('ui.tasks.none') : numberText(sessions),
        ])}
      />
    </Section>
    {detail.days.length > 0 && (
      <Section title={text('ui.details.tool.section', { section: 'days' })}>
        <Listing
          columns={['day', 'calls', 'errors']}
          numbers={['calls', 'errors']}
          rows={detail.days.map(({ day, count, errors }) => [day, day, numberText(count), numberText(errors)])}
        />
      </Section>
    )}
  </Stack>
);

/** Details page for a tool, skill or subagent row from `cedarloom report --json`. */
export const ToolDetailView = ({ client }: { client: Api }): ReactNode => {
  const { kind = '', name = '', agent = '', since = '7d' } = useSearch({ from: '/cost/usage/call' });
  const { history } = useRouter();
  const navigate = useNavigate();
  const back = (): void => {
    if (history.canGoBack()) history.back();
    else void navigate({ to: '/cost', search: { tab: 'usage' } });
  };
  return (
    <Load queryKey={['report', { since }]} request={() => client.GET('/api/report', { params: { query: { since } } })}>
      {(usage) => {
        const detail = toolCallDetail(usage.calls, { kind, name, agent });
        return (
          <Stack align="flex-start">
            <Button variant="subtle" onClick={back} ref={focused}>
              {text('ui.details.tool.back')}
            </Button>
            <Group gap="md" align="center">
              <Title order={2}>{name || text('ui.tasks.none')}</Title>
              {detail.githubUrl !== null && <Anchor href={detail.githubUrl}>{text('ui.details.github')}</Anchor>}
            </Group>
            <Group gap="sm">
              {kind !== '' && (
                <Text size="sm" c="dimmed">
                  {kind}
                </Text>
              )}
              {agent !== '' && (
                <Text size="sm" fw={500}>
                  {agent}
                </Text>
              )}
            </Group>
            {detail.count === 0 ? <Empty>{text('ui.details.tool.none')}</Empty> : <ToolBody detail={detail} />}
          </Stack>
        );
      }}
    </Load>
  );
};
