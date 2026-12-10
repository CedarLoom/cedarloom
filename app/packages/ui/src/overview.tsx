import { Anchor, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { Section } from './section.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { itemOf, START_COLUMNS, startCells, workText } from './starts.tsx';

type Watched = components['schemas']['WatcherOverview'];

// cedarloom overview reads GitHub once per run, so a minute keeps it current without spending the API quota.
const REFRESH_MS = 60_000;

const Health = ({ health }: { health: Watched['health'] }): ReactNode => (
  <>
    <Text>
      {text('ui.overview.health', {
        running: health.running ? 'yes' : 'no',
        pid: health.pid ?? '',
        polled: health.polled ?? 'none',
        runtime: health.runtime,
        maxWorkers: String(health.maxWorkers),
      })}
    </Text>
    {health.ended !== null && <Text>{text('ui.overview.ended', { ended: health.ended })}</Text>}
  </>
);

const InProgress = ({ jobs }: { jobs: Watched['inProgress'] }): ReactNode => (
  <Section title={text('ui.overview.section', { section: 'progress' })}>
    <Listing
      columns={['kind', 'what', 'title', 'status', 'started']}
      empty={text('ui.empty')}
      rows={jobs.map((job) => [
        job.job,
        workText(job.kind),
        `${job.repo}${job.numbers.map((number) => ` #${String(number)}`).join('')}${job.schedule === undefined ? '' : ` ${job.schedule}`}`,
        job.titles.join('; '),
        text('ui.job.status', { key: job.status.replaceAll('-', '_'), status: job.status }),
        job.started,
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
  <Section title={text('ui.overview.section', { section: 'pulls' })}>
    <Listing
      columns={['what', 'title', 'checks', 'merge', 'note']}
      empty={text('ui.empty')}
      rows={pulls.map((pull) => [
        ...pullCells(pull),
        text('ui.checks', { checks: pull.checks }),
        text('ui.merge-state', { state: pull.mergeState }),
        pull.needsOwner ?? pull.watcher ?? '',
      ])}
    />
  </Section>
);

const Merged = ({ since, pulls }: { since: string; pulls: Watched['merged'] }): ReactNode => (
  <Section title={text('ui.overview.merged', { since })}>
    <Listing
      columns={['what', 'title', 'merged']}
      empty={text('ui.empty')}
      rows={pulls.map((pull) => [...pullCells(pull), pull.mergedAt])}
    />
  </Section>
);

/** The watcher's health, its work in progress, the owner's open and merged pull requests, held and next starts. */
export const Overview = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/overview')} every={REFRESH_MS}>
    {({ since, health, inProgress, pullRequests, merged, held, next, findings }) => (
      <WithFindings findings={findings}>
        <Health health={health} />
        <InProgress jobs={inProgress} />
        <PullRequests pulls={pullRequests} />
        <Merged since={since} pulls={merged} />
        <Section title={text('ui.overview.section', { section: 'held' })}>
          <Listing
            columns={['what', 'reason', 'time']}
            empty={text('ui.empty')}
            rows={held.map(({ at, reason, time }) => [`${at} ${time}`, at, reason, time])}
          />
        </Section>
        <Section title={text('ui.overview.section', { section: 'next' })}>
          <Listing
            columns={START_COLUMNS}
            empty={text('ui.empty')}
            rows={next.map((start, index) => [String(index), ...startCells(start, index)])}
          />
        </Section>
      </WithFindings>
    )}
  </Load>
);
