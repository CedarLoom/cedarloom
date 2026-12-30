// What a poll reads before its repositories: the owner's queue, the heads and lists in one call, the GitHub App's bot; and the repositories no longer watched.
import { workerTools } from '@cedarloom/providers/session/registry';
import { sameRepo } from '@cedarloom/shared/repository';
import { COMMIT, type Config, edited, type Job, labelsOf, log, mappedOf, type Memory, message, missingJob, namesOf, note, noteHeld, ownState, QUEUE, type Queued, readJson, repositoryOf, trackerOf, watched, watchEntries, writeJobs, writeJson } from '../common.mts';
import { entryOf, type Place, resolve } from '../queue.mts';
import { holdingBlockers } from '../select/issue-reads.mts';
import { markRed } from '../select/red.mts';
import { ended, endWaits, provider } from '../starts.mts';
import { readBeside } from './read-ahead.mts';

// The owner's queue (queue.json), read as ready issues are: at start, every 10 minutes, on `poll` (which the cedarloom command's queue
// edits send) and on the next poll after a queued start found no room. Gives the issues it starts by the repository they build in
// (queue.mts resolve): a watched repository's own, and an outside tracker's that the user config's providers.issueMap maps to a watched
// repository, with that tracker; logs each held entry once and takes its closed entries out of the file. A file that cannot be read
// holds the queue, logged.
export function readQueue(repos: [string, string | undefined][], memory: Memory): Map<string, Queued[]> {
  const found = new Map<string, Queued[]>();
  let entries: unknown;
  try { entries = readJson<unknown>(QUEUE, []); } catch (e) { note(memory, 'queue', `not read: ${message(e)}`, 'warn'); return found; }
  if (!Array.isArray(entries) || !entries.every((e) => typeof e === 'string')) { note(memory, 'queue', 'not read: not a list of issues', 'warn'); return found; }
  memory.seen.delete('queue');
  const watched = new Map(repos.map(([repo]) => [repo.toLowerCase(), repo]));
  const place: Place = (tracker) => {
    const own = watched.get(tracker.toLowerCase()), mapped = mappedOf(tracker);
    if (own !== undefined && mapped) return `${tracker} is both a watched repository and a providers.issueMap key`;
    if (own !== undefined) return { repo: own };
    if (!mapped) return `${tracker} is not watched and not in providers.issueMap`;
    return watched.get(mapped.repo.toLowerCase()) === undefined ? `${tracker} maps to ${mapped.repo}, which is not watched` : { repo: watched.get(mapped.repo.toLowerCase()) as string };
  };
  type Issue = Omit<Queued, 'queued'> & { state: string; pulled: boolean };
  const read = new Map<string, Issue>();
  // A queued issue: its state, text, labels and the pull requests that close it, read through its tracker's provider.
  const issue = (ref: string) => {
    const { tracker = '', n = 0, key = false } = entryOf(ref) ?? {};
    const at = place(tracker);
    if (typeof at === 'string') throw new Error(at);
    const k = ref.toLowerCase();
    if (!read.has(k)) {
      const found = trackerOf(tracker).issue(tracker, n);
      if (!found) throw new Error(`${ref} is no issue`);
      // An open pull request from the repository itself that closes it (a worker's `Closes` line links one; an outsider's comes from a fork).
      const pulled = found.closedBy.some((p) => p.state === 'OPEN' && !p.isCrossRepository);
      const outside = sameRepo(at.repo, tracker) ? {} : { tracker, key };
      read.set(k, { number: n, title: found.title, state: found.state, labels: found.labels.map((name) => ({ name })), ...(found.assignees ? { assignees: found.assignees } : {}), createdAt: found.createdAt, updatedAt: found.updatedAt, body: found.body, pulled, ...outside });
    }
    return { repo: at.repo, tracker, key, n, ...(read.get(k) as Issue) };
  };
  const { start, held, closed } = resolve(entries, (ref) => {
    const i = issue(ref);
    return { open: i.state === 'OPEN', labels: i.labels.map((l) => l.name), pulled: i.pulled, blockers: () => holdingBlockers(i.tracker, i.n, i.key) };
  }, place, labelsOf);
  for (const entry of entries) {
    const why = held.find((h) => h.entry === entry);
    if (why) noteHeld(memory, `queue ${entry}`, `held: ${why.reason}`);
    else memory.seen.delete(`queue ${entry}`);
  }
  if (closed.length) {
    // Read again, under the lock the cedarloom command's edits take. A failed write leaves them for the next poll.
    try {
      edited(QUEUE, () => writeJson(QUEUE, readJson<string[]>(QUEUE, []).filter((e) => !closed.some((c) => c.toLowerCase() === e.toLowerCase()))));
      log(`queue: ${closed.join(', ')} closed, out of the queue`);
    } catch (e) { log(`queue: ${closed.join(', ')} closed, not taken out: ${message(e)}`, 'warn'); }
  }
  for (const { ref, position, head } of start) {
    const { repo, n, title, labels, assignees, createdAt, updatedAt, body, tracker, key } = issue(ref);
    const outside = sameRepo(repo, tracker) ? {} : { tracker, key };
    found.set(repo.toLowerCase(), [...(found.get(repo.toLowerCase()) ?? []), { number: n, title, labels, ...(assignees ? { assignees } : {}), createdAt, updatedAt, body, queued: position, ...(head ? { head } : {}), ...outside }]);
  }
  return found;
}

