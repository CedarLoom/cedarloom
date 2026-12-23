// The wake of the watcher after a write.
import { pluginInstall, watcher } from './plugin.mts';

// Wakes an installed watcher for a poll; the file is written, so a failed wake only delays the change to its next poll.
// log: where its line goes, stderr beside a --json answer.
export function wake(log = console.log) {
  if (!pluginInstall()) return;
  try { log(`watcher: ${String(watcher('poll')['watcher'])}`); } catch (e) { console.error(`warning: the watcher was not woken, it reads the change on its next poll: ${(e as Error).message}`); }
}
