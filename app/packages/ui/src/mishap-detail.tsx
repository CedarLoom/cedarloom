import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate, useParams, useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { withNamesOf } from './kaizen-measures.ts';
import { Empty, Listing } from './listing.tsx';
import { dataOf, focused, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { type MishapDetail as MishapInfo, mishapDetail } from './row-details.ts';
import { Section } from './section.tsx';
import { Sparkline } from './spark-line.tsx';
import { numberText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { useNow } from './when.tsx';

const repoCell = (repo: string | null, url: string | null): ReactNode =>
  repo === null || url === null ? text('ui.usage.no-repo') : <Anchor href={url}>{repo}</Anchor>;

const MishapProposal = ({ improvement }: { improvement: MishapInfo['improvement'] }): ReactNode =>
  improvement === null ? null : (
    <Section title={text('ui.details.mishap.section', { section: 'proposal' })}>
      <Text>
        {text('ui.details.mishap.proposal', {
          surface: improvement.surface,
          runs: String(improvement.runs),
          score: numberText(improvement.score),
          reason: improvement.reason,
        })}
      </Text>
      {improvement.issue !== null && (
        <Anchor href={improvement.issue.url}>
          {text('ui.kaizen.issue', { number: improvement.issue.number, state: improvement.issue.state })}
        </Anchor>
      )}
    </Section>
  );

const MishapTables = ({ repos, sightings }: Pick<MishapInfo, 'repos' | 'sightings'>): ReactNode => (
  <>
    <Section title={text('ui.details.mishap.section', { section: 'repos' })}>
      <Listing
        columns={['repo', 'count']}
        numbers={['count']}
        empty={text('ui.empty')}
        rows={repos.map(({ repo, url, count }) => [repo ?? 'none', repoCell(repo, url), String(count)])}
      />
    </Section>
    <Section title={text('ui.details.mishap.section', { section: 'sightings' })}>
      <Listing
        columns={['date', 'repo']}
        empty={text('ui.empty')}
        rows={sightings.map(({ date, repo, url }, index) => [
          `${date} ${repo ?? 'none'} ${String(index)}`,
          date,
          repoCell(repo, url),
        ])}
      />
    </Section>
  </>
);

const MishapBody = ({ detail }: { detail: MishapInfo }): ReactNode => {
  const { row, repos, sightings, improvement } = detail;
  const statusText =
    row.date === null
      ? text('ui.kaizen.status', { status: row.status })
      : text('ui.kaizen.dated', { status: row.status, date: row.date });
  return (
    <Stack gap="xl" w="100%">
      <Group gap="sm">
        <Text size="sm" c="dimmed">
          {text('ui.kaizen.kind', { kind: row.kind.replaceAll(' ', '_') })}
        </Text>
        <Text size="sm" fw={500}>
          {statusText}
        </Text>
      </Group>
      <Tiles
        tiles={[
          { name: text('ui.kaizen.tile', { tile: 'week' }), value: String(row.week) },
          { name: text('ui.kaizen.tile', { tile: 'fortnight' }), value: String(row.fortnight) },
          { name: text('ui.column', { column: 'seen' }), value: String(row.total) },
          ...(row.before === null
            ? []
            : [
                { name: text('ui.column', { column: 'before' }), value: numberText(row.before) },
                { name: text('ui.column', { column: 'after' }), value: numberText(row.after) },
              ]),
        ]}
      />
      <Section title={text('ui.details.mishap.section', { section: 'trend' })}>
        <Sparkline days={row.days} color="var(--cl-chart-1)" />
      </Section>
      <MishapProposal improvement={improvement} />
      <MishapTables repos={repos} sightings={sightings} />
    </Stack>
  );
};

/** Details page for a mishap cause from `cedarloom mishaps --json` and matching `cedarloom improvements --json`. */
export const MishapDetailView = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { slug } = useParams({ from: '/kaizen/mishaps/$slug' });
  const { history } = useRouter();
  const navigate = useNavigate();
  const today = new Date(useNow()).toISOString().slice(0, 10);
  const names = dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [];
  const improvements = useAnswer(['improvements', { since: '90d' }], () =>
    client.GET('/api/improvements', { params: { query: { since: '90d' } } }),
  );
  const back = (): void => {
    if (history.canGoBack()) history.back();
    else void navigate({ to: '/kaizen', search: { tab: 'mishaps' } });
  };
  return (
    <Load queryKey={['mishaps']} request={() => client.GET('/api/mishaps')}>
      {(log) => {
        const detail = mishapDetail(
          withNamesOf(log.causes, names),
          slug,
          dataOf(improvements.answered)?.causes ?? [],
          today,
        );
        return (
          <Stack align="flex-start">
            <Button variant="subtle" onClick={back} ref={focused}>
              {text('ui.details.mishap.back')}
            </Button>
            {detail === null ? (
              <Empty>{text('ui.details.mishap.gone')}</Empty>
            ) : (
              <>
                <Group gap="md" align="center">
                  <Title order={2}>{detail.row.slug}</Title>
                  {detail.githubUrl !== null && <Anchor href={detail.githubUrl}>{text('ui.details.github')}</Anchor>}
                </Group>
                <MishapBody detail={detail} />
              </>
            )}
          </Stack>
        );
      }}
    </Load>
  );
};
