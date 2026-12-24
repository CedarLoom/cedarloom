import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Listing } from './listing.tsx';
import { focused, Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { RubricFailureTable, useRecentRubricFailures } from './score-breakdown.tsx';
import { findTaskForRef, matchingRubricFailures, taskGithubLinks } from './score-parts.ts';
import { Section } from './section.tsx';
import { itemOf } from './starts.tsx';
import { statusText, TaskDetail } from './task.tsx';
import { numberText } from './task-format.ts';
import type { ScoredTaskSearch } from './view-search.ts';

type RubricFailure = components['schemas']['RubricScores']['failed'][number];

const ReportLinks = ({ search }: { search: ScoredTaskSearch }): ReactNode => {
  const { repo, issue, pr } = search;
  if (repo === undefined) return null;
  const links = taskGithubLinks({ repo, issue: issue ?? null, pr: pr ?? null });
  return (
    <Group>
      {links.issue !== null && issue !== undefined && (
        <Anchor href={links.issue}>
          {text('ui.tasks.link', { kind: 'issue', item: itemOf({ repo, number: issue }) })}
        </Anchor>
      )}
      {links.pr !== null && pr !== undefined && (
        <Anchor href={links.pr}>{text('ui.tasks.link', { kind: 'pr', item: itemOf({ repo, number: pr }) })}</Anchor>
      )}
    </Group>
  );
};

const fallbackHeader = (search: ScoredTaskSearch): { title: string; primaryGithub: string | null } => {
  const { repo, issue, pr } = search;
  const links = taskGithubLinks({ repo: repo ?? null, issue: issue ?? null, pr: pr ?? null });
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
          search.day ?? text('ui.tasks.none'),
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
  const { title, primaryGithub } = fallbackHeader(search);
  return (
    <Stack align="flex-start">
      <Button variant="subtle" onClick={back} ref={focused}>
        {text('ui.details.back')}
      </Button>
      <Group gap="md" align="center">
        <Title order={2}>{title}</Title>
        {primaryGithub !== null && <Anchor href={primaryGithub}>{text('ui.details.github')}</Anchor>}
      </Group>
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
  return (
    <Load queryKey={['tasks']} request={() => client.GET('/api/tasks')}>
      {({ tasks }) => {
        const matched =
          search.repo === undefined
            ? null
            : findTaskForRef(tasks, { repo: search.repo, issue: search.issue ?? null, pr: search.pr ?? null });
        if (matched !== null) {
          return (
            <TaskDetail
              task={matched}
              tasks={tasks}
              now={now}
              back={back}
              client={client}
              defaultTab="scores"
              rubricFailed={matchingRubricFailures(matched, failed)}
            />
          );
        }
        return (
          <ReportFallback
            client={client}
            search={search}
            rubricFailed={matchingRubricFailures(ref, failed)}
            back={back}
          />
        );
      }}
    </Load>
  );
};
