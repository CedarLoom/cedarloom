import { focusManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { taskRunsKey } from './task-runs.tsx';
import { followEvents, sharedEvents } from './watcher-events.tsx';

// Each read under the first part of its key; the runs of a task under the key their view uses.
const KEYS: Record<string, readonly unknown[]> = {
  proposals: ['proposals'],
  journal: ['journal'],
  'task-runs': taskRunsKey({ repo: 'acme/site', issue: null, pr: 71, start: '2026-12-09T09:00:00.000Z', end: null }),
  overview: ['overview'],
  config: ['config'],
  replay: ['replay'],
  choices: ['choices', { since: '24h' }],
};
const READS = Object.keys(KEYS);

describe('following the watcher events', () => {
  it.each([
    ['proposals.changed', ['proposals']],
    ['choices.changed', ['replay', 'choices']],
    ['run.changed', ['journal', 'task-runs']],
    ['store.changed', ['journal', 'overview']],
    ['settings.changed', ['config', 'replay']],
  ])('%s reads %j again, also where the first read is still in flight', async (type, changed) => {
    const queries = new QueryClient();
    const held = Promise.withResolvers<void>();
    let version = 'before';
    const read = async (): Promise<string> => {
      const seen = version;
      await held.promise;
      return seen;
    };
    const unwatch = READS.map((key) =>
      new QueryObserver(queries, { queryKey: KEYS[key] ?? [], queryFn: read }).subscribe(() => {}),
    );
    const events = new EventTarget();
    const stop = followEvents(events, queries);
    version = 'after';
    events.dispatchEvent(new Event(type));
    held.resolve();
    await vi.waitFor(() =>
      expect(READS.map((key) => queries.getQueryData(KEYS[key] ?? []))).toEqual(
        READS.map((key) => (changed.includes(key) ? 'after' : 'before')),
      ),
    );
    stop();
    for (const unsubscribe of unwatch) unsubscribe();
  });
});

describe('the opening of the stream', () => {
  it('reads again on the first one only what is older than the load of the page, and on a later one all', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 0 });
    const queries = new QueryClient();
    const reads: string[] = [];
    const watch = (key: string) =>
      new QueryObserver(queries, { queryKey: [key], queryFn: () => reads.push(key) }).subscribe(() => {});
    const unwatch = [watch('journal')];
    const events = new EventTarget();
    const stop = followEvents(events, queries);
    onTestFinished(() => {
      vi.useRealTimers();
      stop();
      for (const unsubscribe of unwatch) unsubscribe();
    });
    await vi.waitFor(() => expect(queries.isFetching()).toBe(0));
    vi.setSystemTime(60_000);
    unwatch.push(watch('tasks'), watch('overview'));
    await vi.waitFor(() => expect(queries.isFetching()).toBe(0));
    events.dispatchEvent(new Event('open'));
    await vi.waitFor(() => expect(reads).toEqual(['journal', 'tasks', 'overview', 'journal']));
    events.dispatchEvent(new Event('open'));
    await vi.waitFor(() => expect(reads.slice(4).toSorted()).toEqual(['journal', 'overview', 'tasks']));
  });
});

describe('following an open replay', () => {
  it('keeps it while it is read again for a new decision, and drops it at once for other settings, in a hidden page too', async () => {
    const queries = new QueryClient();
    const next = Promise.withResolvers<string>();
    const read = vi.fn(() => next.promise).mockResolvedValueOnce('first');
    const unwatch = new QueryObserver(queries, { queryKey: ['replay'], queryFn: read }).subscribe(() => {});
    const events = new EventTarget();
    const stop = followEvents(events, queries);
    onTestFinished(() => {
      focusManager.setFocused(undefined);
      stop();
      unwatch();
    });
    await vi.waitFor(() => expect(queries.getQueryData(['replay'])).toBe('first'));
    events.dispatchEvent(new Event('choices.changed'));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(queries.getQueryData(['replay'])).toBe('first');
    focusManager.setFocused(false);
    events.dispatchEvent(new Event('settings.changed'));
    await vi.waitFor(() => expect(queries.getQueryData(['replay'])).toBeUndefined());
    expect(queries.isFetching()).toBe(0);
  });
});

describe('following the kept answers of the server', () => {
  it('asks again for an answer the server was reading anew once it read one, and for no other', async () => {
    const queries = new QueryClient();
    const asked = { overview: 0, config: 0 };
    const unwatch = (['overview', 'config'] as const).map((key) =>
      new QueryObserver(queries, {
        queryKey: [key],
        queryFn: () => ({ kept: { reading: key === 'overview' && asked[key]++ === 0 }, count: asked[key] }),
      }).subscribe(() => {}),
    );
    await vi.waitFor(() => expect(queries.isFetching()).toBe(0));
    const events = new EventTarget();
    const stop = followEvents(events, queries);
    events.dispatchEvent(new Event('answers.changed'));
    await vi.waitFor(() => expect(asked.overview).toBe(2));
    events.dispatchEvent(new Event('answers.changed'));
    await vi.waitFor(() => expect(queries.isFetching()).toBe(0));
    expect(asked.overview).toBe(2);
    stop();
    for (const unsubscribe of unwatch) unsubscribe();
  });
});

const sourceOf = () => Object.assign(new EventTarget(), { close: () => undefined, readyState: 1, CLOSED: 2 as const });

describe('the watcher events shared by the tabs', () => {
  it('inbox proposals shared stream: one tab opens the stream, every tab hears it, and another tab opens it when that tab goes', async () => {
    const opened: EventTarget[] = [];
    const open = () => {
      const source = sourceOf();
      opened.push(source);
      return source;
    };
    const tabs = [0, 1].map(() => sharedEvents(navigator.locks, new BroadcastChannel('cedarloom-events'), open));
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    const heard = tabs.map(
      ({ events }) => new Promise((resolve) => events.addEventListener('proposals.changed', resolve, { once: true })),
    );
    opened[0]?.dispatchEvent(new Event('proposals.changed'));
    await Promise.all(heard);
    tabs[0]?.stop();
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    tabs[1]?.stop();
  });

  it('opens a stream that closed for good again, and leaves one that is reconnecting', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const opened: ReturnType<typeof sourceOf>[] = [];
      const open = () => {
        const source = sourceOf();
        opened.push(source);
        return source;
      };
      const fail = (readyState: number) => {
        const source = opened.at(-1);
        if (source) Object.assign(source, { readyState }).dispatchEvent(new Event('error'));
        vi.advanceTimersByTime(60_000);
      };
      const { stop } = sharedEvents(navigator.locks, new BroadcastChannel('cedarloom-events'), open);
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      fail(0);
      expect(opened).toHaveLength(1);
      fail(2);
      expect(opened).toHaveLength(2);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
