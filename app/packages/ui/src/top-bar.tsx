import './top-bar.css';
import type { AccountsReport, AttentionThresholds, SetupChecks, UsageShows, WatcherRuns } from '@cedarloom/core';
import { Anchor, Drawer, Group, Loader, Stack, Text, VisuallyHidden } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { Bell, Play, Search } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { accountText, noWindows } from './account-text.ts';
import type { Api } from './api.ts';
import { AttentionFailures, GroupChips, Problems, useAttention, useAttentionCount } from './attention.tsx';
import { NeverBanner } from './never-banner.tsx';
import { CountBadge } from './count-badge.tsx';
import { detectOs } from './github-page.ts';
import { type CheckList, checkList } from './health-measures.ts';
import { inboxRows, ownerRepoGroups } from './inbox-rows.ts';
import { dataOf, failureOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerRepoList } from './owner-list.tsx';
import { clockText } from './task-format.ts';
import { TopChip } from './top-chip.tsx';
import { type ShownVendor, USAGE_TONE, UsageCard } from './usage-card.tsx';
import { useAccounts } from './use-accounts.ts';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { type VendorUsage, vendorUsage } from './vendor-usage.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { endOf } from './watcher-end.ts';
import { type LightReads, TONE, type WatcherLight, watcherLightOf } from './watcher-light.ts';
import { LastPoll, watcherText } from './watcher-state.tsx';
import { useNow, When } from './when.tsx';
import { accepted, useRequest } from './request.ts';

// The overview and the watcher's runs change with its poll, at least a minute apart.
const REFRESH_MS = 60_000;

// The agents whose best account shows its use in numbers; the others show whether they may run.
const IN_NUMBERS = new Set(['claude']);

// One line of a tooltip: what it names and its value.
const Line = ({ item, children }: { item: string; children: ReactNode }): ReactNode => (
  <Text size="xs" component="div">
    {text('ui.overview.health', { item })}: {children}
  </Text>
);

type Watched = components['schemas']['WatcherOverview'];
type Health = Watched['health'];

// The setup checks a view read, without a request of its own.
const useChecks = (): CheckList<SetupChecks['checks'][number]> | null => {
  const setup = dataOf(useAnswer<SetupChecks>(['setup'], null).answered);
  return setup === null ? null : checkList(setup.checks);
};

// The overview's health a view read, with when it was read.
const useHealth = (): { health: Health | null; read: number } => ({
  health: dataOf(useAnswer<Watched>(['overview'], null).answered)?.health ?? null,
  read: useQueryClient().getQueryState(['overview'])?.dataUpdatedAt ?? 0,
});

// The reads views left beside the runs, without requests of their own.
const useLightReads = (watched: WatchedRepos, checks: CheckList<unknown> | null, now: number): LightReads => {
  const { health, read } = useHealth();
  const staleMinutes = dataOf(useAnswer<AttentionThresholds>(['thresholds'], null).answered)?.stalePollMinutes ?? null;
  const failing = checks?.problems.length ?? 0;
  return { repos: dataOf(watched.answered)?.repos ?? [], failing, health, read, staleMinutes, now };
};

/** The watcher's light from the cached reads, for bug reports, without issuing extra requests; unknown before its first read. */
export const useWatcherState = (watched: WatchedRepos): WatcherLight | 'unknown' => {
  const answered = useAnswer<WatcherRuns>(['runs'], null).answered;
  const reads = useLightReads(watched, useChecks(), Date.now());
  return watcherLightOf(answered, reads) ?? 'unknown';
};

// The last end as its time and reason in the tooltip's own color, which the card's red would lose contrast against.
const EndLine = ({ line }: { line: string }): ReactNode => {
  const end = endOf(line);
  return end === null ? (
    line
  ) : (
    <>
      <When time={end.time} />
      {end.reason === '' ? '' : `, ${end.reason}`}
    </>
  );
};

