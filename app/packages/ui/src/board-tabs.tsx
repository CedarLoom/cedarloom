import { useSearch } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Board } from './board.tsx';
import { text } from './message.ts';
import { OwnerSteps } from './owner-steps.tsx';
import { Queue } from './queue.tsx';
import { ViewTabs } from './view-tabs.tsx';

/** A tab of Board as its address names it, `?tab=queue` or `?tab=steps`; the board itself has none. */
export type BoardTab = 'queue' | 'steps' | undefined;

/** Board's tabs, the one the address names open: the lanes and worker slots, the start order, and the owner's steps. */
export const BoardTabs = ({ client }: { client: Api }): ReactNode => (
  <ViewTabs
    tabs={['board', 'queue', 'steps']}
    tab={useSearch({ from: '/board', select: ({ tab }) => tab })}
    name={(view) => text('ui.view', { view })}
    panels={{
      board: <Board client={client} />,
      queue: <Queue client={client} />,
      steps: <OwnerSteps client={client} />,
    }}
  />
);
