import './uptime.css';
import { type Uptime as Week, uptimeOf } from '@cedarloom/core';
import { Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';
import { durationText } from './task-format.ts';
import { Tiles } from './tiles.tsx';
import { useNow } from './when.tsx';

// cedarloom status reads only local files.
const REFRESH_MS = 60_000;

const Key = ({ state }: { state: 'running' | 'down' | 'restart' }): ReactNode => (
  <Group gap={6} component="li" wrap="nowrap">
    <span className={`uptime-key uptime-${state}`} aria-hidden />
    <Text size="sm">{text('ui.uptime.state', { state })}</Text>
  </Group>
);

// The week as a band: running and down stretches, a mark at each restart, named in words for screen readers.
const Band = ({ week, now }: { week: Week; now: number }): ReactNode => {
  const running = week.stretches
    .filter(({ state }) => state === 'running')
    .reduce((sum, { from, to }) => sum + to - from, 0);
  // A span of the week as a percent of the band's width.
  const share = (ms: number): string => `${String((ms / (now - week.since)) * 100)}%`;
  const label = text('ui.uptime.band', {
    running: durationText(running),
    down: durationText(week.down),
    restarts: week.restarts.length,
  });
  return (
    <Stack gap={4}>
      <Group gap="md" component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
        <Key state="running" />
        <Key state="down" />
        <Key state="restart" />
      </Group>
      <div className="uptime-band" role="img" aria-label={label}>
        {week.stretches.map(({ state, from, to }) => (
          <span
            key={`${state} ${String(from)}`}
            className={`uptime-${state}`}
            style={{ left: share(from - week.since), width: share(to - from) }}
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
    </Stack>
  );
};

/**
 * The watcher's last 7 days from `cedarloom status`: its time down and restarts as tiles, then a band of its running and
 * down stretches with a mark at each restart.
 */
export const Uptime = ({ client }: { client: Api }): ReactNode => {
  const runs = useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS);
  const now = useNow();
  return (
    <Section title={text('ui.uptime.title')}>
      <Shown {...runs}>
        {(status) => {
          const week = uptimeOf(status, now);
          return (
            <>
              <Tiles
                tiles={[
                  { name: text('ui.uptime.tile', { tile: 'down' }), value: durationText(week.down) },
                  { name: text('ui.uptime.tile', { tile: 'restarts' }), value: String(week.restarts.length) },
                ]}
              />
              <Band week={week} now={now} />
            </>
          );
        }}
      </Shown>
    </Section>
  );
};
