import { neverRan, type WatcherRuns } from '@cedarloom/core';
import './health.css';
import { Anchor, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { createContext, type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { CapBar } from './cap-bar.tsx';
import { ExportReport } from './export-report.tsx';
import { useLinks } from './github-page.ts';
import { WithFindings } from './findings.tsx';
import { checkName } from './check-name.ts';
import { CleanUp } from './clean-up.tsx';
import { useReadOnly } from './client-context.ts';
import { ConfigRepair } from './config-repair.tsx';
import {
  adviceGroups,
  type CheckList,
  checkList,
  type Gauge,
  heldBars,
  hostRoom,
  scopeLimits,
} from './health-measures.ts';
import { Listing } from './listing.tsx';
import {
  type Answered,
  dataOf,
  Failed,
  LoginSaid,
  Pending,
  refusalOf,
  type Renewed,
  Shown,
  useAnswer,
  useKeptNote,
  useOnceTrue,
} from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { RoomLine } from './room-line.tsx';
import { RowAction } from './row-action.tsx';
import { checkFix } from './row-actions.ts';
import { Section } from './section.tsx';
import { Tiles } from './tiles.tsx';
import { Uptime } from './uptime.tsx';
import { UsageLines } from './usage-lines.tsx';
import { WatcherActions } from './watcher-actions.tsx';
import { LastPoll, WatcherState } from './watcher-state.tsx';
import { dayText } from './task-format.ts';

type Schemas = components['schemas'];
// A check of cedarloom doctor or cedarloom health: its row key, its id, its name, its status and what it found.
type Check = { key: string; id: string; name: string; status: string; detail: string };

const PLUGIN = 'https://cedarloom.github.io/cedarloom/';

const cliChecks = ({ checks }: Schemas['SetupChecks']): Check[] =>
  checks.map(({ id, status, text: detail }) => ({ key: id, id, name: checkName(id), status, detail }));

const HEALTH_STATUS: Record<string, string> = { ok: 'pass', unknown: 'skipped' };

// The checks of cedarloom health: a passed one reads ok, one it could not read unknown; its fix or else the command to look further follows its reading.
const healthChecks = ({ checks }: Schemas['HealthReport']): Check[] =>
  checks.map(({ id, status, value, threshold, fix, command }) => ({
    key: `health ${id}`,
    id,
    name: checkName(id),
    status: HEALTH_STATUS[status] ?? status,
    detail: text('ui.health.reading', { value: String(value), threshold: String(threshold), next: fix ?? command }),
  }));

// The checks of cedarloom doctor and cedarloom health, of the reads that answered; null while none did.
const checksOf = (
  cli: Schemas['SetupChecks'] | null,
  health: Schemas['HealthReport'] | null,
): CheckList<Check> | null =>
  cli === null && health === null
    ? null
    : checkList([...(cli === null ? [] : cliChecks(cli)), ...(health === null ? [] : healthChecks(health))]);

// The checks a cleanup answers.
const CLEANABLE = new Set(['disk', 'leftovers']);

// Opens the list of the cleanup, which stands above the sections, so it stays as a check moves between them.
const CleanContext = createContext<() => void>(() => undefined);

const CleanOffer = ({ client, children }: { client: Api; children: ReactNode }): ReactNode => {
  const [cleaning, setCleaning] = useState(false);
  return (
    <CleanContext value={() => setCleaning(true)}>
      {children}
      {cleaning && <CleanUp client={client} onClose={() => setCleaning(false)} />}
    </CleanContext>
  );
};

const CheckAction = ({ check: { key, id, status, detail }, client }: { check: Check; client: Api }): ReactNode => {
  const links = useLinks();
  const readOnly = useReadOnly();
  const clean = use(CleanContext);
  const action = <RowAction client={client} fix={checkFix({ id: key, status, detail }, links)} />;
  if (readOnly || !CLEANABLE.has(id)) return action;
  return (
    <Group gap="xs">
      {action}
      <Button size="compact-sm" variant="default" onClick={clean}>
        {text('ui.clean.title')}
      </Button>
    </Group>
  );
};

const checkRows = (checks: readonly Check[], client: Api): [string, ...ReactNode[]][] =>
  checks.map((check) => [
    check.key,
    check.name,
    <StatusBadge kind="doctor" status={check.status}>
      {text('ui.doctor.status', { status: check.status })}
    </StatusBadge>,
    check.detail,
    <CheckAction check={check} client={client} />,
  ]);

// The advice, which stops no work: one line for the same advice in several projects, which names them.
const Advice = ({ checks, client }: { checks: readonly Check[]; client: Api }): ReactNode => {
  const links = useLinks();
  const groups = adviceGroups(checks.filter(({ status }) => status === 'warn' || status === 'advice'));
  if (groups.length === 0) return null;
  return (
    <Section title={text('ui.health.section', { section: 'advice' })}>
      <Listing
        columns={['check', 'detail', 'action']}
        rows={groups.flatMap(([first, ...others]): [string, ...ReactNode[]][] => {
          if (first === undefined) return [];
          const { key, id, name, status, detail } = first;
          if (others.length === 0)
            // Two checks of one id differ in what they found.
            return [
              [
                `${key} ${detail}`,
                name,
                detail,
                <RowAction client={client} fix={checkFix({ id: key, status, detail }, links)} />,
              ],
            ];
          const projects = [first, ...others].map((check) => check.id.split(':')[1]);
          return [[key, checkName(id, projects.length), projects.join(', '), null]];
        })}
      />
    </Section>
  );
};

// A tile without its value: a loader while its read is pending, a dash once it failed, which its section explains.
const unanswered = (pending: boolean): ReactNode =>
  pending ? <Loader size="sm" role="status" aria-label={text('ui.loading')} /> : '-';

const tileOf = <T,>(answered: Answered<T>, value: (data: T) => ReactNode): ReactNode => {
  const data = dataOf(answered);
  return data === null ? unanswered(answered === null) : value(data);
};

// Without a poll, only the runs tell a stopped watcher from one that never ran, so it waits for them.
const WatcherTile = ({
  running,
  pid,
  polled,
  history,
}: Schemas['WatcherOverview']['health'] & { history: Answered<WatcherRuns> }): ReactNode => {
  if (!running && polled === null && history === null) return unanswered(true);
  const runs = dataOf(history)?.runs;
  return <WatcherState running={running} pid={pid} never={!running && runs !== undefined && neverRan(polled, runs)} />;
};

const watcherActions = (client: Api, watched: Schemas['WatcherOverview']): ReactNode => (
  <WatcherActions
    client={client}
    running={watched.health.running}
    // A job a person took runs no worker of the watcher, so a stop leaves it.
    workers={watched.inProgress.filter(({ status }) => status !== 'taken').length}
  />
);

// The watcher, its last poll, and how many checks pass with the failed and warning ones counted below.
const HealthTiles = ({
  client,
  overview,
  checks,
  pending,
}: {
  client: Api;
  overview: Answered<Schemas['WatcherOverview']>;
  checks: CheckList<Check> | null;
  pending: boolean;
}): ReactNode => {
  const kept = useKeptNote(overview);
  // The runs the top bar read, without a request of its own.
  const history = useAnswer<WatcherRuns>(['runs'], null).answered;
  const watched = dataOf(overview);
  const provider = watched?.health.sessionProvider;
  const count = (status: string): number => checks?.problems.filter((check) => check.status === status).length ?? 0;
  return (
    <Tiles
      tiles={[
        {
          name: text('ui.overview.health', { item: 'watcher' }),
          value: tileOf(overview, ({ health }) => <WatcherTile {...health} history={history} />),
          ...(provider !== undefined && { detail: text('ui.health.session', { provider }) }),
          ...(watched !== null && { actions: watcherActions(client, watched) }),
        },
        {
          name: text('ui.overview.health', { item: 'polled' }),
          value: tileOf(overview, ({ health: { polled } }) => <LastPoll polled={polled} />),
          ...(kept !== null && { detail: kept }),
        },
        {
          name: text('ui.overview.health', { item: 'checks' }),
          value:
            checks === null || pending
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

// The one sentence the view opens with. That CedarLoom works needs both check reads; a failure shows at once.
const Verdict = ({
  checks,
  read,
  pending,
}: {
  checks: CheckList<Check> | null;
  read: boolean;
  pending: boolean;
}): ReactNode => {
  const count = (status: string): number => checks?.problems.filter((check) => check.status === status).length ?? 0;
  const failed = count('fail');
  const unread = pending ? '\u00a0' : text('ui.health.unread');
  return (
    // The basis keeps Check again in one place on a phone while the sentence is still being read.
    <Text fw={600} size="lg" flex="1 1 20rem">
      {failed === 0 && !read ? unread : text('ui.health.verdict', { failed, warned: count('warn') })}
    </Text>
  );
};

// A count against its cap: a meter where the cap is a number, else the count and the cap in words.
const GaugeCell = ({ scope, cap: kind, gauge }: { scope: string; cap: 'workers' | 'pulls'; gauge: Gauge }) => {
  const { used, cap } = gauge;
  const value = text('ui.health.cap', { used, cap });
  if (typeof cap !== 'number') return value;
  return (
    <Group gap="xs" wrap="nowrap">
      <CapBar used={used} cap={cap} label={text('ui.health.meter', { scope, cap: kind })} value={value} />
      <Text size="sm">{value}</Text>
    </Group>
  );
};

const Room = ({ overview }: { overview: Schemas['WatcherOverview'] }): ReactNode => {
  const room = hostRoom(overview);
  return room === null ? null : <RoomLine room={room} />;
};

const Limits = ({ overview }: { overview: Schemas['WatcherOverview'] }): ReactNode => (
  <Listing
    columns={['scope', 'workers', 'open_pulls']}
    empty={text('ui.health.empty', { list: 'limits' })}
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
          empty={text('ui.health.empty', { list: 'actions' })}
          rows={(actions?.days ?? [])
            .slice(0, 14)
            .flatMap(({ day, counts }) =>
              Object.entries(counts).map(([action, count]) => [
                `${day} ${action}`,
                dayText(day),
                action,
                String(count),
              ]),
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
          empty={text('ui.health.empty', { list: 'held' })}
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

// Every check but the failed ones, which stand above: the warning and skipped ones, then the passed ones and the advice.
const AllChecks = ({ checks: { shown, quiet }, client }: { checks: CheckList<Check>; client: Api }): ReactNode => {
  return (
    <Section title={text('ui.health.section', { section: 'checks' })}>
      <Listing
        columns={['check', 'status', 'detail', 'action']}
        empty={text('ui.health.empty', { list: 'checks' })}
        rows={checkRows([...shown.filter(({ status }) => status !== 'fail'), ...quiet], client)}
      />
    </Section>
  );
};

// Runs cedarloom doctor now, as the server keeps its checks for hours, and shows both check reads anew.
const CheckAgain = ({ client, refresh }: { client: Api; refresh: () => void }): ReactNode => {
  const running = useRequest(async () => accepted(await client.POST('/api/setup/again')));
  return (
    <Group gap="sm">
      {running.error !== null && (
        <Text size="sm" c="var(--cl-danger-text)" role="alert">
          {running.error}
        </Text>
      )}
      <Button
        size="compact-sm"
        variant="default"
        // Not `loading`, which disables the button and so drops the focus.
        aria-busy={running.sending}
        aria-disabled={running.sending}
        {...(running.sending ? { 'data-disabled': true } : { onClick: () => void running.send().then(refresh) })}
      >
        {text('ui.health.again')}
      </Button>
    </Group>
  );
};

type Read<T> = { answered: Answered<T>; again: () => void };

// Each check read's loader, or why it failed; the checks of those that answered show with the rest.
const CheckReads = ({
  setup,
  health,
}: {
  setup: Read<Schemas['SetupChecks']>;
  health: Read<Schemas['HealthReport']>;
}): ReactNode => (
  <>
    <Shown {...setup} reads="checks">
      {() => null}
    </Shown>
    <Shown {...health} reads="checks">
      {() => null}
    </Shown>
  </>
);

// The failed checks of the reads that answered; nothing where none failed.
const Problems = ({
  setup,
  health,
  failed,
  client,
}: {
  setup: Read<Schemas['SetupChecks']>;
  health: Read<Schemas['HealthReport']>;
  failed: readonly Check[];
  client: Api;
}): ReactNode => {
  return (
    <>
      <CheckReads setup={setup} health={health} />
      {failed.length > 0 && (
        <Section title={text('ui.health.section', { section: 'problems' })}>
          <Listing columns={['check', 'status', 'detail', 'action']} rows={checkRows(failed, client)} />
          {failed.some(({ id }) => id === 'config') && <ConfigRepair client={client} />}
        </Section>
      )}
    </>
  );
};

// What stands below the failed checks. How many rows those take is unknown until they are read, so it waits for them.
const Details = ({
  client,
  overview,
  checks,
  pending,
  flow,
}: {
  client: Api;
  overview: Renewed<Schemas['WatcherOverview']>;
  checks: CheckList<Check> | null;
  pending: boolean;
  flow: Renewed<Schemas['Flow']>;
}): ReactNode => {
  const read = useOnceTrue(!pending && overview.answered !== null);
  if (!read) return pending ? null : <Pending reads="pulls" />;
  return (
    <>
      {checks !== null && <Advice checks={[...checks.problems, ...checks.quiet]} client={client} />}
      <HealthTiles client={client} overview={overview.answered} checks={checks} pending={pending} />
      <Section title={text('ui.health.section', { section: 'limits' })}>
        <Shown {...overview} reads="pulls">
          {(watched) => (
            <WithFindings findings={watched.findings}>
              <Room overview={watched} />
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
      <ExportReport client={client} />
      <Text>
        {text('ui.doctor.plugin')} <Anchor href={PLUGIN}>{PLUGIN}</Anchor>
      </Text>
    </>
  );
};

/**
 * The watcher's health: one sentence on whether CedarLoom works, with Check again; the failed checks, then the advice; tiles of the
 * watcher, its last poll and the checks that pass; each scope's limits as meters against their caps from `cedarloom overview`; the watcher's runs of the last 7 days and
 * each account's usage against its lines; the held starts of the last 7 days by the class of their reason; the guard's action counts per day from `cedarloom overview`; then every check that did not fail, the anonymous report to save, and where the cedarloom plugin lives.
 * The checks are those of `cedarloom doctor` and `cedarloom health`, the failed ones shown as each answers. What stands below them waits for both and the overview.
 * The watcher's tile offers its restart and stop, the checks of the disk and the leftovers a cleanup; a read-only app neither.
 * A missing login shows once: as the failed login check, else as one step above the rest.
 */
export const Health = ({ client }: { client: Api }): ReactNode => {
  const overview = useAnswer(['overview'], () => client.GET('/api/overview'));
  const setup = useAnswer(['setup'], () => client.GET('/api/setup'));
  const healthRead = useAnswer(['health'], () => client.GET('/api/health'));
  const flow = useAnswer(['metrics', { since: '7d' }], () =>
    client.GET('/api/metrics', { params: { query: { since: '7d' } } }),
  );
  const cli = dataOf(setup.answered);
  const health = dataOf(healthRead.answered);
  const checks = checksOf(cli, health);
  const failed = checks?.problems.filter(({ status }) => status === 'fail') ?? [];
  const pending = setup.answered === null || healthRead.answered === null;
  const reads = [overview, setup, healthRead, flow];
  const missing = [
    ...reads.map(({ answered }) => refusalOf(answered)),
    ...(dataOf(overview.answered)?.findings ?? []),
  ].find((one) => one?.code === 'login.missing');
  const checked = failed.some(({ id }) => id === 'login');
  const refresh = (): void => {
    for (const read of reads) read.refresh();
  };
  return (
    <Stack gap="xl">
      <Group justify="space-between" gap="sm">
        <Verdict checks={checks} read={cli !== null && health !== null} pending={pending} />
        <CheckAgain
          client={client}
          refresh={() => {
            setup.refresh();
            healthRead.refresh();
          }}
        />
      </Group>
      {missing && !checked && (
        <Failed
          message={text('login.missing', missing.params)}
          refusal={{ code: 'login.missing', params: missing.params }}
          again={refresh}
          focus={false}
        />
      )}
      <LoginSaid value={checked || missing !== undefined}>
        <CleanOffer client={client}>
          <Problems setup={setup} health={healthRead} failed={failed} client={client} />
          <Details client={client} overview={overview} checks={checks} pending={pending} flow={flow} />
        </CleanOffer>
      </LoginSaid>
    </Stack>
  );
};
