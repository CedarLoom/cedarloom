import './free-now.css';
import type { AccountUsage, Resources, WatcherRuns } from '@cedarloom/core';
import { Anchor, Button, Text, Title, VisuallyHidden } from '@mantine/core';
import { Link, useLocation } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { accountText, noWindows } from './account-text.ts';
import type { Api } from './api.ts';
import { SidePane } from './frame.tsx';
import { type Asked, dataOf, focusedInPlace, useAnswer, useFailedNote } from './load.tsx';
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

// A part, with why a read it rests on failed and from when its data is. With `box`, that and the content keep one height
// and scroll, so nothing that comes later moves a part below.
const Part = ({
  title,
  asked,
  box,
  more,
  children,
}: {
  title: string;
  asked: readonly Asked<unknown>[];
  box?: 'agents' | 'computer' | 'next';
  more?: ReactNode;
  children: ReactNode;
}): ReactNode => {
  const failedNote = useFailedNote();
  return (
    <section>
      <div className="free-head">
        <Title order={3}>{title}</Title>
        {more}
      </div>
      <div
        className="free-box"
        data-box={box}
        {...(box !== undefined && { role: 'group', tabIndex: 0, 'aria-label': title })}
      >
        {[...new Set(asked.map(({ answered }) => failedNote(answered)))].map(
          (note) =>
            note !== null && (
              <Text key={note} size="xs" c="var(--cl-danger-text)">
                {note}
              </Text>
            ),
        )}
        {children}
      </div>
    </section>
  );
};

// How many agents run of how many may at once; a dash while that is not known.
const useAtOnce = (client: Api) => {
  const runsRead = useAnswer<WatcherRuns>(['runs'], () => client.GET('/api/watcher/runs'), REFRESH_MS);
  const overviewRead = useAnswer(['overview'], () => client.GET('/api/overview'));
  const runs = dataOf(runsRead.answered);
  const overview = dataOf(overviewRead.answered);
  const host = runs?.running === true ? runs.scopes.find(({ name }) => name === 'host') : undefined;
  // A cap of `auto` counts as the room the last start check found.
  const max = overview?.health.maxWorkers;
  const cap = typeof max === 'number' ? max : host?.room?.limit;
  const atOnce = host === undefined || cap === undefined ? '–' : text('ui.free.of', { running: host.workers, cap });
  return { runsRead, overviewRead, runs, host, atOnce };
};

/** How many agents run of how many may, for the top bar. */
export const AgentsAtOnce = ({ client }: { client: Api }): ReactNode => (
  <Link to="/" className="top-agents">
    <VisuallyHidden>{text('ui.free.agents')} </VisuallyHidden>
    {useAtOnce(client).atOnce}
  </Link>
);

// The same, and why no more run.
const Agents = ({ client }: { client: Api }): ReactNode => {
  const { runsRead, overviewRead, runs, host, atOnce } = useAtOnce(client);
  const line = (): string => {
    if (runs === null) return runsRead.answered === null ? text('ui.loading') : '–';
    if (host === undefined) return text('ui.free.stopped');
    const { workers, room } = host;
    const more = room == null ? null : room.limit - workers;
    if (more === null) return text('ui.top.now', { workers, waiting: 0 });
    return more > 0 ? text('ui.machine.room', { more }) : text('ui.top.why', { limitedBy: room?.limitedBy ?? '' });
  };
  return (
    <Part title={text('ui.free.agents')} asked={[runsRead, overviewRead]} box="agents">
      <Text size="sm" fw={600}>
        {atOnce}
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
    <Part
      title={text('ui.free.computer')}
      asked={[asked]}
      box="computer"
      more={
        <Anchor renderRoot={(props) => <Link to="/health" search={{ tab: 'resources' }} {...props} />} size="sm">
          {text('ui.free.more', { of: 'computer' })}
        </Anchor>
      }
    >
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
    <Part
      title={text('ui.free.usage', { shows })}
      asked={[usageRead, thresholdsRead]}
      more={
        <Anchor renderRoot={(props) => <Link to="/cost" search={{ tab: 'usage' }} {...props} />} size="sm">
          {text('ui.free.more', { of: 'usage' })}
        </Anchor>
      }
    >
      {(usageRead.answered === null || thresholdsRead.answered === null) && (
        <Text size="sm" c="dimmed">
          {text('ui.loading')}
        </Text>
      )}
      {vendors
        .flatMap(({ accounts }) => accounts)
        // An account switched off takes no start unless it is the active one.
        .filter(({ active, disabled }) => active || !disabled)
        .map((account) => (
          <AccountRow key={`${account.agent} ${accountText(account)}`} account={account} />
        ))}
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
    <Part
      title={text('ui.free.next')}
      asked={[queueRead]}
      box="next"
      more={
        <Anchor renderRoot={(props) => <Link to="/board" search={{ tab: 'queue' }} {...props} />} size="sm">
          {text('ui.free.more', { of: 'queue' })}
        </Anchor>
      }
    >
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

// Where the side column is the page's own: a flow's panel, whose drawing needs the width too, the Inbox's card and the plan
// of a bench run to start.
const OWN_COLUMN: ReadonlySet<string> = new Set(['/bench/start', '/flows', '/inbox']);

// Whether the column stands beside the page; elsewhere the button opens it.
const useBeside = (): boolean => {
  const wide = useMediaQuery(BESIDE);
  const own = useLocation({ select: ({ pathname }) => OWN_COLUMN.has(pathname) });
  return wide && !own;
};

/** The side column at rest, on a wide window: what is free and what could start next. */
export const FreeColumn = ({ client, watched }: FreeProps): ReactNode => {
  const beside = useBeside();
  if (!beside) return null;
  return (
    <aside className="free-column" aria-label={text('ui.free')}>
      <div className="side-pane-head">
        <Title order={2} size="h4">
          {text('ui.free')}
        </Title>
      </div>
      <div className="side-pane-body">
        <FreeNow client={client} watched={watched} />
      </div>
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
      <Button
        size="compact-sm"
        variant="default"
        className="top-free"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {text('ui.free')}
      </Button>
      {open && (
        <SidePane title={text('ui.free')} onClose={() => setOpen(false)}>
          {/* The focus goes there, so Escape closes it. */}
          <div tabIndex={-1} ref={focusedInPlace} className="free-open">
            <FreeNow client={client} watched={watched} />
          </div>
        </SidePane>
      )}
    </>
  );
};
