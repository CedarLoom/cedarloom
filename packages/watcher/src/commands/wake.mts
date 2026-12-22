// The subcommand poll: wakes the running watcher early.
import { isUp, lead, readJson, type Watcher, WATCHER } from '../common.mts';

// Wakes a running watcher for a poll, as a change does: at the earliest a minute after its last poll ended.
export function wakeNow() {
  const w = readJson<Watcher | null>(WATCHER, null);
  if (!lead(w)) return { watcher: 'not running' };
  // Only run() writes the watcher's own process (isUp), after it set its handler: in a process without one, Node opens its inspector.
  // polled, a watcher's or the one before it's, is missing until the first poll ever ended.
  if (!isUp(w) || w.polled === undefined) return { watcher: 'not woken: it has ended no poll yet' };
  try { process.kill(w.pid, 'SIGUSR1'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return { watcher: 'not running' }; throw e; }
  return { watcher: 'woken', pid: w.pid };
}
