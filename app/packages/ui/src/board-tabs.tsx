import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Board } from './board.tsx';
import { text } from './message.ts';
import { Queue } from './queue.tsx';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

/** A tab of Board as its address names it, `?tab=queue`; the board itself has none. */
export type BoardTab = 'queue' | undefined;

/** Board's tabs, the one the address names open: the projects with their tasks, and the start order. */
export const BoardTabs = ({ client, watched }: { client: Api; watched: WatchedRepos }): ReactNode => (
  <ViewTabs
    tabs={['board', 'queue']}
    tab={useSearch({ from: '/board', select: ({ tab }) => tab })}
    name={(view) => (view === 'queue' ? text('ui.queue.order') : text('ui.view', { view }))}
    panels={{
      board: <Board client={client} watched={watched} />,
      queue: <Queue client={client} watched={watched} />,
    }}
  />
);
