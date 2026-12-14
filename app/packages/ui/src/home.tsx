import { Anchor, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { type ReactNode, useEffect } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { Attention } from './attention.tsx';
import { Shown, useAnswer } from './load.tsx';
import { Scoped } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { ShowAll } from './show-all.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { itemOf, START_COLUMNS, startCells, workText } from './starts.tsx';
import { timeText } from './task-format.ts';
import { LastPoll, WatcherState } from './watcher-state.tsx';
import { When } from './when.tsx';

type Watched = components['schemas']['WatcherOverview'];

// cedarloom overview reads GitHub once per run, so a minute keeps it current without spending the API quota.
const REFRESH_MS = 60_000;

// The rows of the merged and held lists before Show all.
const FIRST = 10;

// The sections a tile counts and leads to.
const TILES = ['progress', 'pulls', 'merged', 'held'] as const;
type Tile = (typeof TILES)[number];

const Tiles = ({ counts }: { counts: Record<Tile, number> }): ReactNode => {
  // The sections show only after the data loads, so a link to one scrolls there once, when they first show.
  useEffect(() => {
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }}>
      {TILES.map((tile) => (
        <Paper
          key={tile}
          component="a"
          href={`#overview-${tile}`}
          withBorder
          radius="lg"
          p="md"
          c="inherit"
          style={{ textDecoration: 'none' }}
        >
          <Text size="sm" c="dimmed" fw={500}>
            {text('ui.overview.section', { section: tile })}
          </Text>
          <Text fz={32} fw={500} lh={1.2}>
            {String(counts[tile])}
          </Text>
        </Paper>
      ))}
    </SimpleGrid>
  );
};

const Item = ({ item, children }: { item: string; children: ReactNode }): ReactNode => (
  <Stack gap={2}>
    <Text size="sm" c="dimmed">
      {text('ui.overview.health', { item })}
    </Text>
    <Text component="div" fw={600}>
      {children}
    </Text>
  </Stack>
);

const Health = ({ health }: { health: Watched['health'] }): ReactNode => (
  <Paper withBorder radius="lg" px="md" py="sm">
    <Group gap="xl">
      <Item item="watcher">
        <WatcherState running={health.running} pid={health.pid} />
      </Item>
      <Item item="polled">
        <LastPoll polled={health.polled} />
      </Item>
      <Item item="runtime">{health.runtime}</Item>
      <Item item="workers">{String(health.maxWorkers)}</Item>
      {health.ended !== null && (
        <Item item="ended">
          <When time={health.ended} />
        </Item>
      )}
    </Group>
  </Paper>
);

const InProgress = ({ jobs }: { jobs: Watched['inProgress'] }): ReactNode => (
  <Section id="overview-progress" title={text('ui.overview.section', { section: 'progress' })}>
    <Listing
      columns={['kind', 'what', 'title', 'status', 'started']}
      empty={text('ui.empty')}
      rows={jobs.map((job) => [
        job.job,
        workText(job.kind),
        `${job.repo}${job.numbers.map((number) => ` #${String(number)}`).join('')}${job.schedule === undefined ? '' : ` ${job.schedule}`}`,
        job.titles.join('; '),
        <StatusBadge kind="job" status={job.status}>
          {text('ui.job.status', { key: job.status.replaceAll('-', '_'), status: job.status })}
        </StatusBadge>,
        <When time={job.started} />,
      ])}
    />
  </Section>
);

// A pull request's row key, its link and its title.
const pullCells = (pull: { repo: string; number: number; url: string; title: string }): [string, ReactNode, string] => [
  itemOf(pull),
  <Anchor href={pull.url}>{itemOf(pull)}</Anchor>,
  pull.title,
];

const PullRequests = ({ pulls }: { pulls: Watched['pullRequests'] }): ReactNode => (
  <Section id="overview-pulls" title={text('ui.overview.section', { section: 'pulls' })}>
    <Listing
      columns={['what', 'title', 'checks', 'merge', 'note']}
      empty={text('ui.empty')}
      rows={pulls.map((pull) => [
        ...pullCells(pull),
        <StatusBadge kind="checks" status={pull.checks}>
          {text('ui.checks', { checks: pull.checks })}
        </StatusBadge>,
        <StatusBadge kind="merge" status={pull.mergeState}>
          {text('ui.merge-state', { state: pull.mergeState })}
        </StatusBadge>,
        pull.needsOwner ?? pull.watcher ?? '',
      ])}
    />
  </Section>
);

