import { focusManager, type Query, type QueryClient, type QueryFilters, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';
import { type EventStream, eventStream } from './event-stream.ts';

// The reads each of the server's events changes; the stream's opening changes all, as no event tells of a change while
// it was closed.
const PROPOSALS = [{ queryKey: ['proposals'] }];
const RUNS = [{ queryKey: ['journal'] }, { queryKey: ['task-runs'] }];
const STORE_KEYS = ['overview', 'pulls', 'pull', 'todo', 'projects', 'queue', 'tickets', 'tasks', 'kaizen-auto'];
// The journal's answer also holds what the watcher's store says of pull requests, notes and jobs.
const STORE = [...STORE_KEYS, 'journal'].map((key) => ({ queryKey: [key] }));
/** The first part of the key of each read that hangs on a config file or host.json. */
const CONFIG_READS: ReadonlySet<unknown> = new Set([
  'settings',
  'features',
  'agents',
  'config',
  'overrides',
  'guard',
  'replay',
  'kaizen-auto',
  'thresholds',
  'setup',
  'checks',
]);
const CONFIG = [...CONFIG_READS].map((key) => ({ queryKey: [key] }));
// One on its way as the page opens the stream reads what is there now: asked twice, a page would load twice.
const AT_OPEN = [...STORE_KEYS, ...CONFIG_READS].map((key) => ({ queryKey: [key], fetchStatus: 'idle' as const }));
const CHOICES = [{ queryKey: ['choices'] }];
const HELD = [{ queryKey: ['held'] }];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
// An answer the server was reading anew as it gave it, or one of its kept answers on its way again (Received in load.tsx).
const RENEWED = {
  predicate: ({ state: { data, fetchStatus } }: Query): boolean => {
    const kept = isObject(data) ? data['kept'] : null;
    return isObject(kept) && (kept['reading'] === true || fetchStatus === 'fetching');
  },
};
const READS: Record<string, QueryFilters[]> = {
  open: [...PROPOSALS, ...RUNS, ...HELD, ...CHOICES, ...AT_OPEN, RENEWED],
  'proposals.changed': PROPOSALS,
  'choices.changed': [{ queryKey: ['replay'] }, ...CHOICES],
  'run.changed': RUNS,
  'store.changed': STORE,
  'settings.changed': CONFIG,
  'answers.changed': [RENEWED],
  'held.changed': HELD,
};
const TYPES = Object.keys(READS);

// How long before the page's first `open` a read counts as of now: a page asks for its data as it opens the stream.
const LOADED_MS = 5000;
const justRead = ({ state: { fetchStatus, dataUpdatedAt } }: Query): boolean =>
  fetchStatus === 'fetching' || Date.now() - dataUpdatedAt < LOADED_MS;

/**
 * Reads the data of the watcher and the kept answers of the server again each time `source`, the server's events, says they
 * changed, in a hidden page once it shows; the first `open` leaves out what the page just read. Returns how to stop.
 */
export const followEvents = (source: EventTarget, queries: QueryClient): (() => void) => {
  let loaded = false;
  // A first read in flight would take the invalidation as its own and keep what it read before the change.
  const again = (type: string, reads: QueryFilters[]): void => {
    const found = new Set(reads.flatMap((filters) => queries.getQueryCache().findAll(filters)));
    const matched = [...found].filter((query) => type !== 'open' || loaded || !justRead(query));
    if (type === 'open') loaded = true;
    const refetchType = focusManager.isFocused() ? 'active' : 'none';
    for (const query of matched) {
      const { queryKey } = query;
      void queries.cancelQueries({ queryKey, exact: true }).then(() => {
        // A replay of other settings says something false, so it goes at once; a new decision leaves it until the next one is there.
        if (queryKey[0] === 'replay' && type !== 'choices.changed') query.reset();
        return queries.invalidateQueries({ queryKey, exact: true, refetchType });
      });
    }
  };
  const listeners = Object.entries(READS).map(([type, reads]) => [type, () => again(type, reads)] as const);
  for (const [type, listener] of listeners) source.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of listeners) source.removeEventListener(type, listener);
  };
};

// A stream the server refused closes for good, so the page opens it again itself.
const REOPEN_MS = 5000;

/**
 * The watcher's events in this tab. Only the tab that holds the lock opens a stream, by `open`, and passes each event to
 * the other tabs on `channel`, so the app's tabs hold one of the browser's few connections to the server, not one each.
 */
export const sharedEvents = (
  locks: LockManager,
  channel: BroadcastChannel,
  open: () => EventStream,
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
          let source: ReturnType<typeof open>;
          let reopen: ReturnType<typeof setTimeout> | undefined;
          const connect = (): void => {
            source = open();
            for (const type of TYPES)
              source.addEventListener(type, () => {
                tell(type);
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
                channel.postMessage(type);
              });
            source.addEventListener('error', () => {
              if (source.readyState === source.CLOSED) reopen = setTimeout(connect, REOPEN_MS);
            });
          };
          connect();
          stopped.signal.addEventListener('abort', () => {
            clearTimeout(reopen);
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
    const { events, stop } = sharedEvents(navigator.locks, new BroadcastChannel('cedarloom-events'), () =>
      eventStream('/api/events'),
    );
    const unfollow = followEvents(events, queries);
    return () => {
      unfollow();
      stop();
    };
  }, [queries]);
  return null;
};
