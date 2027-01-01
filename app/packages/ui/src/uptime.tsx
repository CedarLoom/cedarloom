import './segment-bar.css';
import './uptime.css';
import { neverRan, type Uptime as Week, uptimeOf } from '@cedarloom/core';
import { Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ChartNumbers } from './chart-numbers.tsx';
import { Empty } from './listing.tsx';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { WithFindings } from './findings.tsx';
import { durationText, timeText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import { useNow } from './when.tsx';

// cedarloom status reads only local files.
const REFRESH_MS = 60_000;

type Stretch = Week['stretches'][number];
type PlannedStretch = Extract<Stretch, { state: 'planned' }>;

const reasonLabel = (reason: string | null): string =>
  text('ui.uptime.reason', {
    key: reason === null ? 'unknown' : reason.replaceAll(' ', '_').replaceAll('-', '_'),
    reason: reason ?? '',
  });

const plannedText = ({ reason, from, to }: PlannedStretch): string =>
  text('ui.uptime.planned.item', { reason: reasonLabel(reason), duration: durationText(to - from) });

const bandLabel = (week: Week, running: number, planned: number): string =>
  planned > 0
    ? text('ui.uptime.band.planned', {
        running: durationText(running),
        planned: durationText(planned),
        down: durationText(week.down),
        restarts: week.restarts.length,
      })
    : text('ui.uptime.band', {
        running: durationText(running),
        down: durationText(week.down),
        restarts: week.restarts.length,
      });

const Key = ({ state }: { state: 'running' | 'planned' | 'down' | 'restart' }): ReactNode => (
  <Group gap={6} component="li" wrap="nowrap">
    <span className={`segment-key uptime-${state}`} aria-hidden />
    <Text size="sm">{text('ui.uptime.state', { state })}</Text>
  </Group>
);

const StretchMark = ({
  stretch,
  since,
  share,
}: {
  stretch: Stretch;
  since: number;
  share: (ms: number) => string;
}): ReactNode => {
  const style = { left: share(stretch.from - since), width: share(stretch.to - stretch.from) };
  if (stretch.state !== 'planned') return <span className={`uptime-${stretch.state}`} style={style} />;
  return (
    <span className="uptime-planned" data-reason={stretch.reason ?? ''} title={plannedText(stretch)} style={style} />
  );
};

const PlannedStops = ({ stretches }: { stretches: readonly PlannedStretch[] }): ReactNode => (
  <div className="uptime-planned-row">
    {stretches.length > 0 && (
      <Group
        gap="sm"
        wrap="nowrap"
        component="ul"
        aria-label={text('ui.uptime.planned.heading')}
        m={0}
        p={0}
        style={{ listStyle: 'none' }}
      >
        {stretches.map((stretch) => (
          <Group key={`${String(stretch.from)}-${String(stretch.to)}`} gap={6} component="li" wrap="nowrap">
            <span className="segment-key uptime-planned" aria-hidden />
            <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
              {plannedText(stretch)}
            </Text>
          </Group>
        ))}
      </Group>
    )}
  </div>
);

const durationOf = (stretches: readonly Stretch[], state: Stretch['state']): number =>
  stretches.filter((stretch) => stretch.state === state).reduce((sum, { from, to }) => sum + to - from, 0);

// The week as a band: running, planned and down stretches, a mark at each unplanned restart, named in words for screen readers.
const Band = ({ week, now }: { week: Week; now: number }): ReactNode => {
  const running = durationOf(week.stretches, 'running');
  const plannedStretches = week.stretches.filter((stretch): stretch is PlannedStretch => stretch.state === 'planned');
  const planned = durationOf(plannedStretches, 'planned');
  const share = (ms: number): string => `${String((ms / (now - week.since)) * 100)}%`;
  return (
    <Stack gap={4}>
      <Group gap="md" component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
        <Key state="running" />
        <Key state="planned" />
        <Key state="down" />
        <Key state="restart" />
      </Group>
      <div className="uptime-band" role="img" aria-label={bandLabel(week, running, planned)}>
        {week.stretches.map((stretch) => (
          <StretchMark
            key={`${stretch.state} ${String(stretch.from)}`}
            stretch={stretch}
            since={week.since}
            share={share}
          />
        ))}
        {week.restarts.map((at) => (
          <span key={at} className="uptime-restart" style={{ left: share(at - week.since) }} />
        ))}
      </div>
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          {text('ui.uptime.edge', { edge: 'start' })}
        </Text>
        <Text size="xs" c="dimmed">
          {text('ui.uptime.edge', { edge: 'end' })}
        </Text>
      </Group>
      <PlannedStops stretches={plannedStretches} />
      <ChartNumbers
        label={bandLabel(week, running, planned)}
        columns={(['from', 'state', 'duration'] as const).map((column) => text('ui.uptime.column', { column }))}
        rows={week.stretches.map(({ state, from, to }) => [
          timeText(new Date(from).toISOString()),
          text('ui.uptime.state', { state }),
          durationText(to - from),
        ])}
      />
    </Stack>
  );
};

/**
 * The watcher's last 7 days from `cedarloom status`: its unplanned time down and unplanned restarts as tiles, then a
 * band of its running, planned stop and down stretches with a mark at each unplanned restart. A watcher that never ran
 * has neither.
 */
export const Uptime = ({ client }: { client: Api }): ReactNode => {
  const runs = useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS);
  const now = useNow();
  return (
    <Section title={text('ui.uptime.title')}>
      <Shown {...runs}>
        {(status) => {
          if (!status.running && neverRan(status.polled, status.runs))
            return (
              <WithFindings findings={status.findings}>
                <Empty>{text('ui.uptime.never')}</Empty>
              </WithFindings>
            );
          const week = uptimeOf(status, now);
          return (
            <WithFindings findings={status.findings}>
              <Stack gap="xs">
                <Tiles
                  tiles={[
                    { name: text('ui.uptime.tile', { tile: 'down' }), value: durationText(week.down) },
                    { name: text('ui.uptime.tile', { tile: 'restarts' }), value: String(week.restarts.length) },
                  ]}
                />
                <Band week={week} now={now} />
              </Stack>
            </WithFindings>
          );
        }}
      </Shown>
    </Section>
  );
};
