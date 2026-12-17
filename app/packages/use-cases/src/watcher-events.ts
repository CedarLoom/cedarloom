import { type FSWatcher, watch } from 'node:fs';

/** A change in the watcher's state folder: a run's folder, or the local proposals. */
export type WatcherEvent = { type: 'run.changed'; runId: string } | { type: 'proposals.changed' };

// How long changes gather before they go out, so one write that fires several file events sends one event per run.
const GATHER_MS = 100;

// The event of a path below the watcher's state folder, in either separator: runs/<runId>/... is that run's.
const eventOf = (name: string): WatcherEvent | null => {
  const [top, runId] = name.split(/[\\/]/);
  if (top === 'proposals.jsonl' && runId === undefined) return { type: 'proposals.changed' };
  return top === 'runs' && runId !== undefined && runId !== '' ? { type: 'run.changed', runId } : null;
};

/**
 * Watches the watcher's state folder and every folder below it, not single files, so a file replaced by a rename and a
 * new run's folder are seen too: a change below runs/<runId> sends `run.changed` for that run, one of proposals.jsonl
 * `proposals.changed`, each at most once per GATHER_MS; a watch that fails afterwards calls `failed`. Returns the
 * function that stops the watch, or null for a missing folder.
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
  let watcher: FSWatcher;
  try {
    watcher = watch(folder, { recursive: true }, (_type, name) => {
      const event = name === null ? null : eventOf(name);
      if (event === null) return;
      pending.set(event.type === 'run.changed' ? `run ${event.runId}` : event.type, event);
      timer ??= setTimeout(flush, GATHER_MS);
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  watcher.on('error', failed);
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
};
