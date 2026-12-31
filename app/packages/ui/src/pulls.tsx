import { Anchor, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { FilterChips } from './filter-chips.tsx';
import { WithFindings } from './findings.tsx';
import { useSentAnswers } from './inbox-answers.ts';
import { Listing, ListingSkeleton } from './listing.tsx';
import { Shown, useRowsFirst } from './load.tsx';
import { leadToSteps } from './no-project.tsx';
import type { WatchedRepos } from './watched-repos.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { ChecksBadge } from './pull-badges.tsx';
import './pulls.css';
import { type PaneRow, PullPane } from './pull-pane.tsx';
import { Scoped } from './repo-scope.tsx';
import { ShowMore } from './show-more.tsx';
import { itemOf } from './starts.tsx';
import { When } from './when.tsx';

type Pull = components['schemas']['PullList']['pullRequests'][number];

// How many pull requests show before Show all.
const FIRST = 10;

const STATES = ['needs', 'failed', 'working', 'review'] as const;
type State = (typeof STATES)[number];
type Picked = State | 'all';

const stateOf = ({ needsOwner, checks, mergeState }: Pull): State => {
  if (needsOwner !== null) return 'needs';
  if (checks === 'failure' || mergeState === 'dirty') return 'failed';
  return checks === 'pending' ? 'working' : 'review';
};

const COLUMNS = ['state', 'what', 'reason', 'checks', 'opened'] as const;

const rowOf = (pull: Pull, open: (row: PaneRow) => void): readonly [string, ...ReactNode[]] => {
  const state = stateOf(pull);
  return [
    itemOf(pull),
    <StatusBadge key="state" kind="pulls" status={state}>
      {text('ui.pulls.state', { state })}
    </StatusBadge>,
    <Stack key="what" gap={2} align="flex-start" className="pull-text">
      <Anchor component="button" type="button" ta="left" data-opens onClick={() => open(pull)}>
        {pull.title}
      </Anchor>
      <Text size="xs" c="dimmed">
        {itemOf(pull)}
      </Text>
    </Stack>,
    <Text key="reason" size="sm" className="pull-text">
      {pull.needsOwner ?? pull.watcher}
    </Text>,
    <Stack key="checks" gap={2} align="flex-start">
      <ChecksBadge checks={pull.checks} />
      {pull.botChecks.length > 0 && (
        <Text size="xs" c="dimmed">
          {text('ui.checks.bots', { checks: pull.botChecks.join(', ') })}
        </Text>
      )}
    </Stack>,
    pull.createdAt === null ? null : <When key="opened" time={pull.createdAt} />,
  ];
};

// The states as filters, each with how many pull requests it holds, a dash until they are read.
const Filters = ({
  pulls,
  picked,
  pick,
}: {
  pulls: readonly Pull[] | null;
  picked: Picked;
  pick: (state: Picked) => void;
}): ReactNode => (
  <FilterChips
    name={text('ui.pulls.filter')}
    values={['all', ...STATES] as const}
    picked={picked}
    label={(state) => {
      const count = pulls?.filter((pull) => state === 'all' || stateOf(pull) === state).length;
      return `${text('ui.pulls.state', { state })} ${String(count ?? '–')}`;
    }}
    pick={pick}
  />
);

// The list under its filters, and the side column of the row that was opened.
const List = ({ client, pulls }: { client: Api; pulls: readonly Pull[] }): ReactNode => {
  const [picked, setPicked] = useState<Picked>('all');
  const [opened, setOpened] = useState<PaneRow | null>(null);
  const answers = useSentAnswers(client);
  const kept = pulls.filter((pull) => picked === 'all' || stateOf(pull) === picked);
  return (
    <Stack>
      <Filters pulls={pulls} picked={picked} pick={setPicked} />
      <ShowMore items={kept} count={FIRST}>
        {(first) => (
          <Listing
            columns={COLUMNS}
            empty={text(pulls.length === 0 ? 'ui.pulls.empty' : 'ui.pulls.none')}
            rows={first.map((pull) => rowOf(pull, setOpened))}
          />
        )}
      </ShowMore>
      {opened !== null && (
        <PullPane key={itemOf(opened)} client={client} row={opened} answers={answers} onClose={() => setOpened(null)} />
      )}
    </Stack>
  );
};

// The filters stand while the list loads, so the table starts where it stays.
const Loading = (): ReactNode => (
  <Stack>
    <Filters pulls={null} picked="all" pick={() => undefined} />
    <ListingSkeleton columns={COLUMNS} lines={2} reads="pulls" />
  </Stack>
);

// The owner's open pull requests, those of the watcher's last poll until GitHub is read.
const usePulls = (client: Api) =>
  useRowsFirst(['pulls'], {
    request: () => client.GET('/api/pulls'),
    rows: () => client.GET('/api/pulls/rows'),
    some: ({ pullRequests }) => pullRequests.length > 0,
  });

const PullList = ({ client }: { client: Api }): ReactNode => (
  <Shown {...usePulls(client)} reads="pulls" pending={<Loading />}>
    {({ pullRequests, findings }) => (
      <WithFindings findings={findings}>
        <Scoped refs={pullRequests.map(({ repo }) => repo)}>
          {(keep) => <List client={client} pulls={pullRequests.filter(({ repo }) => keep(repo))} />}
        </Scoped>
      </WithFindings>
    )}
  </Shown>
);

/** The owner's open pull requests in the watched repositories as `cedarloom pr` lists them, those that need the owner first. */
export const Pulls = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode =>
  leadToSteps(watched) ?? <PullList client={client} />;
