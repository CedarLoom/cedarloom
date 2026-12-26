// restarts.json: the heads the watcher's conflict follow-ups named (Restart), by key(repo, n), for 90 days.
import { join } from 'node:path';
import { DIR, edited, HOUR, key, log, message, readJson, writeJson } from '../common.mts';
import { type Restart, RESTART_SLACK } from '../merge/comments.mts';

const RESTARTS = join(DIR, 'restarts.json');
// The heads the watcher's conflict follow-ups named on pull request n of repo; null where restarts.json cannot be read, so the
// follow-up counts run over the pull request's life.
export function restartsOf(repo: string, n: number): Restart[] | null {
  try { return readJson<Record<string, Restart[]>>(RESTARTS, {})[key(repo, n)] ?? []; } catch (e) { log(`restarts.json not read: ${message(e)}`, 'warn'); return null; }
}
// Records a head a conflict follow-up names, before its comment: a post that fails keeps it. A write that fails loses the record and
// is logged: decide reads the comment, once posted, as the same restart or an earlier one, and a follow-up whose comment failed too
// is one no count reads.
export function restarted(repo: string, n: number, named: Omit<Restart, 'at'>) {
  const k = key(repo, n);
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  const record = { ...named, at: new Date(Date.now() - RESTART_SLACK).toISOString() };
  try {
    // Under its lock: one file holds every pull request's records, and a second watcher's write must not drop this one's.
    edited(RESTARTS, () => {
      const all = readJson<Record<string, Restart[]>>(RESTARTS, {});
      all[k] = [...(all[k] ?? []), record];
      const kept = Object.fromEntries(Object.entries(all).map(([id, list]) => [id, list.filter((r) => r.at >= since)] as const).filter(([, list]) => list.length));
      writeJson(RESTARTS, kept);
    });
  } catch (e) {
    log(`restarts.json not written, ${k} lost a restart record: ${message(e)}`, 'error');
  }
}
