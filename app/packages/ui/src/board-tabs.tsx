import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Board } from './board.tsx';
import { text } from './message.ts';
import { NoProject } from './no-project.tsx';
import { Queue } from './queue.tsx';
import { Tickets } from './tickets.tsx';
import { ViewTabs } from './view-tabs.tsx';
import { type WatchedRepos, watchesNone } from './watched-repos.ts';

/** A tab of Board as its address names it, `?tab=queue`; the board itself has none. */
export type BoardTab = 'queue' | 'tickets' | undefined;

/** Board's tabs, the one the address names open: the projects with their tasks, the start order and the open tickets. */
export const BoardTabs = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <ViewTabs
    tabs={['board', 'queue', 'tickets']}
    tab={useSearch({ from: '/board', select: ({ tab }) => tab })}
    name={(view) => {
      if (view === 'queue') return text('ui.queue.order');
      return view === 'tickets' ? text('ui.tickets.tab') : text('ui.view', { view });
    }}
    panels={{
      board: watchesNone(watched) ? <NoProject link /> : <Board client={client} watched={watched} />,
      queue: <Queue client={client} watched={watched} />,
      tickets: <Tickets client={client} watched={watched} />,
    }}
  />
);
