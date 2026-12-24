import { existsSync, type FSWatcher, readFileSync, watch } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** A change in the watcher's state folder: a run's folder, the local proposals, or the data its polls store. */
export type WatcherEvent =
  { type: 'run.changed'; runId: string } | { type: 'proposals.changed' } | { type: 'store.changed' };

// The watcher's own state, written last as a poll ends and as the watcher stops.
const WATCHER = 'watcher.json';
const Watcher = z.object({ pid: z.int().optional(), polled: z.string().default(''), ended: z.string().default('') });
// How old a poll's answers may be before the cedarloom commands read GitHub in their place (PULLS_TTL in the CLI).
const STALE_MS = 6 * 60_000;

/**
 * What names the last poll, whose data the cedarloom commands take, and whether the watcher ran on after it: another text
 * once either changes; null without a poll young enough for them.
 */
export const storeVersion = (folder: string): string | null => {
  const file = join(folder, WATCHER);
  if (!existsSync(file)) return null;
  const { pid, polled, ended } = Watcher.parse(JSON.parse(readFileSync(file, 'utf8')));
  return Date.now() - Date.parse(polled) < STALE_MS ? [pid, polled, ended].join(' ') : null;
};

// How long changes gather before they go out, so one write that fires several file events sends one event per run.
const GATHER_MS = 100;

// The event of a path below the watcher's state folder, in either separator: runs/<runId>/... is that run's.
const eventOf = (name: string): WatcherEvent | null => {
  const [top, runId] = name.split(/[\\/]/);
  if (top === 'proposals.jsonl' && runId === undefined) return { type: 'proposals.changed' };
  if (top === WATCHER && runId === undefined) return { type: 'store.changed' };
  return top === 'runs' && runId !== undefined && runId !== '' ? { type: 'run.changed', runId } : null;
};

/**
 * Watches the watcher's state folder and every folder below it, not single files, so a file replaced by a rename and a
 * new run's folder are seen too: a change below runs/<runId> sends `run.changed` for that run, one of proposals.jsonl
 * `proposals.changed`, a poll `store.changed`, each at most once per GATHER_MS. A store no poll wrote for
 * STALE_MS sends `store.changed` too, as the commands read GitHub from then on. A watch that fails afterwards calls
 * `failed`. Returns the function that stops the watch, or null for a missing folder.
 */
export const watchWatcher = (
  folder: string,
  send: (event: WatcherEvent) => void,
  failed: (error: unknown) => void,
): (() => void) | null => {
  const pending = new Map<string, WatcherEvent>();
  let timer: NodeJS.Timeout | undefined;
  const flush = (): void => {
    timer = undefined;
    for (const event of pending.values()) send(event);
    pending.clear();
  };
  const queue = (event: WatcherEvent): void => {
    pending.set(event.type === 'run.changed' ? `run ${event.runId}` : event.type, event);
    timer ??= setTimeout(flush, GATHER_MS);
  };
  let watcher: FSWatcher;
  try {
    watcher = watch(folder, { recursive: true }, (_type, name) => {
      const event = name === null ? null : eventOf(name);
      if (event === null) return;
      if (event.type === 'store.changed') quiet.refresh();
      queue(event);
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  const quiet = setInterval(() => queue({ type: 'store.changed' }), STALE_MS);
  watcher.on('error', failed);
  return () => {
    clearInterval(quiet);
    clearTimeout(timer);
    watcher.close();
  };
};