const Merged = ({ since, pulls }: { since: string; pulls: Watched['merged'] }): ReactNode => (
  <Section
    id="overview-merged"
    title={text('ui.overview.merged', { since: Number.isNaN(Date.parse(since)) ? since : timeText(since) })}
  >
    <ShowAll items={pulls} count={FIRST}>
      {(first) => (
        <Listing
          columns={['what', 'title', 'merged']}
          empty={text('ui.empty')}
          rows={first.map((pull) => [...pullCells(pull), <When time={pull.mergedAt} />])}
        />
      )}
    </ShowAll>
  </Section>
);

/** The overview's items of the repositories in scope, but its start order; its health is the host's. */
const scopedOverview = (overview: Watched, keep: (ref: string) => boolean): Watched => ({
  ...overview,
  inProgress: overview.inProgress.filter(({ repo }) => keep(repo)),
  pullRequests: overview.pullRequests.filter(({ repo }) => keep(repo)),
  merged: overview.merged.filter(({ repo }) => keep(repo)),
  held: overview.held.filter(({ at }) => keep(at)),
  ready: overview.ready.filter(({ repo }) => keep(repo)),
});

/** The references of the items the overview lists. */
const overviewRefs = (overview: Watched): string[] => [
  ...overview.inProgress.map(({ repo }) => repo),
  ...overview.pullRequests.map(({ repo }) => repo),
  ...overview.merged.map(({ repo }) => repo),
  ...overview.held.map(({ at }) => at),
  ...overview.next.map(({ repo }) => repo),
];

/**
 * What needs the owner, from each read as it answers; then tiles that count and lead to the overview's sections, the
 * watcher's health, its work in progress, the owner's open and merged pull requests, held and next starts.
 */
export const Home = ({ client }: { client: Api }): ReactNode => {
  const overview = useAnswer(() => client.GET('/api/overview'), REFRESH_MS);
  const answers = {
    overview,
    // doctor and todo read GitHub, as Setup and Owner steps do, once per opening; tasks reads only local files.
    setup: useAnswer(() => client.GET('/api/setup')),
    tasks: useAnswer(() => client.GET('/api/tasks'), REFRESH_MS),
    steps: useAnswer(() => client.GET('/api/todo')),
    thresholds: useAnswer(() => client.GET('/api/thresholds')),
  };
  return (
    <Stack>
      <Attention answers={answers} />
      <Shown answered={overview}>
        {(answer) => (
          <Scoped refs={overviewRefs(answer)}>
            {(keep) => <Watcher overview={scopedOverview(answer, keep)} keep={keep} />}
          </Scoped>
        )}
      </Shown>
    </Stack>
  );
};

// The next starts in scope keep their positions in the whole start order.
const Watcher = ({
  overview: { since, health, inProgress, pullRequests, merged, held, next, findings },
  keep,
}: {
  overview: Watched;
  keep: (ref: string) => boolean;
}): ReactNode => (
  <WithFindings findings={findings}>
    <Tiles
      counts={{
        progress: inProgress.length,
        pulls: pullRequests.length,
        merged: merged.length,
        held: held.length,
      }}
    />
    <Health health={health} />
    <InProgress jobs={inProgress} />
    <PullRequests pulls={pullRequests} />
    <Merged since={since} pulls={merged} />
    <Section id="overview-held" title={text('ui.overview.section', { section: 'held' })}>
      <ShowAll items={held} count={FIRST}>
        {(first) => (
          <Listing
            columns={['what', 'reason', 'time']}
            empty={text('ui.empty')}
            rows={first.map(({ at, reason, time }) => [
              `${at} ${time}`,
              at,
              <StatusBadge kind="start" status="held">
                {reason}
              </StatusBadge>,
              <When time={time} />,
            ])}
          />
        )}
      </ShowAll>
    </Section>
    <Section title={text('ui.overview.section', { section: 'next' })}>
      <Listing
        columns={START_COLUMNS}
        numbers={['position']}
        empty={text('ui.empty')}
        rows={next.flatMap((start, index) => (keep(start.repo) ? [[String(index), ...startCells(start, index)]] : []))}
      />
    </Section>
  </WithFindings>
);
