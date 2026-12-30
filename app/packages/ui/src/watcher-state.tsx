import type { ReactNode } from 'react';
import { StatusBadge } from './badge.tsx';
import { text } from './message.ts';
import { When } from './when.tsx';

/** Whether the watcher runs, with its process where known. */
const watcherText = (running: boolean, pid: number | null, never: boolean): string => {
  if (never) return text('ui.overview.watcher', { running: 'never', pid: '' });
  if (!running) return text('ui.overview.watcher', { running: 'no', pid: '' });
  return text('ui.overview.watcher', { running: pid === null ? 'yes' : 'pid', pid: pid ?? '' });
};

/** Whether the watcher runs, with its process. */
export const WatcherState = ({
  running,
  pid,
  never,
}: {
  running: boolean;
  pid: number | null;
  never: boolean;
}): ReactNode => (
  <StatusBadge kind="watcher" status={running ? 'running' : 'stopped'}>
    {watcherText(running, pid, never)}
  </StatusBadge>
);

/** When the watcher last polled, or never. */
export const LastPoll = ({ polled }: { polled: string | null }): ReactNode =>
  polled === null ? text('ui.overview.never') : <When time={polled} />;
