import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';

// The reads each of the watcher's events changes; the stream's opening changes all, as no event tells of a change while
// it was closed.
const READS: Record<string, string[][]> = {
  open: [['proposals'], ['journal'], ['task-runs']],
  'proposals.changed': [['proposals']],
  'run.changed': [['journal'], ['task-runs']],
};
const TYPES = Object.keys(READS);

/** Reads the proposals, the run journal and the runs of tasks again each time `source`, the watcher's events, says they changed; returns how to stop. */
export const followEvents = (source: EventTarget, queries: QueryClient): (() => void) => {
  // A first read in flight would take the invalidation as its own and keep what it read before the change.
  const listeners = Object.entries(READS).map(
    ([type, keys]) =>
      [
        type,
        () => {
          for (const queryKey of keys)
            void queries.cancelQueries({ queryKey }).then(() => queries.invalidateQueries({ queryKey }));
        },
      ] as const,
  );
  for (const [type, listener] of listeners) source.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of listeners) source.removeEventListener(type, listener);
  };
};

/**
 * The watcher's events in this tab. Only the tab that holds the lock opens a stream, by `open`, and passes each event to
 * the other tabs on `channel`, so the app's tabs hold one of the browser's few connections to the server, not one each.
 */
export const sharedEvents = (
  locks: LockManager,
  channel: BroadcastChannel,
  open: () => EventTarget & { close: () => void },
): { events: EventTarget; stop: () => void } => {
  const events = new EventTarget();
  const tell = (type: string): boolean => events.dispatchEvent(new Event(type));
  channel.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (typeof data === 'string' && TYPES.includes(data)) tell(data);
  });
  const stopped = new AbortController();
  void locks
    .request(
      'cedarloom-events',
      { signal: stopped.signal },
      () =>
        new Promise<void>((resolve) => {
          const source = open();
          for (const type of TYPES)
            source.addEventListener(type, () => {
              tell(type);
              // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
              channel.postMessage(type);
            });
          stopped.signal.addEventListener('abort', () => {
            source.close();
            resolve();
          });
        }),
    )
    .catch((error: unknown) => {
      // A tab that closes while it waits for the lock ends its request with this abort.
      if (!stopped.signal.aborted) throw error;
    });
  return {
    events,
    stop: () => {
      stopped.abort();
      channel.close();
    },
  };
};

/** Follows the watcher's events while it is mounted, so the views that read what changed read it again. */
export const WatcherEvents = (): ReactNode => {
  const queries = useQueryClient();
  useEffect(() => {
    const { events, stop } = sharedEvents(
      navigator.locks,
      new BroadcastChannel('cedarloom-events'),
      () => new EventSource('/api/events'),
    );
    const unfollow = followEvents(events, queries);
    return () => {
      unfollow();
      stop();
    };
  }, [queries]);
  return null;
};
