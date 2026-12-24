import { Anchor, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { RowAction } from './row-action.tsx';
import { pullFix } from './row-actions.ts';
import { Section } from './section.tsx';
import { ItemLink, itemOf, jobStatusText, workText } from './starts.tsx';
import { When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// A running job's repository and each issue or pull request number linked to GitHub.
const JobTarget = ({
  repo,
  numbers,
  schedule,
}: {
  repo: string;
  numbers: readonly number[];
  schedule?: string | undefined;
}): ReactNode => (
  <>
    <ItemLink item={repo} />
    {numbers.map((number) => (
      <span key={number}>
        {' '}
        <ItemLink item={`${repo}#${String(number)}`}>{`#${String(number)}`}</ItemLink>
      </span>
    ))}
    {schedule === undefined ? '' : ` ${schedule}`}
  </>
);

/** The running jobs of an overview. */
export const InProgress = ({ jobs }: { jobs: Watched['inProgress'] }): ReactNode => (
  <Section id="overview-progress" title={text('ui.overview.section', { section: 'progress' })}>
    <Listing
      cards
      columns={['kind', 'what', 'title', 'status', 'started']}
      empty={text('ui.empty')}
      rows={jobs.map((job) => [
        job.job,
        workText(job.kind),
        <JobTarget repo={job.repo} numbers={job.numbers} schedule={job.schedule} />,
        job.titles.join('; '),
        <StatusBadge kind="job" status={job.status}>
          {jobStatusText(job.status)}
        </StatusBadge>,
        <When time={job.started} />,
      ])}
    />
  </Section>
);

/** A pull request's row key, its link and its title. */
export const pullCells = (pull: {
  repo: string;
  number: number;
  url: string;
  title: string;
}): [string, ReactNode, string] => [itemOf(pull), <Anchor href={pull.url}>{itemOf(pull)}</Anchor>, pull.title];

/** The open pull requests of an overview. */
export const PullRequests = ({ pulls, client }: { pulls: Watched['pullRequests']; client: Api }): ReactNode => (
  <Section id="overview-pulls" title={text('ui.overview.section', { section: 'pulls' })}>
    <Listing
      cards
      columns={['what', 'title', 'checks', 'merge', 'note', 'action']}
      empty={text('ui.empty')}
      rows={pulls.map((pull) => [
        ...pullCells(pull),
        <Stack gap={2}>
          <StatusBadge kind="checks" status={pull.checks}>
            {text('ui.checks', { checks: pull.checks })}
          </StatusBadge>
          {pull.botChecks.length > 0 && (
            <Text size="xs" c="dimmed">
              {text('ui.checks.bots', { checks: pull.botChecks.join(', ') })}
            </Text>
          )}
        </Stack>,
        <StatusBadge kind="merge" status={pull.mergeState}>
          {text('ui.merge-state', { state: pull.mergeState })}
        </StatusBadge>,
        pull.needsOwner ?? pull.watcher ?? '',
        <RowAction client={client} fix={pullFix(pull)} />,
      ])}
    />
  </Section>
);
