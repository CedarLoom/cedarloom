import { Group, Text } from '@mantine/core';
import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { hostRoom } from './health-measures.ts';
import { dataOf } from './load.tsx';
import { text } from './message.ts';
import { leadToSteps } from './no-project.tsx';
import { useOverview } from './overview-read.ts';
import { Queue } from './queue.tsx';
import { RoomLine } from './room-line.tsx';
import { Tickets } from './tickets.tsx';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

/** A tab of the page Tickets as its address names it, `?tab=open`; the start order has none. */
export type TicketsTab = 'open' | undefined;

// The host's workers against its cap, on a line that keeps its height while they are read.
const Slots = ({ client }: { client: Api }): ReactNode => {
  const overview = dataOf(useOverview(client).answered);
  const room = overview === null ? null : hostRoom(overview);
  const host = overview?.limits.find(({ name }) => name === 'host');
  return (
    <Group mih="1.5rem" mb="sm">
      {room !== null && <RoomLine room={room} />}
      {room === null && overview !== null && host !== undefined && (
        <Text fw={600}>{text('ui.board.slots', { workers: host.workers, max: overview.health.maxWorkers })}</Text>
      )}
    </Group>
  );
};

const TicketsTabs = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <ViewTabs
    tabs={['queue', 'open']}
    tab={useSearch({ from: '/tickets', select: ({ tab }) => tab })}
    name={(view) => (view === 'queue' ? text('ui.queue.order') : text('ui.tickets.tab'))}
    panels={{
      queue: (
        <>
          <Slots client={client} />
          <Queue client={client} watched={watched} />
        </>
      ),
      open: <Tickets client={client} watched={watched} />,
    }}
  />
);

/**
 * The page's tabs, the one the address names open: the start order under the free slots, and the open tickets; the way
 * to the first steps while there is no project or command.
 */
export const TicketsPage = (props: { client: Api; watched: WatchedRepos }): ReactNode =>
  leadToSteps(props.watched) ?? <TicketsTabs {...props} />;
