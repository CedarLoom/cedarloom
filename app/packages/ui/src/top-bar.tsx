import './top-bar.css';
import type { SetupChecks, WatcherRuns } from '@cedarloom/core';
import { Anchor, Drawer, Group, Loader, Stack, Text, Tooltip, VisuallyHidden } from '@mantine/core';
import { Link, useLocation } from '@tanstack/react-router';
import { Bell, Search } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { AttentionFailures, GroupChips, Problems, useAttention, useAttentionCount } from './attention.tsx';
import { BypassBanner } from './bypass-banner.tsx';
import { CountBadge } from './count-badge.tsx';
import { detectOs } from './github-page.ts';
import { type CheckList, checkList } from './health-measures.ts';
import { inboxRows, ownerRepoGroups } from './inbox-rows.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { OwnerRepoList } from './owner-list.tsx';
import { clockText } from './task-format.ts';
import { useUsage } from './usage-lines.tsx';
import { type VendorUsage, vendorUsage } from './vendor-usage.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { endOf } from './watcher-end.ts';
import { LastPoll, watcherText } from './watcher-state.tsx';
import { useNow, When } from './when.tsx';

// The overview and the watcher's runs change with its poll, at least a minute apart.
const REFRESH_MS = 60_000;

// The agents whose best account shows its use in numbers; the others show whether they may run.
const IN_NUMBERS = new Set(['claude']);

// Tooltips show on keyboard focus as on hover.
const FOCUS_TOO = { hover: true, focus: true, touch: false };

/** Current watcher state label for the top bar and bug reports without any private details. */
type WatcherLight = 'running' | 'paused' | 'failing' | 'stopped';

const TONE: Record<WatcherLight, string> = { running: 'ok', paused: 'warn', failing: 'warn', stopped: 'bad' };

// One line of a tooltip: what it names and its value.
const Line = ({ item, children }: { item: string; children: ReactNode }): ReactNode => (
  <Text size="xs" component="div">
    {text('ui.overview.health', { item })}: {children}
  </Text>
);

type Watched = components['schemas']['WatcherOverview'];
type Health = Watched['health'];

/** Stopped, paused while every watched repository is, failing while a check fails or warns, else running. */
const watcherLightOf = (running: boolean, repos: readonly { paused: boolean }[], failing: number): WatcherLight => {
  if (!running) return 'stopped';
  if (repos.length > 0 && repos.every(({ paused }) => paused)) return 'paused';
  return failing > 0 ? 'failing' : 'running';
};

/** Reads the cached watcher state for sidebar and command-palette bug reports without issuing extra requests. */
export const useWatcherState = (watched: WatchedRepos): WatcherLight | 'unknown' => {
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const setup = dataOf(useAnswer<SetupChecks>(['setup'], null).answered);
  if (runs === null) return 'unknown';
  const repos = dataOf(watched.answered)?.repos ?? [];
  const failing = setup === null ? 0 : checkList(setup.checks).problems.length;
  return watcherLightOf(runs.running, repos, failing);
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

/** The watcher's state from its local status; the overview and the doctor's checks show as a view's read left them. */
const WatcherHint = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const runs = dataOf(useAnswer(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS).answered);
  const overview = dataOf(useAnswer<Watched>(['overview'], null).answered);
  const setup = dataOf(useAnswer<SetupChecks>(['setup'], null).answered);
  const repos = dataOf(watched.answered)?.repos ?? [];
  if (runs === null) return <span className="top-watcher" />;
  const checks = setup === null ? null : checkList(setup.checks);
  const details = <WatcherDetails runs={runs} health={overview?.health ?? null} checks={checks} />;
  const light = watcherLightOf(runs.running, repos, checks?.problems.length ?? 0);
  return (
    <Tooltip label={details} multiline w={320} position="bottom-start" events={FOCUS_TOO}>
      <Link to="/" hash="overview-watcher" className="top-watcher" data-tone={TONE[light]}>
        <span className="top-dot" aria-hidden />
        <span className="top-label">{text('ui.top.watcher', { light })}</span>
        <VisuallyHidden>{details}</VisuallyHidden>
      </Link>
    </Tooltip>
  );
};

// The free state's argument: no while the agent may run, near close to a line, else its reset time, or limited
// without one.
const untilOf = (tone: VendorUsage['tone'], until: string | null, now: number): string => {
  if (tone !== 'limited') return tone === 'ok' ? 'no' : 'near';
  return until === null ? 'limited' : clockText(until, now);
};

/** Each agent's usage gauge; its tooltip lists every account. */
const UsageGauges = ({ client }: { client: Api }): ReactNode => {
  const now = useNow();
  const usage = dataOf(useUsage(client).answered);
  const thresholds = dataOf(useAnswer(['thresholds'], () => client.GET('/api/thresholds')).answered);
  if (usage === null || thresholds === null) return null;
  return vendorUsage(usage, thresholds.usageNearPoints, now).map(({ agent, best, tone, until, accounts }) => {
    // Agent names are proper nouns in every language.
    const name = `${agent.charAt(0).toUpperCase()}${agent.slice(1)}`;
    const shown = IN_NUMBERS.has(agent)
      ? text('ui.top.usage', { name, five: best.fiveHour.pct, week: best.sevenDay.pct })
      : text('ui.top.free', { name, until: untilOf(tone, until, now) });
    const lines = accounts.flatMap(({ account, fiveHour, sevenDay }) =>
      (['fiveHour', 'sevenDay'] as const).map((window) => {
        const { pct, line } = window === 'fiveHour' ? fiveHour : sevenDay;
        return `${text('ui.usage.meter', { agent, account, window })}: ${text('ui.usage.value', { pct, line })}`;
      }),
    );
    const details = (
      <Stack gap={2}>
        {lines.map((line) => (
          <Text key={line} size="xs">
            {line}
          </Text>
        ))}
      </Stack>
    );
    return (
      <Tooltip key={agent} label={details} multiline w={300} position="bottom-end" events={FOCUS_TOO}>
        <Link
          to="/cost"
          search={{ tab: 'usage' }}
          className="top-usage"
          data-tone={{ ok: 'ok', near: 'warn', limited: 'bad' }[tone]}
        >
          {shown}
          <VisuallyHidden>{details}</VisuallyHidden>
        </Link>
      </Tooltip>
    );
  });
};

// The Inbox at a glance: summary and Open inbox, problem cards, group tiles, repositories by owner, failed reads last.
const QuickView = ({ client, picked }: { client: Api; picked: () => void }): ReactNode => {
  const { answers, reads, layout, verdict } = useAttention(client, true);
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
        {settled && layout.problems.length > 0 && <Problems items={layout.problems} reads={reads} client={client} />}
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

/** The bar above every view: the watcher's state, ownerAsk bypass, command palette trigger, usage and bell. */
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
    <BypassBanner client={client} />
    <div className="top-usages">
      <UsageGauges client={client} />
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
