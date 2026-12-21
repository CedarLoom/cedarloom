import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { type WatcherEvent, watchWatcher } from './watcher-events.ts';

// Drive the same notifications fs.watch delivers without depending on when macOS starts or flushes a recursive watch.
const events = new EventEmitter();
vi.mock('node:fs', () => ({
  watch: (_folder: string, _options: unknown, listener: (...args: unknown[]) => void) =>
    Object.assign(events.on('change', listener), { close: () => events.removeAllListeners() }),
}));

afterEach(() => {
  vi.useRealTimers();
});

it('events run changed: reports each affected run once across journal appends and new folders', () => {
  vi.useFakeTimers();
  const sent: WatcherEvent[] = [];
  const stop = watchWatcher(
    'state',
    (event) => sent.push(event),
    (error) => {
      throw error;
    },
  );
  events.emit('change', 'change', 'runs/run-1/journal.jsonl');
  events.emit('change', 'rename', 'runs\\run-2');
  events.emit('change', 'change', 'runs/run-2/journal.jsonl');
  events.emit('change', 'rename', 'runs');
  vi.runAllTimers();
  stop?.();
  expect(sent).toEqual([
    { type: 'run.changed', runId: 'run-1' },
    { type: 'run.changed', runId: 'run-2' },
  ]);
});

it.each(['change', 'rename'])('events proposals changed: reports a %s of the proposals file', (kind) => {
  vi.useFakeTimers();
  const sent: WatcherEvent[] = [];
  const stop = watchWatcher(
    'state',
    (event) => sent.push(event),
    (error) => {
      throw error;
    },
  );
  events.emit('change', kind, 'proposals.jsonl.tmp');
  events.emit('change', kind, 'proposals.jsonl');
  vi.runAllTimers();
  stop?.();
  expect(sent).toEqual([{ type: 'proposals.changed' }]);
});
