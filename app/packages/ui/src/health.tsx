import './health.css';
import { Anchor, Group, Loader, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { CapBar } from './cap-bar.tsx';
import { WithFindings } from './findings.tsx';
import { checkGroups, type Gauge, heldBars, scopeLimits } from './health-measures.ts';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { checkRow } from './setup.tsx';
import { LastPoll, WatcherState } from './watcher-state.tsx';

type Schemas = components['schemas'];
type Check = Schemas['SetupChecks']['checks'][number];

// The overview reads GitHub once per run, so a minute keeps the watcher current without spending the API quota.
const REFRESH_MS = 60_000;

const Tile = ({ tile, children }: { tile: 'watcher' | 'polled' | 'checks'; children: ReactNode }): ReactNode => (
  <Paper withBorder radius="md" p="md">
    <Text size="sm" c="dimmed">
      {text('ui.health.tile', { tile })}
    </Text>
    <Text component="div" size="xl" fw={600}>
      {children}
    </Text>
  </Paper>
);

// A tile's value from an answer: a loader until it arrives, a dash when it failed, which its section explains.
const tileOf = <T,>(answered: Answered<T>, value: (data: T) => ReactNode): ReactNode => {
  const data = dataOf(answered);
  if (data !== null) return value(data);
  return answered === null ? <Loader size="sm" role="status" aria-label={text('ui.loading')} /> : '-';
};

// The passed checks and advice behind a button that shows them.
const Folded = ({ checks }: { checks: readonly Check[] }): ReactNode => {
  const [open, setOpen] = useState(false);
  if (checks.length === 0) return null;
  return (
    <>
      <Anchor
        component="button"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{ alignSelf: 'flex-start' }}
      >
        {text('ui.health.folded', { count: checks.length })}
      </Anchor>
      {open && <Listing columns={['check', 'status', 'detail']} rows={checks.map(checkRow)} />}
    </>
  );
};

// A count against its cap: a meter where the cap is a number, else the count and the cap in words.
const GaugeCell = ({ scope, cap: kind, gauge }: { scope: string; cap: 'workers' | 'pulls'; gauge: Gauge }) => {
  const { used, cap } = gauge;
  const value = text('ui.health.cap', { used, cap: cap ?? 'none' });
  if (typeof cap !== 'number') return value;
  return (
    <Group gap="xs" wrap="nowrap">
      <CapBar used={used} cap={cap} label={text('ui.health.meter', { scope, cap: kind })} value={value} />
      <Text size="sm">{value}</Text>
    </Group>
  );
};

const Tiles = ({
  overview,
  setup,
}: {
  overview: Answered<Schemas['WatcherOverview']>;
  setup: Answered<Schemas['SetupChecks']>;
}): ReactNode => (
  <SimpleGrid cols={{ base: 1, xs: 3 }}>
    <Tile tile="watcher">
      {tileOf(overview, ({ health: { running, pid } }) => (
        <WatcherState running={running} pid={pid} />
      ))}
    </Tile>
    <Tile tile="polled">
      {tileOf(overview, ({ health: { polled } }) => (
        <LastPoll polled={polled} />
      ))}
    </Tile>
    <Tile tile="checks">
      {tileOf(setup, ({ checks }) => {
        const count = (status: string): number => checks.filter((check) => check.status === status).length;
        return (
          <>
            {text('ui.health.checks', { failed: count('fail'), warned: count('warn') })}
            <Text size="sm" c="dimmed">
              {text('ui.health.total', { total: checks.length })}
            </Text>
          </>
        );
      })}
    </Tile>
  </SimpleGrid>
);

const Limits = ({ overview }: { overview: Schemas['WatcherOverview'] }): ReactNode => (
  <Listing
    columns={['scope', 'workers', 'open_pulls']}
    empty={text('ui.empty')}
    rows={scopeLimits(overview).map(({ scope, workers, pulls }) => [
      scope,
      scope,
      <GaugeCell scope={scope} cap="workers" gauge={workers} />,
      pulls === null ? '' : <GaugeCell scope={scope} cap="pulls" gauge={pulls} />,
    ])}
  />
);

// Each reason's grey bar ranks it; its count beside it says it for screen readers too.
const Held = ({ byReason }: { byReason: Schemas['Flow']['heldByReason'] }): ReactNode => (
  <Listing
    columns={['reason', 'held']}
    empty={text('ui.empty')}
    rows={heldBars(byReason).map(({ reason, count, share }) => [
      reason,
      text('ui.health.reason', { key: reason.replaceAll(' ', '_').replaceAll('-', '_'), reason }),
      <Group gap="xs" wrap="nowrap">
        <div className="held-bar" style={{ width: `${String(share * 8)}rem` }} aria-hidden />
        <Text size="sm">{String(count)}</Text>
      </Group>,
    ])}
  />
);

/**
 * The watcher's health: tiles of the watcher, its last poll and the checks of `cedarloom doctor`; the failed and warning
 * checks; each scope's limits as meters against their caps; the held starts of the last 7 days by reason; then every
 * check, with the passed ones and advice folded. Each read shows as soon as it answers.
 */
export const Health = ({ client }: { client: Api }): ReactNode => {
  const overview = useAnswer(() => client.GET('/api/overview'), REFRESH_MS);
  const setup = useAnswer(() => client.GET('/api/setup'));
  const flow = useAnswer(() => client.GET('/api/flow', { params: { query: { since: '7d' } } }));
  const checks = dataOf(setup);
  return (
    <Stack gap="xl">
      <Tiles overview={overview} setup={setup} />
      <Section title={text('ui.health.section', { section: 'problems' })}>
        <Shown answered={setup}>
          {({ checks: all }) => (
            <Listing
              columns={['check', 'status', 'detail']}
              empty={text('ui.empty')}
              rows={checkGroups(all).problems.map(checkRow)}
            />
          )}
        </Shown>
      </Section>
      <Section title={text('ui.health.section', { section: 'limits' })}>
        <Shown answered={overview}>
          {(watched) => (
            <WithFindings findings={watched.findings}>
              <Limits overview={watched} />
            </WithFindings>
          )}
        </Shown>
      </Section>
      <Section title={text('ui.health.section', { section: 'held' })}>
        <Shown answered={flow}>{({ heldByReason }) => <Held byReason={heldByReason} />}</Shown>
      </Section>
      {checks !== null && <AllChecks checks={checks.checks} />}
    </Stack>
  );
};

// Every check, the failed and warning ones first, with the passed ones and advice folded.
const AllChecks = ({ checks }: { checks: readonly Check[] }): ReactNode => {
  const { shown, folded } = checkGroups(checks);
  return (
    <Section title={text('ui.health.section', { section: 'checks' })}>
      {shown.length > 0 && <Listing columns={['check', 'status', 'detail']} rows={shown.map(checkRow)} />}
      <Folded checks={folded} />
    </Section>
  );
};
