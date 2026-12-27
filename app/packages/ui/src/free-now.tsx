import './free-now.css';
import type { AccountUsage, Resources, WatcherRuns } from '@cedarloom/core';
import { Anchor, Button, Text, Title } from '@mantine/core';
import { Link, useLocation } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { accountText, noWindows } from './account-text.ts';
import type { Api } from './api.ts';
import { SidePane } from './frame.tsx';
import { type Asked, dataOf, failureOf, useAnswer } from './load.tsx';
import { useMediaQuery } from './media-query.ts';
import { text } from './message.ts';
import { useOverview } from './overview-read.ts';
import { type QueueRow, queueRows } from './queue-table.ts';
import { useInScope } from './repo-scope.tsx';
import { ItemLink, itemOf } from './starts.tsx';
import { percentText } from './task-format.ts';
import { useAccounts } from './use-accounts.ts';
import { Resets, UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { useWatcherLight, watcherWord } from './use-watcher.ts';
import { vendorUsage } from './vendor-usage.ts';
import type { WatchedRepos } from './watched-repos.ts';
import type { WatcherLight } from './watcher-light.ts';
import { useNow } from './when.tsx';

const REFRESH_MS = 60_000;
// From this width the column stands beside the page; below it "Free now" opens it.
const BESIDE = '(min-width: 85.375em)';
const NEXT = 5;

type Gate = NonNullable<Resources['gates']>[number];
const ORDER = ['cpu', 'memory', 'disk'] as const;

// What the column says about a resource's limit.
const limitKey = ({ state, by }: Gate): string => {
  if (state === 'hard') return 'hard';
  if (state === 'hold') return by === 'use' ? 'hold' : by;
  if (by === 'compressor') return 'compressed';
  return by === 'alone' ? 'alone' : 'ok';
};

// A part, and why a read it rests on failed.
const Part = ({
  title,
  asked,
  children,
}: {
  title: string;
  asked: readonly Asked<unknown>[];
  children: ReactNode;
}): ReactNode => (
  <section>
    <Title order={3} size="h5">
      {title}
    </Title>
    {[...new Set(asked.map(({ answered }) => failureOf(answered)))].map(
      (failure) =>
        failure !== null && (
          <Text key={failure} size="xs" c="var(--cl-danger-text)">
            {failure}
          </Text>
        ),
    )}
    {children}
  </section>
);

// How many agents run of how many may at once, and why no more do.
const Agents = ({ client }: { client: Api }): ReactNode => {
  const runsRead = useAnswer<WatcherRuns>(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS);
  const overviewRead = useAnswer(['overview'], () => client.GET('/api/overview'));
  const runs = dataOf(runsRead.answered);
  const overview = dataOf(overviewRead.answered);
  const host = runs?.running === true ? runs.scopes.find(({ name }) => name === 'host') : undefined;
  const line = (): string => {
    if (runs === null) return runsRead.answered === null ? text('ui.loading') : '–';
    if (host === undefined) return text('ui.free.stopped');
    const { workers, room } = host;
    const more = room == null ? null : room.limit - workers;
    if (more === null) return text('ui.top.now', { workers, waiting: 0 });
    return more > 0 ? text('ui.machine.room', { more }) : text('ui.top.why', { limitedBy: room?.limitedBy ?? '' });
  };
  // A cap of `auto` counts as the room the last start check found.
  const max = overview?.health.maxWorkers;
  const cap = typeof max === 'number' ? max : host?.room?.limit;
  return (
    <Part title={text('ui.free.agents')} asked={[runsRead, overviewRead]}>
      <Text size="sm" fw={600}>
        {host === undefined || cap === undefined ? '–' : text('ui.free.of', { running: host.workers, cap })}
      </Text>
      <Text size="sm" c="dimmed">
        {line()}
      </Text>
    </Part>
  );
};

const Computer = ({ client }: { client: Api }): ReactNode => {
  const asked = useAnswer(['resources'], () => client.GET('/api/resources'), REFRESH_MS);
  const read = dataOf(asked.answered);
  const gates = read?.gates ?? [];
  return (
    <Part title={text('ui.free.computer')} asked={[asked]}>
      <div className="free-loading">
        {asked.answered === null && text('ui.loading')}
        {ORDER.flatMap((id) => gates.filter((gate) => gate.id === id)).map((gate) => (
          <div key={gate.id}>
            <div className="free-row">
              <span>{text('ui.machine.gate', { id: gate.id })}</span>
              <meter max={100} value={100 - gate.percent} aria-label={text('ui.machine.gate', { id: gate.id })} />
              <b>{percentText(Math.max(0, 100 - gate.percent) / 100)}</b>
            </div>
            {gate.state !== 'ok' && (
              <Text size="xs">
                {text('ui.machine.limit', { state: limitKey(gate), limit: percentText(gate.limit / 100) })}
              </Text>
            )}
          </div>
        ))}
      </div>
      <Anchor renderRoot={(props) => <Link to="/health" search={{ tab: 'resources' }} {...props} />} size="sm">
        {text('ui.free.more', { of: 'computer' })}
      </Anchor>
    </Part>
  );
};

// An account by its window with the least left, of 5 hours and 7 days.
const AccountRow = ({ account }: { account: AccountUsage }): ReactNode => {
  const shows = useUsageShows();
  const { agent, windows } = account;
  const [tight] = windows.toSorted((a, b) => b.pct - a.pct);
  return (
    <div className="free-row">
      <span>{`${agent} ${accountText(account)}`}</span>
      {tight === undefined ? (
        <Text size="xs" c="dimmed" className="free-wide">
          {noWindows(account)}
        </Text>
      ) : (
        <>
          <UsageBar
            label={text('ui.usage.meter', { agent, account: accountText(account), window: tight.window })}
            meter={tight}
          />
          <b>{usageText(tight.pct, shows)}</b>
          <Text size="xs" c="dimmed" className="free-wide">
            <Resets at={tight.resetsAt} />
          </Text>
        </>
      )}
    </div>
  );
};

const Usage = ({ client }: { client: Api }): ReactNode => {
  const now = useNow();
  const shows = useUsageShows();
  const usageRead = useAccounts(client);
  const thresholdsRead = useAnswer(['thresholds'], () => client.GET('/api/thresholds'));
  const usage = dataOf(usageRead.answered);
  const thresholds = dataOf(thresholdsRead.answered);
  const vendors = usage === null || thresholds === null ? [] : vendorUsage(usage, thresholds.usageNearPoints, now);
  return (
    <Part title={text('ui.free.usage', { shows })} asked={[usageRead, thresholdsRead]}>
      {(usageRead.answered === null || thresholdsRead.answered === null) && (
        <div className="free-loading">{text('ui.loading')}</div>
      )}
      {vendors
        .flatMap(({ accounts }) => accounts)
        // An account switched off takes no start unless it is the active one.
        .filter(({ active, disabled }) => active || !disabled)
        .map((account) => (
          <AccountRow key={`${account.agent} ${accountText(account)}`} account={account} />
        ))}
      {usageRead.answered !== null && thresholdsRead.answered !== null && (
        <Anchor renderRoot={(props) => <Link to="/cost" search={{ tab: 'usage' }} {...props} />} size="sm">
          {text('ui.free.more', { of: 'usage' })}
        </Anchor>
      )}
    </Part>
  );
};

// Whether a ticket starts, or why not; "Starts now" only while the watcher polls and may start work.
const startText = (row: QueueRow, light: WatcherLight | null, runs: WatcherRuns | null): string => {
  if (runs?.running === false) return text('ui.free.stopped');
  if (row.state !== 'started') return text('ui.queue.state', { state: row.state.replaceAll('-', '_') });
  if (light === null) return text('ui.loading');
  return light === 'running' ? text('ui.free.now') : watcherWord(light, runs);
};

// The order is that of the last poll, so a ticket it started is left out once its task runs.
const Next = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => {
  const now = useNow();
  const inScope = useInScope();
  const queueRead = useAnswer(['queue'], () => client.GET('/api/queue'));
  const queue = dataOf(queueRead.answered);
  const running = dataOf(useOverview(client).answered)?.inProgress ?? [];
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const light = useWatcherLight(watched, now);
  const runsAlready = ({ repo, number }: QueueRow): boolean =>
    running.some((job) => job.repo === repo && job.numbers.some((one) => one === number));
  const rows = queueRows(queue?.starts ?? [], {}, now)
    .filter((row) => inScope(row.repo) && !(row.state === 'started' && runsAlready(row)))
    .slice(0, NEXT);
  return (
    <Part title={text('ui.free.next')} asked={[queueRead]}>
      <div className="free-starts">
        {queueRead.answered === null && (
          <Text size="sm" c="dimmed">
            {text('ui.loading')}
          </Text>
        )}
        {queue !== null && rows.length === 0 && (
          <Text size="sm" c="dimmed">
            {text('ui.empty')}
          </Text>
        )}
        {rows.length > 0 && (
          <ul className="free-next">
            {rows.map((row) => (
              <li key={`${row.issue ?? itemOf(row)} ${String(row.position)}`}>
                {row.issue === null ? <ItemLink item={itemOf(row)}>{row.title}</ItemLink> : <span>{row.title}</span>}
                <Text size="xs" c="dimmed" title={row.held ?? undefined}>
                  {startText(row, light, runs)}, {row.repo}
                </Text>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Anchor renderRoot={(props) => <Link to="/board" search={{ tab: 'queue' }} {...props} />} size="sm">
        {text('ui.free.more', { of: 'queue' })}
      </Anchor>
    </Part>
  );
};

interface FreeProps {
  client: Api;
  watched: WatchedRepos;
}

const FreeNow = ({ client, watched }: FreeProps): ReactNode => (
  <div className="free-parts">
    <Agents client={client} />
    <Computer client={client} />
    <Next client={client} watched={watched} />
    {/* Last, as only its height is not known before it is read. */}
    <Usage client={client} />
  </div>
);

// Whether the column stands beside the page. A flow needs the width for its drawing and its own panel, so there the button
// opens it.
const useBeside = (): boolean => {
  const wide = useMediaQuery(BESIDE);
  const flow = useLocation({ select: ({ pathname }) => pathname === '/flows' });
  return wide && !flow;
};

/** The side column at rest, on a wide window: what is free and what could start next. The Inbox has its card there. */
export const FreeColumn = ({ client, watched }: FreeProps): ReactNode => {
  const beside = useBeside();
  const inbox = useLocation({ select: ({ pathname }) => pathname === '/inbox' });
  if (!beside || inbox) return null;
  return (
    <aside className="free-column" aria-label={text('ui.free')}>
      <Title order={2} size="h4">
        {text('ui.free')}
      </Title>
      <FreeNow client={client} watched={watched} />
    </aside>
  );
};

/** Where the column does not stand beside the page, the button that opens it. */
export const FreeButton = ({ client, watched }: FreeProps): ReactNode => {
  const beside = useBeside();
  const [open, setOpen] = useState(false);
  if (beside) return null;
  return (
    <>
      <Button size="compact-sm" variant="default" className="top-free" onClick={() => setOpen(true)}>
        {text('ui.free')}
      </Button>
      {open && (
        <SidePane title={text('ui.free')} onClose={() => setOpen(false)} foot={null}>
          <FreeNow client={client} watched={watched} />
        </SidePane>
      )}
    </>
  );
};