// The most pull requests the count query lists in one query (readHeads).
const LISTED = 500;

// Each watched repository's default branch, whether its newest commit is red, into memory.red before any start, and its number of open
// pull requests into memory.open, and that commit into memory.heads: one read (openPullRequests) per 50 repositories of one repository provider. A repository with open
// pull requests at the last read also gets their list, as gh pr list gives it, into memory.lists: the count then plus 10, newest first,
// below 100 at that read (pollRepo). An archived repository goes into memory.archived instead. A read that fails, and a repository whose providers cannot be read, leave
// those repositories red as their last read had them, and without a count or list.
export async function readHeads(repos: [string, string | undefined][], memory: Memory) {
  const open = (memory.open ??= new Map()), lists = (memory.lists ??= new Map()), heads = (memory.heads ??= new Map());
  // Kept where a read fails.
  const archived = (memory.archived ??= new Set());
  const before = new Map(open);
  open.clear();
  lists.clear();
  heads.clear();
  const byProvider = new Map<string, [string, string | undefined][]>();
  for (const entry of repos) {
    let name: string;
    try { name = namesOf(entry[0]).repository; } catch (e) { note(memory, `${entry[0]} providers`, `not read, its default branch taken as at its last read: ${message(e)}`, 'warn'); continue; }
    memory.seen.delete(`${entry[0]} providers`);
    byProvider.set(name, [...(byProvider.get(name) ?? []), entry]);
  }
  for (const [provider, group] of byProvider) for (let i = 0; i < group.length; i += 50) {
    const part = group.slice(i, i + 50);
    // The size of each list asked, 0 for none: at most LISTED pull requests a query, so it stays well below GitHub's node limit, which
    // counts each list's labels, checks and files as asked; a repository past it lists by gh pr list (pollRepo).
    let left = LISTED;
    const asked = part.map(([repo]) => {
      const last = before.get(repo.toLowerCase()) ?? 0;
      // A list of 100 comes back full every time: gh pr list reads it.
      const n = last && last < 100 ? Math.min(100, last + 10) : 0;
      if (n > left) return 0;
      left -= n;
      return n;
    });
    const at = new Date().toISOString();
    try {
      const first = part[0]![0], found = await readBeside(first, `heads ${provider} ${i}`, () => repositoryOf(first).openPullRequests(part.map(([repo], j) => ({ repo, list: asked[j] ?? 0 }))));
      part.forEach(([repo], j) => {
        const got = found[j];
        const lower = repo.toLowerCase();
        if (got?.archived) {
          if (!archived.has(lower)) log(`${repo}: archived, not polled; to stop watching it: cedarloom watch remove ${repo}`);
          archived.add(lower);
          markRed(memory.red, repo, null);
          return;
        }
        archived.delete(lower);
        if (typeof got?.count === 'number') open.set(repo.toLowerCase(), got.count);
        if (got?.prs && asked[j]) lists.set(repo.toLowerCase(), { prs: got.prs, asked: asked[j] ?? 0 });
        const head = got?.head;
        if (head) heads.set(repo.toLowerCase(), { ...head, at });
        markRed(memory.red, repo, head && COMMIT.test(head.oid) ? { oid: head.oid, state: ownState(repo, head.oid, head.state).state } : null);
      });
      memory.seen.delete(`default branches ${provider} ${i}`);
    } catch (e) { note(memory, `default branches ${provider} ${i}`, `not read, taken as at their last read: ${message(e)}`, 'warn'); }
  }
}

