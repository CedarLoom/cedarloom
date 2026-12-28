// retries.json: what `cedarloom retry` left for the next worker of an issue or a pull request, by key(repo, n), for 90 days.
import { join } from 'node:path';
import { DIR, edited, HOUR, key, log, message, readJson, writeJson } from '../common.mts';

const RETRIES = join(DIR, 'retries.json');
// at: when the owner asked. branch: the branch an issue's next runs build on. after: the time of the pull request's newest text then, by
// the host's clock, after which a counted follow-up uses the retry up. note: the owner's hint, until a worker's brief held it.
export type Retry = { at: string; branch?: string; after?: string; note?: string };

// The retry the owner asked for on issue or pull request n of repo. Where retries.json cannot be read, none.
export function retryOf(repo: string, n: number): Retry | undefined {
  try { return readJson<Record<string, Retry>>(RETRIES, {})[key(repo, n)]; } catch (e) { log(`retries.json not read: ${message(e)}`, 'warn'); return undefined; }
}
export function recordRetry(repo: string, n: number, retry: Omit<Retry, 'at'>) {
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  edited(RETRIES, () => {
    const kept = Object.entries(readJson<Record<string, Retry>>(RETRIES, {})).filter(([, r]) => r.at >= since);
    writeJson(RETRIES, { ...Object.fromEntries(kept), [key(repo, n)]: { ...retry, at: new Date().toISOString() } });
  });
}
// The hints no worker of the task with keys (caps.mts keysOf) got yet, each with its key.
export type Hint = { key: string; note: string };
export function hintsOf(keys: string[]): Hint[] {
  try {
    const all = readJson<Record<string, Retry>>(RETRIES, {});
    return keys.flatMap((k) => { const note = Object.hasOwn(all, k) ? all[k]?.note : undefined; return note === undefined ? [] : [{ key: k, note }]; });
  } catch (e) { log(`retries.json not read, its hints wait for the next worker: ${message(e)}`, 'warn'); return []; }
}
// Drops hints, which a worker's brief holds now; one the owner wrote meanwhile stays.
export function dropHints(hints: Hint[]) {
  if (hints.length) try {
    edited(RETRIES, () => {
      const all = readJson<Record<string, Retry>>(RETRIES, {});
      for (const { key: k, note } of hints) if (all[k]?.note === note) delete all[k].note;
      writeJson(RETRIES, all);
    });
  } catch (e) { log(`retries.json not written, the next worker gets its hint again: ${message(e)}`, 'warn'); }
}
