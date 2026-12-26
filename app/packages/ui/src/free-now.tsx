import './free-now.css';
import type { Resources, WatcherRuns } from '@cedarloom/core';
import { Anchor, Button, Text, Title } from '@mantine/core';
import { Link, useLocation } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { accountText, noWindows } from './account-text.ts';
import type { Api } from './api.ts';
import { SidePane } from './frame.tsx';
import { dataOf, useAnswer } from './load.tsx';
import { useMediaQuery } from './media-query.ts';
import { text } from './message.ts';
import { queueRows } from './queue-table.ts';
import { ItemLink, itemOf } from './starts.tsx';
import { percentText } from './task-format.ts';
import { useAccounts } from './use-accounts.ts';
import { Resets, UsageBar } from './usage-lines.tsx';
import { usageText, useUsageShows } from './usage-shows.tsx';
import { vendorUsage } from './vendor-usage.ts';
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

const Part = ({ title, children }: { title: string; children: ReactNode }): ReactNode => (
  <section>
    <Title order={3} size="h5">
      {title}
    </Title>
    {children}
  </section>
);

// How many agents run of how many may at once, and why no more do.
const Agents = ({ client }: { client: Api }): ReactNode => {
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS).answered);
  const overview = dataOf(useAnswer(['overview'], () => client.GET('/api/overview')).answered);
  const host = runs?.running === true ? runs.scopes.find(({ name }) => name === 'host') : undefined;
  const line = (): string => {
    if (runs === null) return text('ui.loading');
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
    <Part title={text('ui.free.agents')}>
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
  const read = dataOf(useAnswer(['resources'], () => client.GET('/api/resources'), REFRESH_MS).answered);
  const gates = read?.gates ?? [];
  return (
    <Part title={text('ui.free.computer')}>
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
      <Anchor renderRoot={(props) => <Link to="/health" search={{ tab: 'resources' }} {...props} />} size="sm">
        {text('ui.free.more', { of: 'computer' })}
      </Anchor>
    </Part>
  );
};

// Each account by its window with the least left, of 5 hours and 7 days.
const Usage = ({ client }: { client: Api }): ReactNode => {
  const now = useNow();
  const shows = useUsageShows();
  const usage = dataOf(useAccounts(client).answered);
  const thresholds = dataOf(useAnswer(['thresholds'], () => client.GET('/api/thresholds')).answered);
  const vendors = usage === null || thresholds === null ? [] : vendorUsage(usage, thresholds.usageNearPoints, now);
  return (
    <Part title={text('ui.free.usage', { shows })}>
      {vendors
        .flatMap(({ accounts }) => accounts)
        .map((account) => {
          const name = `${account.agent} ${accountText(account)}`;
          const [tight] = account.windows.toSorted((a, b) => b.pct - a.pct);
          return (
            <div key={`${name} ${account.group ?? ''}`} className="free-row">
              <span>{name}</span>
              {tight === undefined ? (
                <Text size="xs" c="dimmed" className="free-wide">
                  {noWindows(account)}
                </Text>
              ) : (
                <>
                  <UsageBar
                    label={text('ui.usage.meter', {
                      agent: account.agent,
                      account: accountText(account),
                      window: tight.window,
                    })}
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
        })}
      <Anchor renderRoot={(props) => <Link to="/cost" search={{ tab: 'usage' }} {...props} />} size="sm">
        {text('ui.free.more', { of: 'usage' })}
      </Anchor>
    </Part>
  );
};

const Next = ({ client }: { client: Api }): ReactNode => {
  const now = useNow();
  const queue = dataOf(useAnswer(['queue'], () => client.GET('/api/queue')).answered);
  const runs = dataOf(useAnswer<WatcherRuns>(['runs'], null).answered);
  const rows = queue === null ? [] : queueRows(queue.starts, {}, now).slice(0, NEXT);
  const state = (row: (typeof rows)[number]): string => {
    if (runs?.running !== true) return text('ui.free.stopped');
    return row.state === 'started'
      ? text('ui.free.now')
      : text('ui.queue.state', { state: row.state.replaceAll('-', '_') });
  };
  return (
    <Part title={text('ui.free.next')}>
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {queue === null ? text('ui.loading') : text('ui.empty')}
        </Text>
      ) : (
        <ul className="free-next">
          {rows.map((row) => (
            <li key={`${row.issue ?? itemOf(row)} ${String(row.position)}`}>
              {row.issue === null ? <ItemLink item={itemOf(row)}>{row.title}</ItemLink> : <span>{row.title}</span>}
              <Text size="xs" c="dimmed" title={row.held ?? undefined}>
                {state(row)}, {row.repo}
              </Text>
            </li>
          ))}
        </ul>
      )}
      <Anchor renderRoot={(props) => <Link to="/board" search={{ tab: 'queue' }} {...props} />} size="sm">
        {text('ui.free.more', { of: 'queue' })}
      </Anchor>
    </Part>
  );
};

const FreeNow = ({ client }: { client: Api }): ReactNode => (
  <div className="free-parts">
    <Agents client={client} />
    <Computer client={client} />
    <Usage client={client} />
    <Next client={client} />
  </div>
);

/** The side column at rest, on a wide window: what is free and what could start next. The Inbox has its card there. */
export const FreeColumn = ({ client }: { client: Api }): ReactNode => {
  const beside = useMediaQuery(BESIDE);
  const inbox = useLocation({ select: ({ pathname }) => pathname === '/inbox' });
  if (!beside || inbox) return null;
  return (
    <aside className="free-column" aria-label={text('ui.free')}>
      <Title order={2} size="h4">
        {text('ui.free')}
      </Title>
      <FreeNow client={client} />
    </aside>
  );
};

/** On a narrower window, the button that opens that column. */
export const FreeButton = ({ client }: { client: Api }): ReactNode => {
  const beside = useMediaQuery(BESIDE);
  const [open, setOpen] = useState(false);
  if (beside) return null;
  return (
    <>
      <Button size="compact-sm" variant="default" className="top-free" onClick={() => setOpen(true)}>
        {text('ui.free')}
      </Button>
      {open && (
        <SidePane title={text('ui.free')} onClose={() => setOpen(false)} foot={null}>
          <FreeNow client={client} />
        </SidePane>
      )}
    </>
  );
};
