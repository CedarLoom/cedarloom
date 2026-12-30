// The poll of one repository (pollRepo): its config and default branch, its open pull requests with their follow-ups, regenerate
// jobs, review requests, count comments and merges, its security alerts, plans and reverts, and the tasks its closed pull requests end.
import { answerAt, mergesItself } from '@cedarloom/config/config';
import { inMode, NOT_MINE } from '@cedarloom/config/triggers';
import { unguarded } from '@cedarloom/providers/registry';
import { giveWay } from '@cedarloom/shared/free-loop';
import { modeOf, whoseWork } from '@cedarloom/shared/order';
import { authorLogin, writers } from '@cedarloom/shared/precheck';
import { cloneOf, labelsOf, log, message, note, type Poll, repoConfig, repositoryOf } from './common.mts';
import { hostPause } from './host-pause.mts';
import { ownerListsOf } from './merge/land.mts';
import { faultsOf } from './merge/queue-fault.mts';
import { ownersOf } from './merge/reviewers.mts';
import { pollRed } from './poll/default-branch.mts';
import { pollDue } from './poll/due-reads.mts';
import { endPullNotes, pollPull } from './poll/pull.mts';
import { pollFaults } from './poll/queue-faults.mts';
import { branchReads, countOpen, dueOf, LABELS, listCut, MOST, openPulls, type RepoPoll } from './poll/repo.mts';
import { sessionReads } from './poll/sessions.mts';
import { recordOpen, retireClosed } from './records/closed.mts';
import { isOwnAuthor, type Pr } from './records/pull-request.mts';
import { pruneRecords } from './review-record.mts';
import { createLabels } from './select/issue-reads.mts';

export { merge, mergeBase, mergedPast } from './merge/land.mts';
export { cappedRun } from './starts/follow-up.mts';

