import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { text } from './message.ts';
import { When } from './when.tsx';

/** Whether the watcher runs, with its process. */
export const WatcherState = ({ running, pid }: { running: boolean; pid: number | null }): ReactNode => (
  <StatusBadge kind="watcher" status={running ? 'running' : 'stopped'}>
    {text('ui.overview.watcher', { running: running ? 'yes' : 'no', pid: pid ?? '' })}
  </StatusBadge>
);

/** When the watcher last polled, or never. */
export const LastPoll = ({ polled }: { polled: string | null }): ReactNode =>
  polled === null ? text('ui.overview.never') : <When time={polled} />;