// The health Home's watcher card shows, with the names of the checks that failed or warned; the overview's part once
// a view read it.
const WatcherDetails = ({
  runs,
  health,
  checks,
}: {
  runs: WatcherRuns;
  health: Health | null;
  checks: CheckList<SetupChecks['checks'][number]> | null;
}): ReactNode => (
  <Stack gap={2}>
    <Line item="watcher">{watcherText(runs.running, health?.pid ?? null)}</Line>
    {runs.running && runs.started !== null && (
      <Line item="since">
        <When time={runs.started} />
      </Line>
    )}
    {health !== null && (
      <>
        <Line item="polled">
          <LastPoll polled={health.polled} />
        </Line>
        <Line item="session">{health.sessionProvider}</Line>
        <Line item="workers">{String(health.maxWorkers)}</Line>
      </>
    )}
    {checks !== null && (
      <Line item="checks">
        {text('ui.home.checks', { passed: checks.passed, total: checks.ran })}
        {checks.problems.map(({ id }) => ` · ${id}`).join('')}
      </Line>
    )}
    {health?.ended != null && (
      <Line item="ended">
        <EndLine line={health.ended} />
      </Line>
    )}
  </Stack>
);

// The tooltip of a watcher the command could read: why a start failed, then its details.
const WatcherTip = ({
  runs,
  health,
  checks,
  failed,
}: {
  runs: WatcherRuns | null;
  health: Health | null;
  checks: CheckList<SetupChecks['checks'][number]> | null;
  failed: string | null;
}): ReactNode => (
  <Stack gap={2}>
    {failed !== null && <Text size="xs">{failed}</Text>}
    {runs !== null && <WatcherDetails runs={runs} health={health} checks={checks} />}
  </Stack>
);

// Starts the watcher and reads its runs again; the refusal of a start that failed.
const useStart = (client: Api): { sending: boolean; failed: string | null; start: () => void } => {
  const queries = useQueryClient();
  const starting = useRequest(async () => {
    const done = await client.POST('/api/fix', { body: { kind: 'watcher-start' } });
    await queries.invalidateQueries({ queryKey: ['runs'] });
    return accepted(done).output;
  });
  return { sending: starting.sending, failed: starting.error, start: () => void starting.send() };
};

/**
 * The watcher's light as a chip, with a Start button while it is stopped or crashed, in a slot of fixed width so no state
 * moves what follows; a crashed watcher links to its logs. A live line says each new state, politely.
 */
const WatcherHint = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const { answered } = useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS);
  const runs = dataOf(answered);
  const checks = useChecks();
  const reads = useLightReads(watched, checks, useNow());
  const { sending, failed, start } = useStart(client);
  const light = sending ? 'starting' : watcherLightOf(answered, reads);
  const said = light === null ? '' : text('ui.top.watcher', { light });
  const tip = failureOf(answered) ?? <WatcherTip runs={runs} health={reads.health} checks={checks} failed={failed} />;
  return (
    <div className="top-watcher">
      {light !== null && (
        <TopChip
          tone={TONE[light]}
          mark={<span className="top-dot" aria-hidden />}
          label={said}
          tip={tip}
          link={
            light === 'crashed' ? { to: '/health', search: { tab: 'logs' } } : { to: '/', hash: 'overview-watcher' }
          }
        >
          <VisuallyHidden>{tip}</VisuallyHidden>
        </TopChip>
      )}
      {(light === 'stopped' || light === 'crashed') && (
        <button type="button" className="top-start" aria-label={text('ui.fix.cli', { label: 'start' })} onClick={start}>
          <Play size={12} aria-hidden />
          <span className="top-label">{text('ui.top.start')}</span>
        </button>
      )}
      <VisuallyHidden aria-live="polite">{failed === null ? said : `${said}. ${failed}`}</VisuallyHidden>
    </div>
  );
};

// Agent names are proper nouns in every language.
const nameOf = (agent: string): string => `${agent.charAt(0).toUpperCase()}${agent.slice(1)}`;

