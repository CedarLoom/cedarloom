import { afterEach, expect, it, vi } from 'vitest';
import { type WatcherEvent, watchWatcher } from './watcher-events.ts';

// Drive the same notifications fs.watch delivers without depending on when macOS starts or flushes a recursive watch.
const { events, watchOptions } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  return { events: new EventEmitter(), watchOptions: [] as unknown[] };
});
vi.mock('node:fs', () => ({
  existsSync: () => true,
  readFileSync: () => JSON.stringify({ polled: '2026-12-24T12:00:00.000Z' }),
  statSync: () => undefined,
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
  vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00.000Z') });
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

it('events settings changed: reports a write of host.json, the one at the top of the folder', () => {
  const { sent, finish } = watched();
  events.emit('change', 'rename', 'host.json');
  events.emit('change', 'change', 'runs/host.json');
  finish();
  expect(sent).toEqual([{ type: 'settings.changed' }, { type: 'run.changed', runId: 'host.json' }]);
});

it('events choices changed: reports a decision the watcher recorded', () => {
  const { sent, finish } = watched();
  events.emit('change', 'change', 'choices.jsonl');
  finish();
  expect(sent).toEqual([{ type: 'choices.changed' }]);
});

it.each(['change', 'rename'])('events proposals changed: reports a %s of the proposals file', (kind) => {
  const { sent, finish } = watched();
  events.emit('change', kind, 'proposals.jsonl.tmp');
  events.emit('change', kind, 'proposals.jsonl');
  finish();
  expect(sent).toEqual([{ type: 'proposals.changed' }]);
});

it('events store changed: reports the end of a poll, and each minute once the last one is six minutes old', () => {
  const { sent, finish } = watched();
  events.emit('change', 'rename', 'watcher.json');
  events.emit('change', 'rename', 'watcher.json.tmp');
  vi.advanceTimersByTime(5 * 60_000 + 100);
  expect(sent).toEqual([{ type: 'store.changed' }]);
  finish(2 * 60_000);
  expect(sent).toHaveLength(3);
});
