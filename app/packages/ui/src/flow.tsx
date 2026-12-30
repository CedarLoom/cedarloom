import './segment-bar.css';
import { JOB_KINDS, type JobKind, type MeasureWindow, TIME_CAUSES, type TimeCause, WAIT_CAUSES } from '@cedarloom/core';
import { Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { DayBars } from './day-bars.tsx';
import { Empty, Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { InCalm } from './frame.tsx';
import { ServerScoped, useMeasureQuery } from './repo-scope.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { RateChart } from './rate-chart.tsx';
import { revertRate, revertRates } from './revert-rates.ts';
import { Section } from './section.tsx';
import { dayText, durationText, numberText, percentText } from './task-format.ts';
import { TaskLink } from './task-link.tsx';
import { Tiles } from './tiles.tsx';
import { WindowPicker } from './window-picker.tsx';

type Flow = components['schemas']['Flow'];

const MEDIANS = ['claimToPr', 'prToOwner', 'ownerToMerge', 'claimToMerge'] as const;

// The series color of the pull requests opened and of those merged, which take the success color.
const PULLS = { opened: 'var(--cl-chart-2)', merged: 'var(--cl-success)' } as const;

// The color of the revert rate, the danger color.
const REVERTS = 'var(--cl-danger)';

// Each job kind's column and series color, in the order of JOB_KINDS.
const KINDS = {
  build: { column: 'build', color: 'var(--cl-chart-1)' },
  fix: { column: 'fix', color: 'var(--cl-chart-2)' },
  'follow-up': { column: 'follow_up', color: 'var(--cl-chart-3)' },
  conflict: { column: 'conflict', color: 'var(--cl-chart-4)' },
} as const satisfies Record<JobKind, { column: string; color: string }>;

// Each time cause's color, in the order of TIME_CAUSES.
const CAUSES = {
  active: 'var(--cl-chart-1)',
  queue: 'var(--cl-chart-2)',
  owner: 'var(--cl-chart-3)',
  ci: 'var(--cl-chart-4)',
  limit: 'var(--cl-chart-5)',
} as const satisfies Record<TimeCause, string>;

type Day = Flow['days'][number];
type FlowWaits = NonNullable<Flow['waits']>;

// A day's counts in the order of the table's columns after the day.
const countsOf = ({ opened, merged, jobs }: Day): number[] => [opened, merged, ...JOB_KINDS.map((kind) => jobs[kind])];
const active = (day: Day): boolean => countsOf(day).some((count) => count > 0);
const rowOf = (day: Day): [string, ...string[]] => [day.day, dayText(day.day), ...countsOf(day).map(String)];

// Hours in milliseconds, null for none, and hours formatted with the hour unit.
const hoursMs = (hours: number | null): number | null => (hours === null ? null : hours * 3_600_000);
const hoursText = (hours: number): string => text('ui.tasks.duration', { unit: 'hours', amount: numberText(hours) });

// The segmented bar of total task hours by cause, with its legend and totals sentence.
const WaitsBar = ({ totals }: { totals: FlowWaits['totals'] }): ReactNode => {
  const total = TIME_CAUSES.reduce((sum, cause) => sum + totals[cause], 0);
  const summary = text('ui.flow.waits.totals', {
    total: hoursText(total),
    active: hoursText(totals.active),
    queue: hoursText(totals.queue),
    owner: hoursText(totals.owner),
    ci: hoursText(totals.ci),
    limit: hoursText(totals.limit),
  });
  if (total === 0) return <Empty>{text('ui.chart.none')}</Empty>;
  return (
    <Stack gap={4}>
      <Text>{summary}</Text>
      <Group gap="md" component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
        {TIME_CAUSES.map((cause) => (
          <Group key={cause} gap={6} component="li" wrap="nowrap">
            <span className="segment-key" style={{ background: CAUSES[cause] }} aria-hidden />
            <Text size="sm">{text('ui.flow.cause', { cause })}</Text>
          </Group>
        ))}
      </Group>
      <div className="segment-bar" role="img" aria-label={summary}>
        {TIME_CAUSES.map((cause) => {
          const hours = totals[cause];
          return hours === 0 ? null : (
            <span key={cause} style={{ width: `${String((hours / total) * 100)}%`, background: CAUSES[cause] }} />
          );
        })}
      </div>
      <Listing
        columns={['cause', 'duration']}
        numbers={['duration']}
        rows={TIME_CAUSES.map((cause) => [cause, text('ui.flow.cause', { cause }), hoursText(totals[cause])])}
      />
    </Stack>
  );
};

// Task hours per UTC day (or per week over 90 days) by cause, from the first day with hours.
const WaitsDays = ({ days: all, since }: { days: FlowWaits['days']; since: MeasureWindow }): ReactNode => {
  const first = all.findIndex(({ hours }) => TIME_CAUSES.some((cause) => hours[cause] > 0));
  const days = first > 0 ? all.slice(first) : all;
  const weekly = since === '90d';
  const title = text('ui.flow.section', { section: weekly ? 'waits_weekly' : 'waits_days' });
  const series = TIME_CAUSES.map((cause) => ({
    name: text('ui.flow.cause', { cause }),
    color: CAUSES[cause],
    counts: days.map(({ hours }) => hours[cause]),
  }));
  return (
    <Stack gap="xs">
      <Title order={3} size="h5">
        {title}
      </Title>
      <DayBars
        summary={text('ui.flow.summary.waits', {
          total: hoursText(sumOf(series.flatMap(({ counts }) => counts))),
        })}
        label={title}
        days={days.map(({ day }) => day)}
        series={series}
        stacked
        weekly={weekly}
        whole={false}
        format={hoursText}
      />
    </Stack>
  );
};

// The five tasks with the longest total waits and each task's wait hours per cause.
const LongestWaits = ({ longest }: { longest: FlowWaits['longest'] }): ReactNode => (
  <Stack gap="xs">
    <Title order={3} size="h5">
      {text('ui.flow.section', { section: 'waits_longest' })}
    </Title>
    <Listing
      columns={['task', 'wait', ...WAIT_CAUSES]}
      numbers={['wait', ...WAIT_CAUSES]}
      empty={text('ui.empty')}
      rows={longest.map((row, index) => [
        String(index),
        <TaskLink key="task" repo={row.repo} issue={row.issue} pr={row.pr} />,
        hoursText(row.wait),
        ...WAIT_CAUSES.map((cause) => (row.waits[cause] === 0 ? '' : hoursText(row.waits[cause]))),
      ])}
    />
  </Stack>
);

// Where task time went in the window: a segmented bar with a totals sentence, hours per day by cause, and the five longest waits.
const Waits = ({ waits, since }: { waits: FlowWaits; since: MeasureWindow }): ReactNode => (
  <Section title={text('ui.flow.section', { section: 'waits' })}>
    <Stack gap="md">
      <WaitsBar totals={waits.totals} />
      <WaitsDays days={waits.days} since={since} />
      <LongestWaits longest={waits.longest} />
    </Stack>
  </Section>
);

const FlowTiles = ({
  medianHours,
  ownerTouchesPerMerge,
  fixedAfterRate,
  days,
}: Pick<Flow, 'medianHours' | 'ownerTouchesPerMerge' | 'fixedAfterRate' | 'days'>): ReactNode => (
  <Section title={text('ui.flow.section', { section: 'tiles' })}>
    <Tiles
      tiles={[
        ...MEDIANS.map((tile) => ({
          name: text('ui.flow.tile', { tile }),
          value: durationText(hoursMs(medianHours[tile])),
        })),
        { name: text('ui.flow.tile', { tile: 'touches' }), value: numberText(ownerTouchesPerMerge) },
        { name: text('ui.flow.tile', { tile: 'reverts' }), value: percentText(revertRate(days)) },
        { name: text('ui.flow.tile', { tile: 'fixed_after' }), value: percentText(fixedAfterRate) },
      ]}
    />
  </Section>
);

// The share of merged changes a commit reverted per day, or per week, as a line from 0 to 100 percent, broken where none merged.
const RevertChart = ({ days, weekly }: { days: readonly Day[]; weekly: boolean }): ReactNode => {
  const title = text('ui.flow.section', { section: weekly ? 'reverts_weekly' : 'reverts' });
  const rates = revertRates(days, weekly);
  const periods = rates.map(({ period }) => period);
  return (
    <Section title={title}>
      <RateChart
        summary={text('ui.flow.summary.reverts', { rate: percentText(revertRate(days)) })}
        label={title}
        name={text('ui.flow.tile', { tile: 'reverts' })}
        color={REVERTS}
        bands={periods}
        titles={weekly ? periods.map((week) => text('ui.chart.week', { week: dayText(week) })) : periods.map(dayText)}
        rates={rates.map(({ rate }) => rate)}
      />
    </Section>
  );
};

const sumOf = (counts: readonly number[]): number => counts.reduce((sum, count) => sum + count, 0);

// The series of the pull requests and of the jobs over the days.
const seriesOf = (days: readonly Day[]) => {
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
  return { pullSeries, jobSeries };
};

// Pull requests opened against merged, jobs by kind and the revert rate, from the first active day, per week in a 90-day window.
const Charts = ({ days: all, since }: { days: readonly Day[]; since: MeasureWindow }): ReactNode => {
  const first = all.findIndex(active);
  const days = first > 0 ? all.slice(first) : all;
  const named = days.map(({ day }) => day);
  const weekly = since === '90d';
  const pulls = text('ui.flow.section', { section: weekly ? 'pulls_weekly' : 'pulls' });
  const jobs = text('ui.flow.section', { section: weekly ? 'jobs_weekly' : 'jobs' });
  const { pullSeries, jobSeries } = seriesOf(days);
  const pulled = text('ui.flow.summary.pulls', {
    opened: sumOf(days.map((day) => day.opened)),
    merged: sumOf(days.map((day) => day.merged)),
  });
  const ran = text('ui.flow.summary.jobs', { count: sumOf(jobSeries.flatMap(({ counts }) => counts)) });
  return (
    <Stack gap="xs">
      <Stack gap="xl">
        <Section title={pulls}>
          <DayBars summary={pulled} label={pulls} days={named} series={pullSeries} stacked={false} weekly={weekly} />
        </Section>
        <Section title={jobs}>
          <DayBars summary={ran} label={jobs} days={named} series={jobSeries} stacked weekly={weekly} />
        </Section>
        <RevertChart days={days} weekly={weekly} />
      </Stack>
      {first > 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.flow.from', { day: dayText(named[0] ?? '') })}
        </Text>
      )}
    </Stack>
  );
};

// Each review bot with threads on the window's merged changes: how many, and the share a later commit of the pull request addressed;
// and, where second or later follow-ups had review bot threads, the share of those the round gate would skip.
const BotThreads = ({ bots, roundGate }: Pick<Flow, 'bots' | 'roundGate'>): ReactNode => (
  <Section title={text('ui.flow.section', { section: 'bots' })}>
    <Listing
      columns={['bot', 'threads', 'addressed']}
      numbers={['threads', 'addressed']}
      empty={text('ui.empty')}
      rows={bots.map(({ bot, threads, rate }) => [bot, bot, numberText(threads), percentText(rate)])}
    />
    {roundGate.threads > 0 && (
      <Text size="sm" c="dimmed">
        {text('ui.flow.round-gate', { threads: roundGate.threads, share: percentText(roundGate.wouldSkipShare) })}
      </Text>
    )}
  </Section>
);

// The tiles of the window, its waits breakdown when present, its charts, its review bots, and a table of each day with a count, newest
// first.
const Measured = ({ flow, since }: { flow: Flow; since: MeasureWindow }): ReactNode =>
  !flow.days.some(active) && flow.waits === undefined && flow.bots.length === 0 ? (
    <Empty>{text('ui.chart.none')}</Empty>
  ) : (
    <Stack gap="xl">
      <FlowTiles
        medianHours={flow.medianHours}
        ownerTouchesPerMerge={flow.ownerTouchesPerMerge}
        fixedAfterRate={flow.fixedAfterRate}
        days={flow.days}
      />
      {flow.waits !== undefined && <Waits waits={flow.waits} since={since} />}
      <Charts days={flow.days} since={since} />
      <BotThreads bots={flow.bots} roundGate={flow.roundGate} />
      {since === '90d' && (
        <Section title={text('ui.flow.section', { section: 'days' })}>
          <Listing
            columns={['day', 'opened', 'merged', ...JOB_KINDS.map((kind) => KINDS[kind].column)]}
            numbers={['opened', 'merged', ...JOB_KINDS.map((kind) => KINDS[kind].column)]}
            empty={text('ui.empty')}
            rows={flow.days.filter(active).toReversed().map(rowOf)}
          />
        </Section>
      )}
    </Stack>
  );

/**
 * The flow of the picked window from `cedarloom measures` and `cedarloom tasks`: time from claim to merge, owner
 * touches and the share of merged changes a commit reverted, and per UTC day the pull requests opened and merged, the
 * jobs by kind and the revert rate, of the filter's repositories. Another window or filter asks the server again.
 */
export const FlowView = ({ client }: { client: Api }): ReactNode => {
  const search = useSearch({ from: '/metrics' });
  const { since = '7d' } = search;
  const navigate = useNavigate();
  const setSince = (next: MeasureWindow): void =>
    void navigate({
      to: '/metrics',
      search: { ...search, since: next },
      replace: true,
    });
  const scope = useMeasureQuery();
  return (
    <Stack>
      <InCalm>
        <Text size="sm">{text('ui.note.metrics')}</Text>
      </InCalm>
      <Group align="flex-end">
        <WindowPicker value={since} choose={setSince} />
      </Group>
      <Load
        key={JSON.stringify([since, scope])}
        queryKey={['metrics', { since, ...scope }]}
        request={() => client.GET('/api/metrics', { params: { query: { since, ...scope } } })}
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