// The experimental provider lines this watcher process logged, once each: a repository and its experimental providers.
const experimentalLogged = new Set<string>();
// Reads repo and queues each start it finds (queue), which startAll starts once every repository is read.
export async function pollRepo(repo: string, path: string | undefined, poll: Poll) {
  const names = labelsOf(repo);
  const prs = openPulls(repo, poll);
  // A pull request seen open before and gone now was merged or closed, which may free a ready issue: they are read this poll. A full
  // list may leave out pull requests that are still open, also by a count read before it. While the slots of the flow runs are unread no
  // ready issue may start. Until a poll compares them and comes to its ready read, all seen open stay, so a later one finds it.
  const at = repo.toLowerCase(), readable = !poll.slotsUnread, compared = readable && prs.length < MOST;
  const before = poll.openBefore?.get(at) ?? [];
  if (compared && before.some((n) => !prs.some((pr) => pr.number === n))) poll.issuesRead.delete(at);
  poll.openBefore?.set(at, [...new Set([...before, ...prs.map((pr) => pr.number)])]);
  // After those are kept, as it throws where the flow runs cannot be read.
  const scoped = countOpen(repo, prs, poll);
  // Before the config read, so a refused config frees the jobs of merged and closed pull requests too.
  retireClosed(repo, prs, poll);
  const { alertsDue, issuesDue, queued, configRead } = dueOf(repo, poll, prs.length);
  // Set before the config read, so a repository whose config fails or has alerts off reads it for alerts once per alert period only.
  if (alertsDue) poll.alerted.set(repo.toLowerCase(), Date.now());
  if (issuesDue) poll.issuesRead.set(repo.toLowerCase(), Date.now());
  const read = configRead ? repoConfig(repo) : { base: '', defaultHead: null, pushOnly: [], codeowners: undefined, providers: [], cfg: { ...poll.cfg, alerts: { enabled: false } } };
  // Logged once per watcher run: the polls between config reads succeed and would clear a noted line.
  if (!read) {
    if (!poll.empty.has(repo.toLowerCase())) log(`${repo}: no commits yet, skipped`);
    poll.empty.add(repo.toLowerCase());
    poll.pulls.set(repo.toLowerCase(), { repo, polled: new Date().toISOString(), prs: [] });
    return;
  }
  const { base, defaultHead, pushOnly, codeowners, providers, cfg } = read;
  try { pruneRecords(repo, cfg.daysKept, (n) => !prs.some((pr) => pr.number === n) && repositoryOf(repo).pullRequest(repo, n).state !== 'OPEN'); } catch (e) { note(poll, `${repo} review records`, `not pruned: ${message(e)}`, 'warn'); }
  if (configRead) poll.configs.set(repo.toLowerCase(), cfg);
  poll.committed.set(repo.toLowerCase(), cfg.priority);
  // Only a config this poll read names the local layer's providers; without one, continueLimited reads them itself.
  if (configRead) poll.unguarded.set(repo.toLowerCase(), unguarded(cfg.providers));
  const marked = `${repo}: experimental providers, which no repeated check takes from ticket to merge: ${cfg.experimental.map((c) => `${c} ${cfg.providers[c]}`).join(', ')}`;
  if (configRead && cfg.experimental.length && !experimentalLogged.has(marked)) { log(marked, 'warn'); experimentalLogged.add(marked); }
  if (cfg.limits) scoped.limits = cfg.limits;
  // Made or checked only once a worker starts or a merge lists its files.
  let dir: string | undefined;
  const clone = () => (dir ??= cloneOf(repo, path));
  // Before the watcher first sets one or a session looks for cl:session.
  createLabels(repo, LABELS.map(([role, description]) => [names[role], description]), poll);
  const writes = writers((login) => repositoryOf(repo).permission(repo, login));
  // Follow-ups and merges only for the watcher's login, its configured GitHub App's bot (on GitHub repositories), a trustedAuthors login or a code owner (watch.mts outsider).
  const owners = prs.length ? ownersOf(repo, codeowners, poll) : [];
  const repoBot = cfg.providers.repository === 'github' ? poll.appBot ?? null : null;
  // A bot's pull request while the App bot login is not read this poll: it may be the App's.
  const appUnread = (pr: Pr) => cfg.providers.repository === 'github' && poll.appBot === undefined && authorLogin(pr.author?.login).endsWith('[bot]');
  const mergers = [poll.self ?? '', ...(repoBot ? [repoBot] : []), ...cfg.trustedAuthors, ...owners];
  // From the config the triggers read too, so one poll never mixes two modes; a poll that reads none of the repository has its mode too.
  const mode = modeOf(cfg, repo), watchOnly = mode === 'watch', whose = whoseWork(cfg, repo), shared = whose !== 'mine';
  const wholeHeld = watchOnly ? inMode(mode) : shared ? null : NOT_MINE;
  const theirs = (pr: Pr) => whose !== 'all' && !isOwnAuthor(pr.author?.login, poll.self ?? '', repoBot);
  const red = pollRed({ repo, poll, prs, base, defaultHead, cfg, configRead, clone, owners, wholeHeld }, pushOnly);
  const r: RepoPoll = { repo, poll, names, prs, scoped, queued, alertsDue, issuesDue, configRead, base, defaultHead, codeowners, providers, cfg, clone, writes, owners, repoBot, appUnread, mergers, mode, watchOnly, shared, wholeHeld, theirs, ...red, ...branchReads(repo, poll, read), ...sessionReads(repo, path, names, poll), merged: false, updated: false, mergedNumbers: new Set(), faults: prs.length ? faultsOf(repo) : [], queueFixes: new Set(), queueStates: new Map() };
  endPullNotes(r);
  pollFaults(r);
  for (const pr of prs) {
    // Each pull request is judged and acted on in one go; between two, what runs beside the loop goes on.
    await giveWay();
    // After a rate limit the rest of this poll leaves the host alone: the next poll reads the repository again.
    const pause = hostPause(repo, false);
    if (pause) throw new Error(`${pause}, the rest of this repository waits for the next poll`);
    if (!theirs(pr)) pollPull(r, pr);
    else if (!appUnread(pr)) note(poll, `${repo}#${pr.number}`, `skip: by ${authorLogin(pr.author?.login) || 'a deleted account'}, whoseWork ${whose} leaves it alone`);
  }
  poll.pulls.set(repo.toLowerCase(), {
    repo,
    polled: new Date().toISOString(),
    // The sensitive paths that hold a merge: none where the sensitivePaths row does not ask; ownerPaths, each kind of the built-in list with its level and paths.
    ...(configRead ? { merge: mergesItself(cfg.answers), sensitivePaths: answerAt(cfg.answers, 'sensitivePaths', 'critical') === 'ask' ? cfg.sensitivePaths : [], ownerPaths: ownerListsOf(cfg), reviewBots: cfg.reviewBots.logins } : {}),
    ...(listCut(repo, prs, poll) ? { cut: true } : {}),
    prs: prs.filter((pr) => !r.mergedNumbers.has(pr.number)),
  });
  // Its own merges free ready issues in this poll too, and are no news to the next one.
  const open = prs.filter((pr) => !r.mergedNumbers.has(pr.number));
  if (r.mergedNumbers.size && readable) {
    r.prs = open;
    r.issuesDue = true;
    poll.issuesRead.set(at, Date.now());
  }
  if (compared) poll.openBefore?.set(at, open.map((pr) => pr.number));
  try { recordOpen(repo, open, poll); } catch (e) { note(poll, `${repo} CI and review times`, `not recorded: ${message(e)}`, 'warn'); }
  pollDue(r);
}
