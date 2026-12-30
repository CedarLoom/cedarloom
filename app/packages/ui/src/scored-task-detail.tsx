import { Group, Stack, Text } from '@mantine/core';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { DetailHead } from './detail-head.tsx';
import { StatusBadge } from './badge.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type Links, useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';
import { RubricFailureTable, useRecentRubricFailures } from './score-breakdown.tsx';
import { matchingRubricFailures, taskPageLinks } from './score-parts.ts';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { statusText, TaskDetail } from './task.tsx';
import { openedRead } from './task-reads.ts';
import { dayText, numberText } from './task-format.ts';
import type { ScoredTaskSearch } from './view-search.ts';

type RubricFailure = components['schemas']['RubricScores']['failed'][number];

const ReportLinks = ({ search }: { search: ScoredTaskSearch }): ReactNode => {
  const { repo, issue, pr } = search;
  const all = useLinks();
  if (repo === undefined) return null;
  const links = taskPageLinks(all, { repo, issue: issue ?? null, pr: pr ?? null });
  return (
    <Group>
      {issue !== undefined && (
        <PageLink href={links.issue}>
          {text('ui.tasks.link', { kind: 'issue', item: itemOf({ repo, number: issue }) })}
        </PageLink>
      )}
      {pr !== undefined && (
        <PageLink href={links.pr}>{text('ui.tasks.link', { kind: 'pr', item: itemOf({ repo, number: pr }) })}</PageLink>
      )}
    </Group>
  );
};

const fallbackHeader = (search: ScoredTaskSearch, all: Links): { title: string; primaryGithub: string | null } => {
  const { repo, issue, pr } = search;
  const links = taskPageLinks(all, { repo: repo ?? null, issue: issue ?? null, pr: pr ?? null });
  return {
    title: repo === undefined ? text('ui.usage.no-repo') : itemOf({ repo, number: issue ?? pr ?? null }),
    primaryGithub: links.pr ?? links.issue ?? links.repo,
  };
};

const ReportSummary = ({ search }: { search: ScoredTaskSearch }): ReactNode => (
  <Section title={text('ui.details.score.section', { section: 'summary' })}>
    <Listing
      columns={['day', 'outcome', 'score']}
      numbers={['score']}
      rows={[
        [
          'summary',
          search.day === undefined ? text('ui.tasks.none') : dayText(search.day),
          search.outcome === undefined ? text('ui.tasks.none') : statusText(search.outcome),
          numberText(search.score ?? null),
        ],
      ]}
    />
  </Section>
);

const ReportFallback = ({
  client,
  search,
  rubricFailed,
  back,
}: {
  client: Api;
  search: ScoredTaskSearch;
  rubricFailed: readonly RubricFailure[];
  back: () => void;
}): ReactNode => {
  const { title, primaryGithub } = fallbackHeader(search, useLinks());
  return (
    <Stack align="flex-start">
      <DetailHead back={back} label={text('ui.details.back')} title={title} github={primaryGithub} />
      {search.outcome !== undefined && (
        <StatusBadge kind="outcome" status={search.outcome}>
          {statusText(search.outcome)}
        </StatusBadge>
      )}
      <Text size="sm" c="dimmed">
        {text('ui.details.score.no-task')}
      </Text>
      <ReportLinks search={search} />
      <ReportSummary search={search} />
      <RubricFailureTable client={client} rubricFailed={rubricFailed} />
    </Stack>
  );
};

/**
 * Details page for a scored task opened from Usage report or another view: matches the full task record in
 * `cedarloom tasks --json` and opens on its score breakdown, falling back to what the report recorded.
 */
export const ScoredTaskDetail = ({ client }: { client: Api }): ReactNode => {
  const [now] = useState(Date.now);
  const search = useSearch({ from: '/tasks/scored' });
  const { history } = useRouter();
  const navigate = useNavigate();
  const failed = useRecentRubricFailures(client);
  const back = (): void => {
    if (history.canGoBack()) history.back();
    else void navigate({ to: '/cost', search: { tab: 'usage' } });
  };
  const ref = { repo: search.repo ?? null, issue: search.issue ?? null, pr: search.pr ?? null };
  const fallback = (
    <ReportFallback client={client} search={search} rubricFailed={matchingRubricFailures(ref, failed)} back={back} />
  );
  if (search.repo === undefined) return fallback;
  const read = openedRead(client, { ...ref, repo: search.repo });
  return (
    <Load {...read}>
      {({ task, typical }) =>
        task === null ? (
          fallback
        ) : (
          <TaskDetail
            task={task}
            typical={typical}
            read={read}
            now={now}
            back={back}
            client={client}
            defaultTab="scores"
            rubricFailed={matchingRubricFailures(task, failed)}
          />
        )
      }
    </Load>
  );
};