// The free state's argument: no while the agent may run, near close to a line, its reset time, limited without one, keys
// where every account pays per use, or unknown without a reading.
const untilOf = ({ tone, until, accounts }: VendorUsage, now: number): string => {
  if (tone === 'unknown') return accounts.some(({ kind }) => kind === 'api-key') ? 'keys' : 'unknown';
  if (tone !== 'limited') return tone === 'ok' ? 'no' : 'near';
  return until === null ? 'limited' : clockText(until, now);
};

// Agents by their tone, the most constrained first, those without a reading last.
const RANK: Record<VendorUsage['tone'], number> = { limited: 0, near: 1, ok: 2, unknown: 3 };

// Each agent of the user config with its state.
const shownVendors = (usage: AccountsReport, nearPoints: number, now: number): ShownVendor[] =>
  vendorUsage(usage, nearPoints, now).map((vendor) =>
    Object.assign(vendor, {
      state: text('ui.top.free', { name: nameOf(vendor.agent), until: untilOf(vendor, now) }),
    }),
  );

// What a screen reader hears of an agent: its state, then each account's windows, or why there are none.
const spoken = ({ agent, state, why, accounts }: ShownVendor, shows: UsageShows): string[] => [
  why === null ? state : `${state}: ${why}`,
  ...accounts.flatMap((usage) => {
    const account = accountText(usage);
    if (usage.windows.length === 0) return [`${text('ui.usage.series', { agent, account })}: ${noWindows(usage)}`];
    return usage.windows.map(({ window, pct, line }) => {
      const value = text('ui.usage.value', { use: usageText(pct, shows), line: usageText(line, shows, 1) });
      return `${text('ui.usage.meter', { agent, account, window })}: ${value}`;
    });
  }),
];

/**
 * One usage chip of a fixed width for every agent: the most constrained agent, the first on a tie; its tooltip holds a
 * section per agent, and screen readers hear each agent's state and its accounts' use.
 */
const UsageGauge = ({ client }: { client: Api }): ReactNode => {
  const now = useNow();
  const shows = useUsageShows();
  const usage = dataOf(useAccounts(client).answered);
  const thresholds = dataOf(useAnswer(['thresholds'], () => client.GET('/api/thresholds')).answered);
  const vendors = usage === null || thresholds === null ? [] : shownVendors(usage, thresholds.usageNearPoints, now);
  const shown = vendors.toSorted((a, b) => RANK[a.tone] - RANK[b.tone])[0];
  if (shown === undefined) return <span className="top-usage" aria-hidden />;
  const { agent, best, tone, state } = shown;
  const uses = best?.windows.map(
    ({ window, pct }) => `${text('ui.usage.window', { window })} ${usageText(pct, shows)}`,
  );
  return (
    <TopChip
      tone={USAGE_TONE[tone]}
      label={uses !== undefined && IN_NUMBERS.has(agent) ? `${nameOf(agent)} ${uses.join(' · ')}` : state}
      tip={<UsageCard vendors={vendors} />}
      tipWidth={560}
      position="bottom-end"
      tipClass="usage-card"
      interactive
      link={{ to: '/cost', search: { tab: 'usage' } }}
      className="top-usage"
    >
      <VisuallyHidden>
        {vendors
          .flatMap((vendor) => spoken(vendor, shows))
          .map((line) => (
            <span key={line}>{`${line}. `}</span>
          ))}
      </VisuallyHidden>
    </TopChip>
  );
};

