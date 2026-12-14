import { JOB_KINDS, type JobKind, type MeasureWindow } from '@cedarloom/core';
import { Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { DayBars } from './day-bars.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { ServerScoped, useMeasureQuery } from './repo-scope.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { durationText, numberText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import { WindowPicker } from './window-picker.tsx';

type Flow = components['schemas']['Flow'];

const MEDIANS = ['claimToPr', 'prToOwner', 'ownerToMerge', 'claimToMerge'] as const;

// The series color of the pull requests opened and of those merged, which take the success color.
const PULLS = { opened: 'var(--cl-chart-2)', merged: 'var(--cl-success)' } as const;

// Each job kind's column and series color, in the order of JOB_KINDS.
const KINDS = {
  build: { column: 'build', color: 'var(--cl-chart-1)' },
  fix: { column: 'fix', color: 'var(--cl-chart-2)' },
  'follow-up': { column: 'follow_up', color: 'var(--cl-chart-3)' },
  conflict: { column: 'conflict', color: 'var(--cl-chart-4)' },
} as const satisfies Record<JobKind, { column: string; color: string }>;

type Day = Flow['days'][number];

// A day's counts in the order of the table's columns after the day.
const countsOf = ({ opened, merged, jobs }: Day): number[] => [opened, merged, ...JOB_KINDS.map((kind) => jobs[kind])];
const active = (day: Day): boolean => countsOf(day).some((count) => count > 0);
const rowOf = (day: Day): [string, ...string[]] => [day.day, day.day, ...countsOf(day).map(String)];

// Hours in milliseconds, null for none.
const hoursMs = (hours: number | null): number | null => (hours === null ? null : hours * 3_600_000);

const FlowTiles = ({
  medianHours,
  ownerTouchesPerMerge,
}: Pick<Flow, 'medianHours' | 'ownerTouchesPerMerge'>): ReactNode => (
  <Section title={text('ui.flow.section', { section: 'tiles' })}>
    <Tiles
      tiles={[
        ...MEDIANS.map((tile) => ({
          name: text('ui.flow.tile', { tile }),
          value: durationText(hoursMs(medianHours[tile])),
        })),
        { name: text('ui.flow.tile', { tile: 'touches' }), value: numberText(ownerTouchesPerMerge) },
      ]}
    />
  </Section>
);

// Pull requests opened against merged, and jobs by kind, from the first active day, per week in a 90-day window.
const Charts = ({ days: all, since }: { days: readonly Day[]; since: MeasureWindow }): ReactNode => {
  const first = all.findIndex(active);
  const days = first > 0 ? all.slice(first) : all;
  const named = days.map(({ day }) => day);
  const weekly = since === '90d';
  const pulls = text('ui.flow.section', { section: weekly ? 'pulls_weekly' : 'pulls' });
  const jobs = text('ui.flow.section', { section: weekly ? 'jobs_weekly' : 'jobs' });
  const pullSeries = (['opened', 'merged'] as const).map((column) => ({
    name: text('ui.column', { column }),
    color: PULLS[column],
    counts: days.map((day) => day[column]),
  }));
  const jobSeries = JOB_KINDS.map((kind) => ({
    name: text('ui.column', { column: KINDS[kind].column }),
    color: KINDS[kind].color,
    counts: days.map((day) => day.jobs[kind]),
  }));
  return (
    <Stack gap="xs">
      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="xl">
        <Section title={pulls}>
          <DayBars label={pulls} days={named} series={pullSeries} stacked={false} weekly={weekly} />
        </Section>
        <Section title={jobs}>
          <DayBars label={jobs} days={named} series={jobSeries} stacked weekly={weekly} />
        </Section>
      </SimpleGrid>
      {first > 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.flow.from', { day: named[0] ?? '' })}
        </Text>
      )}
    </Stack>
  );
};

// The tiles of the window, its charts, and a table of each day with a count, newest first.
const Measured = ({ flow, since }: { flow: Flow; since: MeasureWindow }): ReactNode => (
  <Stack gap="xl">
    <FlowTiles medianHours={flow.medianHours} ownerTouchesPerMerge={flow.ownerTouchesPerMerge} />
    <Charts days={flow.days} since={since} />
    <Section title={text('ui.flow.section', { section: 'days' })}>
      <Listing
        columns={['day', 'opened', 'merged', ...JOB_KINDS.map((kind) => KINDS[kind].column)]}
        numbers={['opened', 'merged', ...JOB_KINDS.map((kind) => KINDS[kind].column)]}
        empty={text('ui.empty')}
        rows={flow.days.filter(active).toReversed().map(rowOf)}
      />
    </Section>
  </Stack>
);

/**
 * The flow of the picked window from `cedarloom measures` and `cedarloom tasks`: time from claim to merge, owner
 * touches, pull requests opened and merged and jobs by kind per UTC day, of the filter's repositories. Another window or
 * filter asks the server again.
 */
export const FlowView = ({ client }: { client: Api }): ReactNode => {
  const [since, setSince] = useState<MeasureWindow>('7d');
  const scope = useMeasureQuery();
  return (
    <Stack>
      <Group align="flex-end">
        <WindowPicker value={since} choose={setSince} />
      </Group>
      <Load
        key={JSON.stringify([since, scope])}
        queryKey={['flow', { since, ...scope }]}
        request={() => client.GET('/api/flow', { params: { query: { since, ...scope } } })}
      >
        {(flow) => (
          <ServerScoped names={flow.repos} refs={null}>
            <Measured flow={flow} since={since} />
          </ServerScoped>
        )}
      </Load>
    </Stack>
  );
};
