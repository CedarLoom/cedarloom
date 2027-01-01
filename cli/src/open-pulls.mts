// The owner's open pull requests as overview and pr list them: the host's open lists and follow-up comments with the watcher's notes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitsForMerge } from '@cedarloom/config/grade';
import { checkStates } from '@cedarloom/config/merge';
import { authorLogin } from '@cedarloom/shared/precheck';
import { type Watch } from '@cedarloom/shared/order';
import { hostEach, type Labels, stateFolder } from './plugin.mts';
import { newestOnly, type PolledPulls, type PrCheck, unchanged } from './polled-pulls.mts';
import { allGreen, labelled } from './pulls.mts';
import { readAt, storedEach } from './stored.mts';
import { warn } from './values.mts';
import { listsAll, ownAuthors } from './whose.mts';
import { isObject } from '@cedarloom/shared/is-object';

// owner.json, which the watcher writes as it labels a pull request needs-human (ownerLabel in the plugin's packages/watcher/src/common.mts): by
// owner/repo#n in lower case, the line it logged for it and, for a worker it stopped past its usage cap, that cap's metric, else null.
type Owned = { reason: string; cap: string | null };
export function ownerReasons(): Map<string, Owned> {
  const file = join(stateFolder(), 'owner.json');
  let owned: unknown = {};
  try { owned = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  const entries = isObject(owned) ? Object.entries(owned) : null;
  if (!entries?.every(([, o]) => isObject(o) && typeof o['reason'] === 'string' && (o['cap'] === null || typeof o['cap'] === 'string'))) throw new Error(`${file}: not the watcher's needs-human reasons`);
  return new Map(entries.map(([k, o]) => [k.toLowerCase(), o as Owned]));
}

// Why a pull request with the needs-human label waits, null without the label.
export const needsHumanOf = (pr: { labels: { name: string }[] }, key: string, label: string, owned: Map<string, Owned>): Owned | null =>
  (labelled(pr, label) ? owned.get(key.toLowerCase()) ?? { reason: 'needs-human, reason not logged', cap: null } : null);

// Whether cedarloom merge may take pull request key: it lacks the needs-human label, or the watcher set it because the merge alone waits
// for the owner, at this head. An unreadable owner.json names no such label.
export function takenByMerge(pr: { labels: { name: string }[]; headRefOid: string }, key: string, label: string): boolean {
  if (!labelled(pr, label)) return true;
  try { return waitsForMerge(ownerReasons().get(key.toLowerCase())?.reason ?? '', pr.headRefOid); } catch { return false; }
}

// The follow-up comment the watcher posts and counts (countLine and COUNT in the plugin's packages/watcher/src/merge/comments.mts).
const FOLLOW_UP = /^CedarLoom follow-up \d+ of \d+\b/;
export const followUpsOf = (comments: { author: string | null; body: string }[], login: string) => comments.filter((c) => c.author === login && FOLLOW_UP.test(c.body)).length;
// The checks of a review bot (reviewBots.logins), which the watcher never waits on: a check outside a workflow that one of them wrote.
export const isBotCheck = (bots: string[]) => (c: PrCheck) => !c.workflow && !!c.by && bots.some((b) => authorLogin(b) === authorLogin(c.by));
// The state of a pull request head's checks: none, success (allGreen), failure where a run ended not green, else pending.
// shortcut: an older failed run of a check that runs again reads as failure; pick the newest run of each, as allGreen does, if that misleads.
export const checksState = (checks: PrCheck[]) => (!checks.length ? 'none' : allGreen(checks) ? 'success' : checks.some((c) => checkStates([c])[0]?.state === 'red') ? 'failure' : 'pending');

type OpenPr = { number: number; title: string; url: string; headRefName: string; author: { login: string } | null; mergeStateStatus: string; reviewDecision: string; labels: { name: string }[]; checks: PrCheck[]; createdAt?: string | null };
type Sources = { cfg: Watch; login: string; names: Map<string, Labels | Error>; polled: PolledPulls | null; owned: Map<string, Owned>; watcher: (key: string) => string | null; local: boolean };
type OpenLists = ({ count?: number | null; prs: OpenPr[] | null } | null)[];
// Whether who wrote pr's checks can change its row, where the list read left out who wrote a check outside a workflow: a green one, beside
// another check that is no bot's, leaves the check state and the bot checks the same, whoever wrote it.
const needsAuthors = (pr: OpenPr, bots: string[]) => {
  const isBot = isBotCheck(bots), unnamed = (c: PrCheck) => !c.workflow && !c.by;
  const unknown = pr.checks.filter(unnamed);
  return unknown.length > 0 && !(allGreen(unknown) && pr.checks.some((c) => !unnamed(c) && !isBot(c)));
};
// The open pull requests of each of repos: the watcher's last poll's, else the host's, which local never asks. A poll that read the lists
// without who wrote each check cannot tell a review bot's, so where the config names bots and that can change a row the host is asked.
async function openLists(repos: string[], polled: PolledPulls | null, local: boolean): Promise<(OpenLists | Error)[]> {
  const buckets = repos.map((repo) => {
    const bucket = local ? polled?.fresh.get(repo.toLowerCase()) : unchanged(polled, repo);
    const bots = bucket?.reviewBots ?? [];
    return local || !bots.length || !bucket!.prs.some((p) => needsAuthors(p, bots)) ? bucket : undefined;
  });
  const missing = repos.filter((_, k) => !buckets[k]);
  const asked = local ? [] : await hostEach<OpenLists>('repository', 'openPullRequests', missing.map((repo) => ({ repo, args: [[{ repo, list: 100 }]] })));
  let next = 0;
  return buckets.map((bucket, k) => {
    const list = bucket ? [{ prs: bucket.prs }] : asked[next++] ?? [];
    if (bucket || (!local && !(list instanceof Error))) readAt(repos[k]!, bucket?.polled);
    // shortcut: the newest 100 open pull requests only; read on once a repository has more.
    if (!(list instanceof Error)) newestOnly(repos[k]!, bucket ? bucket.cut : (list[0]?.count ?? 0) > 100, bucket?.prs.length ?? 100);
    return list;
  });
}

// The user's own open pull requests in repos (ownAuthors), each with its head branch and the follow-ups login wrote on it, and those with the
// needs-human label, of every author where whoseWork is all, both by repository and number. A read that fails warns.
export async function openRows(repos: string[], { cfg, login, names, polled, owned, watcher, local }: Sources) {
  const value = <T,>(answer: T | Error | undefined, what: string): T | undefined => {
    if (answer instanceof Error) warn(`${what} not read: ${answer.message}`);
    return answer instanceof Error ? undefined : answer;
  };
  const [read, own] = await Promise.all([openLists(repos, polled, local), ownAuthors(repos, warn)]);
  const open = repos.flatMap((repo, k) => (value(read[k], `${repo}: open pull requests`)?.[0]?.prs ?? []).map((p) => ({ repo, p })));
  const isMine = ({ repo, p }: (typeof open)[number]) => own.get(repo)?.(p.author?.login) ?? false;
  const mine = open.filter(isMine);
  const comments = await storedEach<{ author: string | null; body: string }[]>('issues', 'comments', mine.map(({ repo, p }) => ({ repo, args: [repo, p.number, false] })));
  const byNumber = (a: { repo: string; number: number }, b: { repo: string; number: number }) => a.repo.localeCompare(b.repo) || a.number - b.number;
  const rows = mine.map(({ repo, p }, k) => {
    const key = `${repo}#${p.number}`.toLowerCase();
    const reason = needsHumanOf(p, key, (names.get(repo) as Labels).needsHuman, owned);
    const found = value(comments[k], `${repo}#${p.number}: comments`);
    const isBot = isBotCheck(polled?.fresh.get(repo.toLowerCase())?.reviewBots ?? []);
    const botRuns = p.checks.filter(isBot);
    const row = {
      repo, number: p.number, title: p.title, url: p.url,
      createdAt: typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : null,
      checks: checksState(p.checks.filter((c) => !isBot(c))), mergeState: p.mergeStateStatus.toLowerCase(),
      // The review bots' checks not green, which the watcher does not wait on.
      botChecks: [...new Set(botRuns.map((c) => c.name))].filter((name) => !allGreen(botRuns.filter((c) => c.name === name))).sort(),
      // null where no review is required.
      review: p.reviewDecision ? p.reviewDecision.toLowerCase() : null,
      watcher: watcher(key),
      // null where the comments were not read.
      followUps: found ? followUpsOf(found, login) : null,
      needsOwner: reason?.reason ?? null,
      // Its needs-human label came from the stop of its worker past its usage cap of metric cap, which `cap` lifts.
      capped: (reason?.cap ?? null) !== null,
      cap: reason?.cap ?? null,
    };
    return { row, branch: p.headRefName };
  }).sort((a, b) => byNumber(a.row, b.row));
  const needsHuman = open.filter((o) => listsAll(cfg, o.repo) || isMine(o)).filter(({ repo, p }) => labelled(p, (names.get(repo) as Labels).needsHuman)).map(({ repo, p }) => ({ repo, number: p.number, title: p.title, url: p.url })).sort(byNumber);
  return { rows, needsHuman };
}
