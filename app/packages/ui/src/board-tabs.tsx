import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Board } from './board.tsx';
import { text } from './message.ts';
import { Queue } from './queue.tsx';
import { ViewTabs } from './view-tabs.tsx';

/** A tab of Board as its address names it, `?tab=queue`; the board itself has none. */
export type BoardTab = 'queue' | undefined;

/** Board's tabs, the one the address names open: the lanes and worker slots, and the start order. */
export const BoardTabs = ({ client }: { client: Api }): ReactNode => (
  <ViewTabs
    tabs={['board', 'queue']}
    tab={useSearch({ from: '/board', select: ({ tab }) => tab })}
    name={(view) => text('ui.view', { view })}
    panels={{
      board: <Board client={client} />,
      queue: <Queue client={client} />,
    }}
  />
);
