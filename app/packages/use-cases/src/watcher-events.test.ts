import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type WatcherEvent, watchWatcher } from './watcher-events.ts';

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

// A watcher state folder with one run, watched. `after` makes `change` now and every 100 ms, since macOS starts a watch a
// moment after it returns, and resolves with the first event `wanted` matches, within 2 seconds.
const watched = () => {
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-watcher-'));
  mkdirSync(join(folder, 'runs', 'run-1'), { recursive: true });
  writeFileSync(join(folder, 'runs', 'run-1', 'journal.jsonl'), '{"seq":1}\n');
  const sent: WatcherEvent[] = [];
  const stop = watchWatcher(
    folder,
    (event) => void sent.push(event),
    (error) => {
      throw error;
    },
  );
  if (stop === null) throw new Error('the folder was just made');
  stops.push(stop, () => rmSync(folder, { recursive: true, force: true }));
  const after = (change: () => void, wanted: (event: WatcherEvent) => boolean): Promise<WatcherEvent> =>
    new Promise((found, failed) => {
      const started = Date.now();
      const step = (): void => {
        const event = sent.find(wanted);
        if (event !== undefined) return found(event);
        if (Date.now() - started > 2000) return failed(new Error('no event within 2 seconds'));
        change();
        setTimeout(step, 100);
      };
      step();
    });
  return { folder, after };
};

describe('the watcher state events', () => {
  it('events run changed: an append to a run journal sends run.changed for that run', async () => {
    const { folder, after } = watched();
    const append = (): void => appendFileSync(join(folder, 'runs', 'run-1', 'journal.jsonl'), '{"seq":2}\n');
    await expect(after(append, ({ type }) => type === 'run.changed')).resolves.toEqual({
      type: 'run.changed',
      runId: 'run-1',
    });
  });

  it('events run changed: a new run folder sends run.changed for the new run', async () => {
    const { folder, after } = watched();
    const start = (): void => {
      mkdirSync(join(folder, 'runs', 'run-2'), { recursive: true });
      appendFileSync(join(folder, 'runs', 'run-2', 'journal.jsonl'), '{"seq":1}\n');
    };
    await expect(after(start, (event) => event.type === 'run.changed' && event.runId === 'run-2')).resolves.toEqual({
      type: 'run.changed',
      runId: 'run-2',
    });
  });

  it('events proposals changed: a write to the proposals file sends proposals.changed', async () => {
    const { folder, after } = watched();
    const write = (): void => appendFileSync(join(folder, 'proposals.jsonl'), '{"id":1}\n');
    await expect(after(write, ({ type }) => type === 'proposals.changed')).resolves.toEqual({
      type: 'proposals.changed',
    });
  });

  it('events proposals changed: a file renamed to the proposals file sends proposals.changed', async () => {
    const { folder, after } = watched();
    const replace = (): void => {
      writeFileSync(join(folder, 'proposals.jsonl.tmp'), '{"id":2}\n');
      renameSync(join(folder, 'proposals.jsonl.tmp'), join(folder, 'proposals.jsonl'));
    };
    await expect(after(replace, ({ type }) => type === 'proposals.changed')).resolves.toEqual({
      type: 'proposals.changed',
    });
  });
});
