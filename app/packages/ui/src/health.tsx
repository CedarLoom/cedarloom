import './health.css';
import { Anchor, Group, Loader, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { CapBar } from './cap-bar.tsx';
import { WithFindings } from './findings.tsx';
import { type CheckList, checkList, type Gauge, heldBars, scopeLimits } from './health-measures.ts';
import { Empty, Listing } from './listing.tsx';
import { type Answered, dataOf, type Renewed, Shown, useAnswer, useKeptNote } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { RowAction } from './row-action.tsx';
import { checkFix } from './row-actions.ts';
import { Section } from './section.tsx';
import { Tiles } from './tiles.tsx';
import { Uptime } from './uptime.tsx';
import { UsageLines } from './usage-lines.tsx';
import { LastPoll, WatcherState } from './watcher-state.tsx';

type Schemas = components['schemas'];
// A check of the app's or of cedarloom doctor: its row key, its name, its status and what it found.
type Check = { key: string; name: string; status: string; detail: string };

// cedarloom overview reads GitHub once per run, so a minute keeps it current without spending the API quota.
const REFRESH_MS = 60_000;

const PLUGIN = 'https://cedarloom.github.io/cedarloom/';

// The app's own checks, each with the messages of its findings, whose codes start with its id.
const appChecks = ({ checks, findings }: Schemas['DoctorResult']): Check[] =>
  checks.map(({ id, status }) => ({
    key: `app ${id}`,
    name: text('ui.doctor.check', { id }),
    status,
    detail: findings
      .filter(({ code }) => code.startsWith(`${id}.`))
      .map(({ code, params }) => text(code, params))
      .join(' '),
  }));

const cliChecks = ({ checks }: Schemas['SetupChecks']): Check[] =>
  checks.map(({ id, status, text: detail }) => ({ key: id, name: id, status, detail }));

const HEALTH_STATUS: Record<string, string> = { ok: 'pass', unknown: 'skipped' };

// The checks of cedarloom health: a passed one reads ok, one it could not read unknown; its fix or else the command to look further follows its reading.
const healthChecks = ({ checks }: Schemas['HealthReport']): Check[] =>
  checks.map(({ id, status, value, threshold, fix, command }) => ({
    key: `health ${id}`,
    name: id,
    status: HEALTH_STATUS[status] ?? status,
    detail: text('ui.health.reading', { value: String(value), threshold: String(threshold), next: fix ?? command }),
  }));

// The app's checks beside those of cedarloom doctor and cedarloom health, of the reads that answered; null while none did.
const checksOf = (
  app: Schemas['DoctorResult'] | null,
  cli: Schemas['SetupChecks'] | null,
  health: Schemas['HealthReport'] | null,
): CheckList<Check> | null =>
  app === null && cli === null && health === null
    ? null
    : checkList([
        ...(app === null ? [] : appChecks(app)),
        ...(cli === null ? [] : cliChecks(cli)),
        ...(health === null ? [] : healthChecks(health)),
      ]);

const checkRows = (checks: readonly Check[], client: Api): [string, ...ReactNode[]][] =>
  checks.map(({ key, name, status, detail }) => [
    key,
    name,
    <StatusBadge kind="doctor" status={status}>
      {text('ui.doctor.status', { status })}
    </StatusBadge>,
    detail,
    <RowAction client={client} fix={checkFix({ id: key, status, detail })} />,
  ]);

// A tile without its value: a loader while its read is pending, a dash once it failed, which its section explains.
const unanswered = (pending: boolean): ReactNode =>
  pending ? <Loader size="sm" role="status" aria-label={text('ui.loading')} /> : '-';

const tileOf = <T,>(answered: Answered<T>, value: (data: T) => ReactNode): ReactNode => {
  const data = dataOf(answered);
  return data === null ? unanswered(answered === null) : value(data);
};

// The watcher, its last poll, and how many checks pass with the failed and warning ones counted below.
const HealthTiles = ({
  overview,
  checks,
  pending,
}: {
  overview: Answered<Schemas['WatcherOverview']>;
  checks: CheckList<Check> | null;
  pending: boolean;
}): ReactNode => {
  const kept = useKeptNote(overview);
  const count = (status: string): number => checks?.problems.filter((check) => check.status === status).length ?? 0;
  return (
    <Tiles
      tiles={[
        {
          name: text('ui.overview.health', { item: 'watcher' }),
          value: tileOf(overview, ({ health: { running, pid } }) => <WatcherState running={running} pid={pid} />),
        },
        {
          name: text('ui.overview.health', { item: 'polled' }),
          value: tileOf(overview, ({ health: { polled } }) => <LastPoll polled={polled} />),
          ...(kept !== null && { detail: kept }),
        },
        {
          name: text('ui.overview.health', { item: 'checks' }),
          value:
            checks === null
              ? unanswered(pending)
              : text('ui.home.checks', { passed: checks.passed, total: checks.ran }),
          ...(checks !== null && {
            detail: text('ui.health.checks', { failed: count('fail'), warned: count('warn') }),
          }),
        },
      ]}
    />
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

const Limits = ({ overview }: { overview: Schemas['WatcherOverview'] }): ReactNode => (
  <Listing
    columns={['scope', 'workers', 'open_pulls']}
    empty={text('ui.empty')}
    rows={scopeLimits(overview).map(({ scope, workers, pulls }) => [
      scope,
      scope,
      <GaugeCell scope={scope} cap="workers" gauge={workers} />,
      <GaugeCell scope={scope} cap="pulls" gauge={pulls} />,
    ])}
  />
);

// The guard's action log: the calls of each action key per day, newest first, of the last 14 days at most; none where it was not read.
const Actions = ({ overview }: { overview: Renewed<Schemas['WatcherOverview']> }): ReactNode => (
  <Section title={text('ui.health.section', { section: 'actions' })}>
    <Shown {...overview} reads="pulls">
      {({ actions }) => (
        <Listing
          columns={['day', 'action', 'count']}
          empty={text('ui.empty')}
          rows={(actions?.days ?? [])
            .slice(0, 14)
            .flatMap(({ day, counts }) =>
              Object.entries(counts).map(([action, count]) => [`${day} ${action}`, day, action, String(count)]),
            )}
        />
      )}
    </Shown>
  </Section>
);

// Each reason's grey bar ranks it; its count beside it says it for screen readers too.
const Held = ({ flow }: { flow: Renewed<Schemas['Flow']> }): ReactNode => (
  <Section title={text('ui.health.section', { section: 'held' })}>
    <Shown {...flow}>
      {({ heldByReason }) => (
        <Listing
          columns={['reason', 'held']}
          empty={text('ui.empty')}
          rows={heldBars(heldByReason).map(({ reason, count, share }) => [
            reason,
            <Anchor renderRoot={(props) => <Link to="/health/held" search={{ reason }} {...props} />}>
              {text('ui.health.reason', { key: reason.replaceAll(' ', '_').replaceAll('-', '_'), reason })}
            </Anchor>,
            <Group gap="xs" wrap="nowrap">
              <div className="held-bar" style={{ width: `${String(share * 8)}rem` }} aria-hidden />
              <Text size="sm">{String(count)}</Text>
            </Group>,
          ])}
        />
      )}
    </Shown>
  </Section>
);

// Every check, the failed and warning ones first, with the passed ones and the advice folded.
const AllChecks = ({ checks: { shown, folded }, client }: { checks: CheckList<Check>; client: Api }): ReactNode => (
  <Section title={text('ui.health.section', { section: 'checks' })}>
    <Listing
      columns={['check', 'status', 'detail', 'action']}
      empty={text('ui.empty')}
      rows={checkRows(shown, client)}
    />
    {folded.length > 0 && (
      <details>
        <summary>{text('ui.health.folded', { count: folded.length })}</summary>
        <Listing columns={['check', 'status', 'detail', 'action']} rows={checkRows(folded, client)} />
      </details>
    )}
  </Section>
);

type Read<T> = { answered: Answered<T>; again: () => void };

// Each check read's loader, or why it failed; the checks of those that answered show with the rest.
const CheckReads = ({
  doctor,
  setup,
  health,
}: {
  doctor: Read<Schemas['DoctorResult']>;
  setup: Read<Schemas['SetupChecks']>;
  health: Read<Schemas['HealthReport']>;
}): ReactNode => (
  <>
    <Shown {...doctor}>{() => null}</Shown>
    <Shown {...setup} reads="checks">
      {() => null}
    </Shown>
    <Shown {...health} reads="checks">
      {() => null}
    </Shown>
  </>
);

/**
 * The watcher's health: tiles of the watcher, its last poll and the checks that pass; the failed and warning checks;
 * each scope's limits as meters against their caps from `cedarloom overview`; the watcher's runs of the last 7 days and
 * each account's usage against its lines; the held starts of the last 7 days by the class of their reason; the guard's action counts per day from `cedarloom overview`; then every check, the passed ones and the advice folded, and where the cedarloom plugin lives.
 * The checks are the app's own and those of `cedarloom doctor`, each shown once it answers, so the app's show without
 * the command. Each read loads on its own.
 */
export const Health = ({ client }: { client: Api }): ReactNode => {
  const overview = useAnswer(['overview'], () => client.GET('/api/overview'), REFRESH_MS);
  const doctor = useAnswer(['doctor'], () => client.GET('/api/doctor'));
  const setup = useAnswer(['setup'], () => client.GET('/api/setup'));
  const healthRead = useAnswer(['health'], () => client.GET('/api/health'));
  const flow = useAnswer(['metrics', { since: '7d' }], () =>
    client.GET('/api/metrics', { params: { query: { since: '7d' } } }),
  );
  const app = dataOf(doctor.answered);
  const cli = dataOf(setup.answered);
  const health = dataOf(healthRead.answered);
  const checks = checksOf(app, cli, health);
  return (
    <Stack gap="xl">
      <HealthTiles
        overview={overview.answered}
        checks={checks}
        pending={doctor.answered === null || setup.answered === null}
      />
      <Section title={text('ui.health.section', { section: 'problems' })}>
        <CheckReads doctor={doctor} setup={setup} health={healthRead} />
        {checks !== null && checks.problems.length > 0 ? (
          <Listing columns={['check', 'status', 'detail', 'action']} rows={checkRows(checks.problems, client)} />
        ) : (
          app !== null && cli !== null && health !== null && <Empty>{text('ui.health.none')}</Empty>
        )}
      </Section>
      <Section title={text('ui.health.section', { section: 'limits' })}>
        <Shown {...overview} reads="pulls">
          {(watched) => (
            <WithFindings findings={watched.findings}>
              <Limits overview={watched} />
            </WithFindings>
          )}
        </Shown>
      </Section>
      <Uptime client={client} />
      <UsageLines client={client} />
      <Held flow={flow} />
      <Actions overview={overview} />
      {checks !== null && <AllChecks checks={checks} client={client} />}
      <Text>
        {text('ui.doctor.plugin')} <Anchor href={PLUGIN}>{PLUGIN}</Anchor>
      </Text>
    </Stack>
  );
};
