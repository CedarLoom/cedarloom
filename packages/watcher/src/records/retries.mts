// retries.json: what `cedarloom retry` left for the next worker of an issue or a pull request, by at(repo, n, on), for 90 days.
import { join } from 'node:path';
import { sameRepo } from '@cedarloom/shared/repository';
import { DIR, edited, HOUR, type Item, key, log, message, readJson, writeJson } from '../common.mts';

const RETRIES = join(DIR, 'retries.json');
// at: when the owner asked. branch: the branch an issue's next runs build on. head: its commit on origin then, null without one, until a run
// started there. after: the time of the pull request's newest text then, by
// the host's clock, after which a counted follow-up uses the retry up. note: the owner's hint, until a worker's brief held it.
export type Retry = { at: string; branch?: string; head?: string | null; after?: string; note?: string };
// On some hosts an issue and a pull request have the same number.
const at = (repo: string, n: number, on: Item) => (on === 'issue' ? key(repo, n) : key(repo, n).replace('#', '!'));

// The retry the owner asked for on issue or pull request n of repo. Null where retries.json cannot be read.
export function retryOf(repo: string, n: number, on: Item): Retry | undefined | null {
  try { return readJson<Record<string, Retry>>(RETRIES, {})[at(repo, n, on)]; } catch (e) { log(`retries.json not read: ${message(e)}`, 'warn'); return null; }
}
export function recordRetry(repo: string, n: number, on: Item, retry: Omit<Retry, 'at'>) {
  const since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  edited(RETRIES, () => {
    const kept = Object.entries(readJson<Record<string, Retry>>(RETRIES, {})).filter(([, r]) => r.at >= since);
    writeJson(RETRIES, { ...Object.fromEntries(kept), [at(repo, n, on)]: { ...retry, at: new Date().toISOString() } });
  });
}
// A run of issue n started on the branch its retry names: its own pushes move that branch from here on.
export function startedRetry(repo: string, n: number) {
  try {
    edited(RETRIES, () => {
      const all = readJson<Record<string, Retry>>(RETRIES, {}), retry = all[at(repo, n, 'issue')];
      if (retry?.head === undefined) return;
      delete retry.head;
      writeJson(RETRIES, all);
    });
  } catch (e) { log(`${repo}#${n}: retries.json not written, so its next run may wait for another retry: ${message(e)}`, 'warn'); }
}
type Task = { repo: string; tracker?: string; issue?: number; pr?: number };
// The hints no worker of job's task got yet, each with its key: of its pull request, and of its issue and those of the other jobs on that pull request.
export type Hint = { key: string; note: string };
export function hintsOf(job: Task, jobs: Task[]): Hint[] {
  const { repo, pr } = job, on = pr === undefined ? [job] : [job, ...jobs.filter((j) => sameRepo(j.repo, repo) && j.pr === pr)];
  const keys = new Set([...on.flatMap((j) => (j.issue === undefined ? [] : [at(j.tracker ?? j.repo, j.issue, 'issue')])), ...(pr === undefined ? [] : [at(repo, pr, 'pull request')])]);
  try {
    const all = readJson<Record<string, Retry>>(RETRIES, {});
    return [...keys].flatMap((k) => { const note = Object.hasOwn(all, k) ? all[k]?.note : undefined; return note === undefined ? [] : [{ key: k, note }]; });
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
