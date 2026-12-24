import { afterEach, expect, it, vi } from 'vitest';
import { type WatcherEvent, watchWatcher } from './watcher-events.ts';

// Drive the same notifications fs.watch delivers without depending on when macOS starts or flushes a recursive watch.
const { events, watchOptions } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  return { events: new EventEmitter(), watchOptions: [] as unknown[] };
});
vi.mock('node:fs', () => ({
  watch: (_folder: string, options: unknown, listener: (...args: unknown[]) => void) => {
    watchOptions.push(options);
    return Object.assign(events.on('change', listener), { close: () => events.removeAllListeners() });
  },
}));

afterEach(() => {
  vi.useRealTimers();
  events.removeAllListeners();
  watchOptions.length = 0;
});

// A watcher over the mocked folder, and what it sent; `finish` runs its timers and stops it.
const watched = () => {
  vi.useFakeTimers();
  const sent: WatcherEvent[] = [];
  const stop = watchWatcher(
    'state',
    (event) => sent.push(event),
    (error) => {
      throw error;
    },
  );
  return {
    sent,
    finish: (ms = 100) => {
      vi.advanceTimersByTime(ms);
      stop?.();
    },
  };
};

it('events run changed: reports each affected run once across journal appends and new folders', () => {
  const { sent, finish } = watched();
  events.emit('change', 'change', 'runs/run-1/journal.jsonl');
  events.emit('change', 'rename', 'runs\\run-2');
  events.emit('change', 'change', 'runs/run-2/journal.jsonl');
  events.emit('change', 'rename', 'runs');
  finish();
  // Subfolders, where a journal lives, are seen only by a recursive watch.
  expect(watchOptions).toEqual([expect.objectContaining({ recursive: true })]);
  expect(sent).toEqual([
    { type: 'run.changed', runId: 'run-1' },
    { type: 'run.changed', runId: 'run-2' },
  ]);
});

it.each(['change', 'rename'])('events proposals changed: reports a %s of the proposals file', (kind) => {
  const { sent, finish } = watched();
  events.emit('change', kind, 'proposals.jsonl.tmp');
  events.emit('change', kind, 'proposals.jsonl');
  finish();
  expect(sent).toEqual([{ type: 'proposals.changed' }]);
});

it('events store changed: reports the end of a poll, and a store no poll wrote for six minutes', () => {
  const { sent, finish } = watched();
  events.emit('change', 'rename', 'watcher.json');
  events.emit('change', 'rename', 'watcher.json.tmp');
  finish(6 * 60_000 + 100);
  expect(sent).toEqual([{ type: 'store.changed' }, { type: 'store.changed' }]);
});
