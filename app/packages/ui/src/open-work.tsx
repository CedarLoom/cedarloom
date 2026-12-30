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
import { ShowMore } from './show-more.tsx';
import { ItemLink, itemOf, jobKind, jobStatusText, ShortRef, workText } from './starts.tsx';
import { When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// How many rows of a list show before Show all.
const FIRST = 10;

// Each issue or pull request number of a running job linked to its page, else its repository.
const JobTarget = ({ job }: { job: Watched['inProgress'][number] }): ReactNode =>
  job.numbers.length === 0 ? (
    <ItemLink item={job.repo} />
  ) : (
    job.numbers.map((number, index) => (
      <span key={number}>
        {index > 0 && ' '}
        <ItemLink item={itemOf({ repo: job.repo, number })} kind={jobKind(job, index)}>
          <ShortRef item={itemOf({ repo: job.repo, number })} />
        </ItemLink>
      </span>
    ))
  );

/** The running jobs of an overview. */
export const InProgress = ({ jobs }: { jobs: Watched['inProgress'] }): ReactNode => (
  <Section id="overview-progress" title={text('ui.overview.section', { section: 'progress' })}>
    <ShowMore items={jobs} count={FIRST}>
      {(first) => (
        <Listing
          columns={['kind', 'what', 'title', 'status', 'started']}
          empty={text('ui.project.empty', { list: 'running' })}
          rows={first.map((job) => [
            job.job,
            workText(job.kind),
            <JobTarget job={job} />,
            job.titles.join('; '),
            <StatusBadge kind="job" status={job.status}>
              {jobStatusText(job.status)}
            </StatusBadge>,
            <When time={job.started} />,
          ])}
        />
      )}
    </ShowMore>
  </Section>
);

/** A pull request's row key, its link and its title. */
export const pullCells = (pull: {
  repo: string;
  number: number;
  url: string;
  title: string;
}): [string, ReactNode, string] => [
  itemOf(pull),
  <Anchor href={pull.url}>
    <ShortRef item={itemOf(pull)} />
  </Anchor>,
  pull.title,
];

/** The open pull requests of an overview. */
export const PullRequests = ({ pulls, client }: { pulls: Watched['pullRequests']; client: Api }): ReactNode => (
  <Section id="overview-pulls" title={text('ui.overview.section', { section: 'pulls' })}>
    <ShowMore items={pulls} count={FIRST}>
      {(first) => (
        <Listing
          columns={['what', 'title', 'checks', 'merge', 'note', 'action']}
          empty={text('ui.project.empty', { list: 'pulls' })}
          rows={first.map((pull) => [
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
      )}
    </ShowMore>
  </Section>
);
