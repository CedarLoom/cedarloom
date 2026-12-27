import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { Listing, ListingSkeleton } from './listing.tsx';
import { Shown, useRowsFirst } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { ChecksBadge, MergeBadges, NeedsYou } from './pull-badges.tsx';
import { PullLink } from './pull-link.tsx';
import { Scoped } from './repo-scope.tsx';
import { RowAction } from './row-action.tsx';
import { ShowMore } from './show-more.tsx';
import { pullFix } from './row-actions.ts';
import { itemOf, jobStatusText, workText } from './starts.tsx';
import { When } from './when.tsx';

type Pull = components['schemas']['PullList']['pullRequests'][number];

// How many pull requests show before Show all.
const FIRST = 10;

const Workers = ({ workers }: Pick<Pull, 'workers'>): ReactNode =>
  workers.map(({ job, kind, status, model }) => (
    <Stack key={job} gap={2} align="flex-start">
      <StatusBadge kind="job" status={status}>
        {jobStatusText(status)}
      </StatusBadge>
      <Text size="xs" c="dimmed">
        {[workText(kind), ...(model === null ? [] : [model])].join(', ')}
      </Text>
    </Stack>
  ));

const COLUMNS = ['what', 'note', 'checks', 'merge', 'workers', 'opened', 'action'] as const;

const rowOf = (pull: Pull, client: Api): readonly [string, ...ReactNode[]] => [
  itemOf(pull),
  <Stack key="what" gap={2} align="flex-start">
    <PullLink {...pull} opens>
      {pull.title}
    </PullLink>
    <Text size="xs" c="dimmed">
      {itemOf(pull)}
    </Text>
  </Stack>,
  pull.needsOwner === null ? pull.watcher : <NeedsYou key="note" reason={pull.needsOwner} />,
  <Stack key="checks" gap={2} align="flex-start">
    <ChecksBadge checks={pull.checks} />
    {pull.botChecks.length > 0 && (
      <Text size="xs" c="dimmed">
        {text('ui.checks.bots', { checks: pull.botChecks.join(', ') })}
      </Text>
    )}
  </Stack>,
  <Stack key="merge" gap={4} align="flex-start">
    <MergeBadges {...pull} />
  </Stack>,
  pull.workers.length === 0 ? null : <Workers key="workers" workers={pull.workers} />,
  pull.createdAt === null ? null : <When key="opened" time={pull.createdAt} />,
  <RowAction key="action" client={client} fix={pullFix(pull)} />,
];

// The owner's open pull requests, those of the watcher's last poll until GitHub is read.
const usePulls = (client: Api) =>
  useRowsFirst(['pulls'], {
    request: () => client.GET('/api/pulls'),
    rows: () => client.GET('/api/pulls/rows'),
    some: ({ pullRequests }) => pullRequests.length > 0,
  });

/** The owner's open pull requests in the watched repositories as `cedarloom pr` lists them, those that need the owner first. */
export const Pulls = ({ client }: { client: Api }): ReactNode => (
  <Shown {...usePulls(client)} reads="pulls" pending={<ListingSkeleton columns={COLUMNS} lines={3} reads="pulls" />}>
    {({ pullRequests, findings }) => (
      <WithFindings findings={findings}>
        <Scoped refs={pullRequests.map(({ repo }) => repo)}>
          {(keep) => (
            <ShowMore items={pullRequests.filter(({ repo }) => keep(repo))} count={FIRST}>
              {(first) => (
                <Listing
                  columns={COLUMNS}
                  empty={text('ui.pulls.empty')}
                  rows={first.map((pull) => rowOf(pull, client))}
                />
              )}
            </ShowMore>
          )}
        </Scoped>
      </WithFindings>
    )}
  </Shown>
);