const APP_BOT_TTL = 60 * 60_000;
const APP_BOT_RETRY = 5 * 60_000;
const APP_BOT_KEEP = 6 * APP_BOT_TTL;
// Resolves and caches the configured GitHub App's canonical <slug>[bot] login from GET /app (user config only), refreshed hourly.
// Null without an App. Fails closed (undefined, which counts as no bot) on any error so no bot login is ever guessed from pull request
// or issue metadata, and a check that would end for good on a missing login can wait for the next poll. A failed refresh keeps the
// login GET /app gave for the same App and key up to APP_BOT_KEEP after it was read, and a failed lookup is tried again after
// APP_BOT_RETRY, not on every poll.
export function resolveAppBot(memory: Memory): string | null | undefined {
  let app: ReturnType<typeof workerTools.configuredApp>;
  try { app = workerTools.configuredApp(); } catch (e) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    note(memory, 'github app bot login', `not read: ${message(e)}`, 'warn');
    return undefined;
  }
  if (!app) {
    delete memory.appBotCache;
    delete memory.appBotRetry;
    memory.seen.delete('github app bot login');
    return null;
  }
  const key = `${app.client}\0${process.env['GH_HOST'] || 'github.com'}\0${JSON.stringify(app.key)}`;
  const cached = memory.appBotCache?.key === key && Date.now() - memory.appBotCache.at < APP_BOT_KEEP ? memory.appBotCache : undefined;
  if (cached && Date.now() - cached.at < APP_BOT_TTL) return cached.login;
  if (memory.appBotRetry?.key === key && Date.now() - memory.appBotRetry.at < APP_BOT_RETRY) return cached?.login;
  try {
    const login = workerTools.appBotLogin(app);
    memory.appBotCache = { key, login, at: Date.now() };
    delete memory.appBotRetry;
    memory.seen.delete('github app bot login');
    return login;
  } catch (e) {
    if (!cached) delete memory.appBotCache;
    memory.appBotRetry = { key, at: Date.now() };
    note(memory, 'github app bot login', `not read: ${message(e)}${cached ? `, the last one (${cached.login}) kept` : ''}`, 'warn');
    return cached?.login;
  }
}

// A repository of a watched owner's listing whose poll failed with a new error may be gone (deleted or renamed): its owner is listed again
// now, unless this poll listed it already, and one the new listing leaves out is dropped from this poll's repositories, so pulls.json
// loses it. One its own entry watches is kept: its error is a config mistake the owner must see. A listing that fails keeps the last one
// (watched), so a transient error drops nothing, and an error that repeats waits for the hourly listing.
export function dropUnlisted(cfg: Config, memory: Memory, listedFrom: number, repos: [string, string | undefined][], failed: string[]) {
  const entries = watchEntries(cfg);
  const owners = new Set(failed.filter((r) => !entries.has(r)).map((r) => r.split('/')[0] ?? ''));
  const stale = [...owners].flatMap((o) => { const listing = memory.discovered.get(o); return listing && listing.at < listedFrom ? [listing] : []; });
  if (!stale.length) return repos;
  for (const listing of stale) listing.at = 0;
  const still = new Set(watched(cfg, memory).map(([repo]) => repo.toLowerCase()));
  return repos.filter(([repo]) => {
    if (still.has(repo.toLowerCase())) return true;
    log(`${repo}: not listed by its owner any more, dropped from the watcher's state`);
    memory.seen.delete(repo);
    return false;
  });
}

// The jobs of the repositories dropUnlisted dropped (which) end with them: each unhandled one is stopped where it runs and marked
// handled, so no poll checks, continues or reports it again. One whose stop fails may still run: it keeps its slot and is marked
// unlisted, as no later poll drops the repository again, and each poll tries the stop again before it reads the jobs.
export function endUnlisted(jobs: Job[], which: (job: Job) => boolean) {
  const unlisted = jobs.filter((j) => !j.handled && which(j));
  for (const job of unlisted) {
    try { provider(job.sessionProvider, 'stop', job.job); } catch (e) {
      if (!missingJob(e)) {
        job.unlisted = true;
        log(`${job.repo}: worker ${job.job} not stopped, tried again next poll: ${message(e)}`, 'warn');
        continue;
      }
    }
    job.stopped = true;
    job.handled = true;
    ended(job, 'stopped', { status: 'stopped', result: null, reason: 'stopped by the watcher: its repository is not listed by its owner any more' });
    endWaits(job, Date.now());
    log(`${job.repo}: worker ${job.job} ended, its repository is not listed by its owner any more`);
  }
  if (unlisted.length) writeJobs(jobs);
}