// The Inbox at a glance: summary and Open inbox, problem cards, group tiles, repositories by owner, failed reads last.
const QuickView = ({ client, picked }: { client: Api; picked: () => void }): ReactNode => {
  const attention = useAttention(client, true);
  const { answers, reads, layout, verdict } = attention;
  // Shown once every read answered and kept through a Try again, so nothing moves in while the drawer loads.
  const [settled, setSettled] = useState(false);
  if (verdict !== null && !settled) setSettled(true);
  const owners = ownerRepoGroups(inboxRows(layout, reads));
  return (
    // Bubble-phase handler lets internal Link navigate before closing; external links and fold buttons keep drawer open.
    <div
      className="glance"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('a:not([target="_blank"])') !== null) picked();
      }}
    >
      <Stack gap="md">
        <Group justify="space-between" wrap="nowrap" gap="sm" className="glance-summary">
          {verdict === null ? (
            <Loader size="xs" role="status" aria-label={text('ui.loading')} />
          ) : (
            <Text size="sm" c="dimmed">
              {text(verdict.code, verdict.params)}
            </Text>
          )}
          <Anchor size="sm" className="glance-open" renderRoot={(props) => <Link to="/inbox" {...props} />}>
            {text('ui.inbox.open')}
          </Anchor>
        </Group>
        {settled && layout.problems.length > 0 && (
          <Problems items={layout.problems} attention={attention} client={client} />
        )}
        {settled && layout.groups.length > 0 && <GroupChips groups={layout.groups} />}
        {settled && <OwnerRepoList owners={owners} />}
        <AttentionFailures answers={answers} />
      </Stack>
    </div>
  );
};

// The bell with the count of what waits for the owner, which opens the Inbox at a glance; a manual close returns focus
// to the bell, while a link closes it without stealing focus from main. A live line says each new count as a poll changes it.
const BellDrawer = ({ client }: { client: Api }): ReactNode => {
  const { count, complete } = useAttentionCount(client);
  const said = text('ui.top.bell', { count, complete: String(complete) });
  const [opened, setOpened] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const href = useLocation({ select: (location) => location.href });
  useEffect(() => setOpened(false), [href]);
  return (
    <>
      <button
        ref={bell}
        type="button"
        className="top-bell"
        aria-label={said}
        aria-haspopup="dialog"
        aria-expanded={opened}
        onClick={() => setOpened(true)}
      >
        <Bell size={18} aria-hidden />
        <CountBadge count={count} decorative />
      </button>
      <VisuallyHidden aria-live="polite">{said}</VisuallyHidden>
      <Drawer
        opened={opened}
        onClose={() => {
          setOpened(false);
          bell.current?.focus();
        }}
        position="right"
        returnFocus={false}
        classNames={{ content: 'bell-drawer' }}
        closeButtonProps={{ 'aria-label': text('ui.inbox.close') }}
        title={text('ui.view', { view: 'inbox' })}
      >
        {opened && (
          <QuickView
            client={client}
            picked={() => {
              setOpened(false);
              // Focus main after Mantine releases the drawer's modal focus trap.
              requestAnimationFrame(() => document.getElementById('main')?.focus());
            }}
          />
        )}
      </Drawer>
    </>
  );
};

/** The bar above every view: the watcher's state, needsHuman never, command palette trigger, usage and bell. */
export const TopBar = ({
  client,
  watched,
  paletteOpen,
  onOpenPalette,
}: {
  client: Api;
  watched: WatchedRepos;
  paletteOpen: boolean;
  onOpenPalette: () => void;
}): ReactNode => (
  <section className="top-bar" aria-label={text('ui.top')}>
    <WatcherHint client={client} watched={watched} />
    <NeverBanner client={client} />
    <div className="top-usages">
      <UsageGauge client={client} />
    </div>
    <button
      type="button"
      className="top-palette"
      aria-haspopup="dialog"
      aria-expanded={paletteOpen}
      onClick={onOpenPalette}
    >
      <Search size={15} aria-hidden />
      <span className="top-label">{text('ui.palette.trigger')}</span>
      <kbd className="top-kbd" aria-hidden="true">
        {text('ui.palette.shortcut', { os: detectOs() === 'macOS' ? 'mac' : 'other' })}
      </kbd>
    </button>
    <BellDrawer client={client} />
  </section>
);
