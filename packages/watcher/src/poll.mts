// The poll of one repository (pollRepo): its config and default branch, its open pull requests with their follow-ups, regenerate
// jobs, review requests, count comments and merges, its security alerts, plans and reverts, and the tasks its closed pull requests end.
import { sep } from 'node:path';
import { inScope, type LabelRole, levelAt, levelFor } from '@cedarloom/config/config';
import { GRADE_HIGH, gradeComment, inHours } from '@cedarloom/config/grade';
import { checkStates } from '@cedarloom/config/merge';
import { keep } from '@cedarloom/config/policy';
import { inActiveHours } from '@cedarloom/config/triggers';
import { holdsHuman, ownerCleared } from '@cedarloom/config/verdict';
import { blockedPaths } from '@cedarloom/contracts/owner-paths';
import type { BranchRules, ComparedFile, Thread } from '@cedarloom/contracts/tracker';
import { budget, unguarded } from '@cedarloom/providers/registry';
import { hookFreeGit } from '@cedarloom/shared/git';
import { onOf } from '@cedarloom/shared/metrics';
import { limitsOf, sessionOf } from '@cedarloom/shared/order';
import { authorLogin, writers } from '@cedarloom/shared/precheck';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { keptBranchRules } from './branch-rules.mts';
import { applied, capOf } from './caps.mts';
import { askOf, branchKey, cloneOf, comment, COMMIT, commitDate, cwds, dropLabel, headChecks, homeOf, isPaused, type Job, key, labelsOf, log, message, namesOf, note, noteHeld, notes, noTried, noTriesOf, own, ownerLabel, ownerLift, ownerStep, type OwnerStep, type Poll, repoConfig, repositoryOf, restartsOf, type Role, sameLabel, trackerOf, writeJobs } from './common.mts';
import { chose, defaulted, labelTimes, ownerAnswer, texts, withBot } from './ends.mts';
import { pollIssues, pollShape, releaseStaleClaims } from './issues.mts';
import { conflicted, countLine, PAUSED, reviewLine, startedLine, TOOK } from './merge/comments.mts';
import { mergeGrade, prRisk } from './merge/grade.mts';
import { mergeHold } from './merge/hold.mts';
import { baseLinks, baseTipOf, holdsTip, isOwnerKind, landedFiles, manifestHolds, merge, mergeBase, mergedAtNever, NextPoll, ownerListsOf } from './merge/land.mts';
import { type Hold, holdLine, MERGE_HELD, mergeHolds, verifiedTree } from './merge/merge-before.mts';
import { labelsAddedBy, type Release, releaseCause, releaseOf, releasePasses } from './merge/release.mts';
import { ownSince, postFindings, reviewGate } from './merge/review-gate.mts';
import { ownersOf, requestReviews } from './merge/reviewers.mts';
import { pollPlans } from './plan.mts';
import { MATCHABLE, type Worktree, worktreesOf } from './poll/sessions.mts';
import { closeLine, pollAfterMerge, retireClosed } from './records/closed.mts';
import { flowRunsOf, listedOf, runsOf } from './records/flow-runs.mts';
import { type Decision, hasLabel, isOwnAuthor, type Pr, type Text, type Trust } from './records/pull-request.mts';
import { prKeys, prTaken } from './records/takes.mts';
import { inFull, pruneRecords } from './review-record.mts';
import { gateDecision, type GateHolder, ownerGate, takeMoved, unsandboxed } from './run-journal.mts';
import { pollAnalyze } from './runs.mts';
import { flowHooks } from './runs/ended.mts';
import { isFlowRun, issueHome, mergeHead, openFlowRuns, redOf, runsNoReviews, stackParent } from './runs/facts.mts';
import { pickAt, pickTemplate } from './runs/plan.mts';
import { ALERT_POLL, pollAlerts } from './select/alert-runs.mts';
import { followChains } from './select/chains.mts';
import { factsOf } from './select/issue-reads.mts';
import { failedLogs, failedRuns, fixRed, holdsRed, markRed, newestRuns, pollWorkflows, type RedFix, redLine, redRun, rerunAll, rerunLogs, withLogs } from './select/red.mts';
import { stacksOn } from './stack.mts';
import { admitted, endWaits, markStopped, provider, queue, resolveRoomBeforeStart, scopeHeld, startWorker } from './starts.mts';
import { movedReviews, reviewAfterOf, reviewBrief } from './starts/brief.mts';
import { reruns, type WorkflowRun } from './starts/failed-runs.mts';
import { cappedRun, counted, countJob, startFollowUp, startRegenerate } from './starts/follow-up.mts';
import { fireTriggers } from './trigger-runner.mts';
import { decide, fixesBots, greenWait, held, heldThreads, isRed, lastPost, releaseComment, sessionEnd, staleSession, withoutBots, WORKTREE_MINUTES } from './watch.mts';

export { merge, mergeBase, mergedAtNever } from './merge/land.mts';
export { closeLine } from './records/closed.mts';
export { cappedRun } from './starts/follow-up.mts';

// The pull request's unresolved review threads, each by its opening comment; one without a readable author counts as a person's.
const reviewThreads = (repo: string, n: number) => repositoryOf(repo).unresolvedThreads(repo, n);
// Whether a commit of the pull request may have no verified signature. GitHub lists a pull request's first 250 commits only, so a
// full listing counts too: its worker checks every commit locally and re-signs.
function unverified(repo: string, n: number) {
  const verified = repositoryOf(repo).commitVerifications(repo, n);
  return verified.length >= 250 || verified.includes('false');
}
// The labels the watcher creates in each repository it polls, by role, with their descriptions: those it sets and reads, with --force;
// and the label of an accepted plan item that is no ready spec, and uncapped, without it, so an owner's color and description stay.
const FORCED: [LabelRole, string][] = [['session', 'A session works on this pull request'], ['needsHuman', 'Waits for the owner'], ['fromBacklog', "A backlog run's plan: nothing changed. The owner accepts its items or closes it."], ['fromMaintain', "A maintain run's plan: nothing changed. The owner accepts its items or closes it."], ['planAccepted', 'The owner accepts the plan: its accepted items are filed as issues.']];
const KEPT: [LabelRole, string][] = [['plan', 'CedarLoom may read and plan the issue and ask on it; it does not start work.'], ['uncapped', 'Lifts the usage caps of this task when a writer adds it']];
// The experimental provider lines this watcher process logged, once each: a repository and its experimental providers.
const experimentalLogged = new Set<string>();
// Reads repo and queues each start it finds (queue), which startAll starts once every repository is read.
export function pollRepo(repo: string, path: string | undefined, poll: Poll) {
  const names = labelsOf(repo);
  // By this poll's count of them (readHeads): none costs no call, and a list of the count plus 10 one GraphQL point up to 49 asked, where 100 cost three
  // (GitHub prices a list by the number it asks for). A list the count leaves full, or one without a count, is read up to 200.
  const list = (limit: number): Pr[] => repositoryOf(repo).openPullRequestList(repo, limit);
  const count = poll.open?.get(repo.toLowerCase());
  const limit = count === undefined ? 200 : Math.min(200, count + 10);
  // The list the count query brought (readHeads), where it holds all of them.
  const listed = poll.lists?.get(repo.toLowerCase());
  let prs = count === 0 ? [] : listed && listed.prs.length < listed.asked ? listed.prs : list(limit);
  if (count && limit < 200 && prs.length === limit) prs = list(200);
  // shortcut: the newest 200 open pull requests only; page through gh api once a watched repository has more.
  if (prs.length === 200) note(poll, `${repo} pull requests`, 'only the newest 200 open pull requests are watched', 'warn');
  // Oldest first: the conflicts an owner's merge leaves are resolved in pull request order.
  prs.sort((a, b) => a.number - b.number);
  // Only the pull requests the watcher's workers opened count toward maxOpenPullRequests: one a job of jobs.json other than a follow-up
  // opened, by its number or, before it is linked, its branch, and one on the branch of a worker that runs.
  const worker = (pr: Pick<Pr, 'number' | 'headRefName' | 'isCrossRepository'>) => !pr.isCrossRepository
    && (poll.jobs.some((j) => sameRepo(j.repo, repo) && !j.followUp && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)));
  // A full list may leave out some of the workers' own: besides it, the watcher's (and its configured GitHub App bot's) are read on
  // their own, up to 1000, the highest maxOpenPullRequests (MAX_OPEN in settings-watch.mts), each as the list's object where it has one, so a
  // label this poll changes on it counts.
  const earlyAppBot = namesOf(repo).repository === 'github' ? poll.appBot ?? null : null;
  const appSlug = earlyAppBot?.endsWith('[bot]') ? earlyAppBot.slice(0, -5) : null;
  const ownOpen = () => {
    const by = [
      ...prs,
      ...repositoryOf(repo).pullRequests(repo, { state: 'open', author: '@me', limit: 1000 }),
      ...(appSlug ? repositoryOf(repo).pullRequests(repo, { state: 'open', author: `app/${appSlug}`, limit: 1000 }) : []),
    ];
    const seen = new Set<number>();
    return by.filter((o) => !seen.has(o.number) && (seen.add(o.number), true)).map((o) => prs.find((pr) => pr.number === o.number) ?? o);
  };
  const listedMine = (prs.length < 200 ? prs : ownOpen()).filter(worker);
  // A full list while the App bot login is unread leaves out the App's own: each pull request a job of jobs.json is linked to stays
  // counted, with its labels of the last count where it had one, until the login is read (retireClosed drops the job of a closed one).
  const last = poll.scoped.get(repo.toLowerCase())?.mine ?? [];
  const kept = prs.length === 200 && namesOf(repo).repository === 'github' && poll.appBot === undefined
    ? [...new Set(poll.jobs.flatMap((j) => (sameRepo(j.repo, repo) && !j.followUp && !j.closed && j.pr !== undefined ? [j.pr] : [])))]
      .filter((n) => !listedMine.some((c) => c.number === n)).map((n) => last.find((pr) => pr.number === n) ?? { number: n, labels: [] })
    : [];
  const mine = [...listedMine, ...kept];
  // Its limits stay those of its last config read until the next one.
  const scoped = {
    repo,
    mine,
    heads: prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName),
    limits: poll.scoped.get(repo.toLowerCase())?.limits ?? limitsOf(poll.cfg.watch, repo, poll.committed.get(repo.toLowerCase())).repo,
  };
  poll.scoped.set(repo.toLowerCase(), scoped);
  // Before the config read, so a refused config frees the jobs of merged and closed pull requests too.
  retireClosed(repo, prs, poll);
  const alertsDue = Date.now() - (poll.alerted.get(repo.toLowerCase()) ?? 0) >= ALERT_POLL;
  // `poll` reads the ready issues at once; the next read is 10 minutes after it.
  const issuesDue = poll.asked || Date.now() - (poll.issuesRead.get(repo.toLowerCase()) ?? 0) >= ALERT_POLL;
  // Set before the config read, so a repository whose config fails or has alerts off reads it for alerts once per alert period only.
  if (alertsDue) poll.alerted.set(repo.toLowerCase(), Date.now());
  if (issuesDue) poll.issuesRead.set(repo.toLowerCase(), Date.now());
  // A repository with no open pull request, no alert or ready issue read due and a default branch not red at its last read needs no
  // config this poll: nothing below reads it.
  const queued = poll.queued.get(repo.toLowerCase()) ?? [];
  const configRead = prs.length > 0 || alertsDue || issuesDue || poll.red.has(repo.toLowerCase()) || queued.length > 0;
  const read = configRead ? repoConfig(repo) : { base: '', defaultHead: null, pushOnly: [], codeowners: undefined, providers: [], cfg: { ...poll.cfg, alerts: { enabled: false, fix: false } } };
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
  const marked = `${repo}: experimental providers, untested against a live account: ${cfg.experimental.map((c) => `${c} ${cfg.providers[c]}`).join(', ')}`;
  if (configRead && cfg.experimental.length && !experimentalLogged.has(marked)) { log(marked, 'warn'); experimentalLogged.add(marked); }
  if (cfg.limits) scoped.limits = cfg.limits;
  // Made or checked only once a worker starts or a merge lists its files.
  let dir: string | undefined;
  const clone = () => (dir ??= cloneOf(repo, path));
  // The labels exist before the watcher first sets them or a session looks for cl:session; --force makes it a no-op for a label that exists.
  if (!poll.labelled.has(repo.toLowerCase())) {
    for (const [role, description] of FORCED) trackerOf(repo).createLabel(repo, { name: names[role], description, color: 'ededed' }, true);
    for (const [role, description] of KEPT) {
      try { trackerOf(repo).createLabel(repo, { name: names[role], description, color: 'ededed' }); } catch (e) {
        if (!/already exists/.test(String((e as { stderr?: string }).stderr ?? ''))) throw e;
      }
    }
    poll.labelled.add(repo.toLowerCase());
  }
  const writes = writers((login) => repositoryOf(repo).permission(repo, login));
  // Follow-ups and merges only for the watcher's login, its configured GitHub App's bot (on GitHub repositories), a trustedAuthors login or a code owner (watch.mts outsider).
  const owners = prs.length ? ownersOf(repo, codeowners, poll) : [];
  const repoBot = cfg.providers.repository === 'github' ? poll.appBot ?? null : null;
  // A bot's pull request while the App bot login is not read this poll: it may be the App's.
  const appUnread = (pr: Pr) => cfg.providers.repository === 'github' && poll.appBot === undefined && authorLogin(pr.author?.login).endsWith('[bot]');
  const mergers = [poll.self ?? '', ...(repoBot ? [repoBot] : []), ...cfg.trustedAuthors, ...owners];
  const paused = isPaused(cfg, repo);
  // A red default branch holds every merge but its fixes' (decide), and gets one fix flow run per red commit (fixRed), first in the start
  // order. A red fix's run of the commit, or its entry in red, keeps it to one, also across a restart.
  const red = defaultHead && isRed(defaultHead) ? defaultHead.oid : null;
  if (configRead) markRed(poll.red, repo, defaultHead);
  // A failed push-only run on the newest commit holds no merge and starts no fix: it is one owner step (cedarloom todo), said
  // until a read of the newest commit finds none; a read that failed (pushOnly null) changes nothing.
  const pushAt = `${repo} ${base} push-only`;
  const checksPage = defaultHead && repositoryOf(repo).webUrl(repo, { kind: 'checks', sha: defaultHead.oid });
  if (configRead && pushOnly?.length) note(poll, pushAt, `failed at ${defaultHead?.oid.slice(0, 7)}, merges go on: ${pushOnly.map((p) => `${p.workflow} ${p.url || checksPage}`).join(', ')}`, 'warn', 'owner');
  else if (configRead && pushOnly && poll.seen.has(pushAt)) {
    note(poll, pushAt, `none failed at ${defaultHead?.oid.slice(0, 7)}`);
    poll.seen.delete(pushAt);
  }
  // A default branch no longer red ends its merges hold (cedarloom overview), also while GitHub's state stays red for a push-only run.
  if (configRead && red === null && defaultHead && notes.get(`${repo} ${base}`.toLowerCase())?.hold === 'merges') note(poll, `${repo} ${base}`, `not red at ${defaultHead.oid.slice(0, 7)}, merges go on`);
  const ofRepo = (j: Job) => sameRepo(j.repo, repo);
  let adoptedRed: number | null = null;
  // The repository's red fix runs, oldest first, each with the commit it fixes. No second fix starts for a commit a red fix's run took,
  // also after a restart: a flow run of repo without an issue whose start cannot be read may be a red fix's, as may a flow run journal
  // that cannot be read, so then none starts this poll.
  const unreadJournal = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  let redUnread = unreadJournal ? `flow run ${unreadJournal.runId}'s journal not read: ${unreadJournal.error}` : undefined;
  const redFixRuns: RedFix[] = runsOf(poll).filter((r) => isFlowRun(r.runId) && r.issue === null && sameRepo(r.repo, repo)).flatMap((run) => {
    try { const fixed = redOf(run); return fixed ? [{ run, red: fixed }] : []; } catch (e) { redUnread ??= `flow run ${run.runId}'s start not read: ${message(e)}`; return []; }
  }).sort((a, b) => (a.run.startedAt ?? '').localeCompare(b.run.startedAt ?? ''));
  if (red !== null && !poll.red.get(repo.toLowerCase())?.fixed && !redFixRuns.some((f) => f.red.oid === red)) {
    if (redUnread !== undefined) noteHeld(poll, `${repo} ${base}`, `${redLine(red, defaultHead?.failed)}, fix not started: ${redUnread}`, 'merges', 'error');
    else try { adoptedRed = fixRed(repo, base, red, defaultHead?.failed, clone, cfg, paused, prs, owners, redFixRuns, poll, flowHooks); } catch (e) { noteHeld(poll, `${repo} ${base}`, `${redLine(red, defaultHead?.failed)}, fix not started: ${message(e)}`, 'merges', 'error'); }
  }
  // The fix flow run a red commit has says how it goes, and once it is used up, the owner's step (redRun); a branch no longer red ends it.
  else if (configRead) redRun(repo, base, defaultHead, redFixRuns, prs, poll);
  // The repository's red fix runs, whose branches merge past a red default branch (decide) only while it is red, and the heads of the
  // watcher's own on a branch, which alone pass the owner's hold: those a run with reviews judged (mergeHead), and head where it descends from one of
  // them and changes no sensitive path since (the watcher's merge of the base, say), as its sensitive files are then that head's.
  const redOpen = red === null ? [] : redFixRuns.map((f) => f.run);
  const redFixes = redOpen.flatMap((r) => (r.branch === null ? [] : [r.branch]));
  const redHeads = (branch: string, head: string) => {
    const left = redOpen.filter((r) => r.branch === branch && !runsNoReviews(r)).flatMap((r) => mergeHead(r) ?? []);
    if (!left.length || left.includes(head) || defaultHead === null) return left;
    try { return ownSince(hookFreeGit(clone()), repo, branch, head, left, defaultHead.oid, [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)]) ? [...left, head] : left; } catch (e) {
      note(poll, `${repo} ${branch}`, `head ${head.slice(0, 7)} not compared with the heads its red fix left: ${message(e)}`, 'warn');
      return left;
    }
  };

  // Each base branch's rules, kept a day (branch-rules.mts) and asked once per poll, only for a decision that needs them; a failed read
  // throws each time it is asked.
  const ruleReads = new Map<string, BranchRules | { failed: unknown }>();
  let actor: string | undefined;
  const rulesOf = (branch: string): BranchRules => {
    if (!ruleReads.has(branch)) {
      try { ruleReads.set(branch, keptBranchRules(repositoryOf(repo), actor ??= repositoryOf(repo).login(), repo, branch)); } catch (e) { ruleReads.set(branch, { failed: e }); }
    }
    const read = ruleReads.get(branch)!;
    if ('failed' in read) throw read.failed;
    return read;
  };
  // Each base branch's signature rule, for a pull request that GitHub blocks or a follow-up.
  const signed = new Map<string, boolean>();
  const signs = (branch: string) => {
    // A rules read that fails (a plan without rulesets, say) counts as no signature rule, so it holds no other decision; so does a
    // rule source the login may not read (classic branch protection without Administration read), which is logged.
    if (!signed.has(branch)) {
      try {
        const rules = rulesOf(branch);
        signed.set(branch, rules.signedCommits);
        if (!rules.signedCommits && rules.unread.length) note(poll, `${repo} ${branch} rules`, `${rules.unread.join(', ')} not read, taken as no signature rule there`, 'warn');
      } catch (e) {
        signed.set(branch, false);
        note(poll, `${repo} ${branch} rules`, `not read, taken as no signature rule: ${message(e)}`, 'warn');
      }
    }
    return signed.get(branch) === true;
  };
  // A label set frees the pull request's open slot for this poll's starts (scoped); a failed call keeps it.
  const ownerTakes = (pr: Pr, reason: string, step: OwnerStep = 'needs-human') => { ownerLabel(repo, pr.number, 'pull request', reason, null, step); pr.labels = [...pr.labels, { name: names.needsHuman }]; };
  // The clone's worktrees and the working folders of this machine's processes, read once a cl:session pull request needs them.
  let worktrees: Worktree[] | undefined;
  let folders: string[] | undefined;
  let unread = false;
  // A folder belongs to the innermost worktree that holds it, as an agent worktree inside the clone's own.
  const owner = (all: Worktree[], f: string) => all.filter((w) => f === w.dir || f.startsWith(w.dir + sep)).reduce((a, w) => w.dir.length > a.length ? w.dir : a, '');
  // The worktree of an unlabelled pull request's branch, other than a watcher worker's, where a process worked within WORKTREE_MINUTES:
  // a lead or session pushes there, so a follow-up would race its pushes. A failed read holds nothing; seenAt logs it.
  const leadAt = (pr: Pr): string | null => {
    const k = `lead ${key(repo, pr.number)}`;
    if (hasLabel(pr, names.session) || pr.isCrossRepository || unread) return null;
    try {
      const all = (worktrees ??= worktreesOf(repo, path));
      const workers = new Set(poll.jobs.flatMap((j) => (j.worktree ? [j.worktree] : [])));
      const dir = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir) && !workers.has(w.dir))?.dir;
      if (dir === undefined) { poll.sessionSeen.delete(k); return null; }
      folders ??= cwds();
      if (folders.some((f) => owner(all, f) === dir)) poll.sessionSeen.set(k, Date.now());
      return Date.now() - (poll.sessionSeen.get(k) ?? 0) < WORKTREE_MINUTES * 60_000 ? dir : null;
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, 'warn');
      return null;
    }
  };
  const seenAt = (pr: Pr): number | undefined => {
    const k = key(repo, pr.number);
    if (!hasLabel(pr, names.session) || pr.isCrossRepository) { poll.sessionSeen.delete(k); return undefined; }
    // A failed read holds a label whose worktree the watcher has seen, and leaves the others to the sessionHours rule.
    if (unread) return poll.sessionSeen.has(k) ? Date.now() : undefined;
    try {
      const all = (worktrees ??= worktreesOf(repo, path));
      const dir = all.find((w) => w.branch === pr.headRefName && MATCHABLE.test(w.dir))?.dir;
      if (dir === undefined) { poll.sessionSeen.delete(k); return undefined; }
      folders ??= cwds();
      if (!poll.sessionSeen.has(k) || folders.some((f) => owner(all, f) === dir)) poll.sessionSeen.set(k, Date.now());
      poll.seen.delete(`${repo} session worktrees`);
      return poll.sessionSeen.get(k);
    } catch (e) {
      unread = true;
      note(poll, `${repo} session worktrees`, `not read: ${message(e)}`, 'warn');
      return poll.sessionSeen.has(k) ? Date.now() : undefined;
    }
  };
  // Whether a merge of this repository ran this poll, which moved the base; mergedNumbers leaves merged pull requests out of pulls.json.
  let merged = false;
  const mergedNumbers = new Set<number>();
  // A release pull request that is red or old is the owner's step, with its cause; one gone green and young, or closed, is no more.
  const releaseAt = (n: number) => `${repo}#${n} release`;
  // A noted release the open list (the newest 200) leaves out is cleared only once its state reads closed; a failed read keeps the note.
  for (const n of notes.values()) {
    if (n.hold !== 'owner' || !n.key.toLowerCase().startsWith(`${repo}#`.toLowerCase()) || !n.key.endsWith(' release')) continue;
    const number = Number(n.key.slice(repo.length + 1, -' release'.length));
    if (prs.some((pr) => pr.number === number)) continue;
    try { if (repositoryOf(repo).pullRequest(repo, number).state !== 'OPEN') note(poll, n.key, 'closed'); } catch (e) { note(poll, `${repo}#${number} release state`, `not read, its note stays: ${message(e)}`, 'warn'); }
  }
  for (const pr of prs) {
    // After a rate limit the rest of this poll leaves GitHub alone: the next poll reads the repository again.
    if (budget.paused()) throw new Error(`GitHub calls paused ${budget.why()}, the rest of this repository waits for the next poll`);
    const at = `${repo}#${pr.number}`;
    if (releaseOf(pr)) {
      try {
        // The list holds the first 100 checks only; a release is judged on all of them, and a failed read leaves its note as it is.
        const all = () => headChecks(repo, pr.headRefOid, repositoryOf(repo).commitChecks(repo, pr.headRefOid));
        const checks = withoutBots(pr.checks.length < 100 ? pr.checks : all(), () => cfg.reviewBots.logins, all).checks;
        const release = releaseCause({ ...pr, checks }, Date.now());
        if (release) note(poll, releaseAt(pr.number), release, 'warn', 'owner');
        // Only a confirmed green result clears it: a pending or missing check, such as a rerun of a failed one, keeps the step.
        else if (notes.get(releaseAt(pr.number).toLowerCase())?.hold === 'owner' && checkStates(checks).every((c) => c.state === 'green')) note(poll, releaseAt(pr.number), 'green and recent');
      } catch (e) { note(poll, `${releaseAt(pr.number)} checks`, `not read, its note stays: ${message(e)}`, 'warn'); }
    }
    try {
      // A job set aside past the wait limit holds the pull request as a worker would, one set aside while it waited for an answer as a
      // waiting one: only the follow-up a reply starts goes on, in its worktree (cappedRun), and that one needs a slot.
      const aside = poll.aside.get(key(repo, pr.number)) ?? poll.aside.get(branchKey(repo, pr.headRefName));
      // The flow runs of it, which take its build job's role there, and the newest one's issue.
      const flowRuns = flowRunsOf(poll, repo, pr), flowIssue = flowRuns.findLast((r) => r.issue !== null);
      // Where every run of it follows a template with no reviews (builtin/plain), it has no review gate and no review follow-up: CI and
      // the merge rules decide.
      const noReviews = flowRuns.length > 0 && flowRuns.every(runsNoReviews);
      // A critical risk label, whoever added it, makes it critical work for its merge grade and the review bots' fixes too.
      const labelledCritical = pr.labels.some((l) => sameLabel(l.name, `${labelsOf(repo).risk}:critical`));
      // Its risk class, read once it is needed (prRisk).
      let risk: Risk | undefined;
      const riskOf = () => (risk ??= prRisk(repo, pr, poll.jobs, flowRuns, poll));
      // The run that holds the pull request's owner gate (GateHolder): its open flow run as this poll read it. waits: the run waits at a
      // gate of its own step, the owner's decision there.
      const holder = (): (GateHolder & { waits?: boolean }) | null => {
        const run = openFlowRuns(runsOf(poll)).find((r) => sameRepo(r.repo, repo) && r.pr === pr.number);
        return run ? { runId: run.runId, since: run.startedAt ?? '', waits: Object.values(run.gates).some((g) => g.status === 'open' && g.step !== undefined) } : null;
      };
      // Whether the owner approved the owner gate of head (`cedarloom gate approve`) in the run that holds it; only where no worker that
      // ran without a sandbox since that run or job started could have written the approval (unsandboxed). An unreadable run approves
      // nothing.
      const approved = (head: string) => {
        const held = holder();
        if (!held || unsandboxed(poll.jobs, held.since) !== null) return false;
        try { return gateDecision(held.runId, head) === 'approved'; } catch (e) { note(poll, `${at} owner gate`, `not read: ${message(e)}`, 'warn'); return false; }
      };
      // The watcher's own pull request, which its review gate holds (reviewGate).
      const ours = isOwnAuthor(pr.author?.login, poll.self ?? '', repoBot);
      // The class the review follow-up reviews it at once green, else null: the one place that decides it. Where no flow run built it,
      // the template picked for it decides, with no changed paths, as for a ready issue. A pick that fails keeps the review, and so does
      // one asked for by a handback at review, whose findings then hold the merge.
      const reviewAfter = (): Risk | null => {
        const risk = ours && !noReviews ? reviewAfterOf(riskOf(), cfg) : null;
        if (risk === null || flowRuns.length || poll.jobs.some((j) => ofRepo(j) && j.pr === pr.number && j.stage === 'review')) return risk;
        try { return runsNoReviews(pickTemplate(cfg.flow, { risk, repo, paths: [], labels: pr.labels.map((l) => l.name) }, pickAt(clone(), base, repo))) ? null : risk; } catch (e) {
          note(poll, `${at} flow`, `not picked, its review stays: ${message(e)}`, 'warn');
          return risk;
        }
      };
      // A review follow-up whose head moved reviews a head that is gone: it stops, counts nothing, and the new head gets its own.
      for (const j of movedReviews(poll.jobs, repo, pr)) {
        // A take that landed since the poll's read stops the worker itself.
        if (takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) break;
        try {
          const out = provider(j.sessionProvider, 'stop', j.job) as { stopped?: boolean };
          if (markStopped(j, out)) { j.moved = pr.headRefOid; if (j.counted) noTried(repo, pr.number, j.job, j.counted); writeJobs(poll.jobs); note(poll, at, `review follow-up ${j.job} stopped: its head moved to ${pr.headRefOid}`); }
          else note(poll, `${at} review follow-up ${j.job}`, `not stopped: its session provider did not stop it, tried again next poll`, 'warn');
        } catch (e) { note(poll, `${at} review follow-up ${j.job}`, `not stopped: ${message(e)}`, 'warn'); }
      }
      postFindings(repo, pr, cfg, poll);
      // A person's take holds the pull request until its handback (`handback`), as a worker would: cl:session stays too.
      const taken = prTaken(poll, repo, pr.number, pr.headRefName);
      const running = taken || poll.running.has(key(repo, pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)) || aside !== undefined;
      const waiting = poll.waiting.get(key(repo, pr.number));
      const waits = waiting !== undefined || (aside !== undefined && !aside.limited);
      // What it is to actions.release: not a release pull request, one the owner merges, or one the row passes at critical and its lists let
      // through; only a provider the default branch has the config of passes. Read again at the merge with the labels and title it then has.
      const releaseKind = releaseOf(pr);
      // Not the code owners: one of a team may have triage only. The label history is the issue provider's, the pull request's only on GitHub, whose pull requests share the issues' numbers; a failed read holds the pull request.
      const trustedLogin = (login: string) => writes(login) || [poll.self ?? '', ...(repoBot ? [repoBot] : []), ...cfg.trustedAuthors].some((m) => authorLogin(m) === authorLogin(login));
      const releaseFor = (now: Pick<Pr, 'headRefName' | 'title' | 'labels'>): Release => releaseKind && { provider: releaseKind, passes: releasePasses({ provider: releaseKind, configured: providers, never: levelFor(cfg.answers, 'release') === 'never', scope: cfg.scopes.release, pr: now, trusted: () => { try { return namesOf(repo).issues === 'github' ? labelsAddedBy(trackerOf(repo).labelled([{ repo, number: pr.number }])[0] ?? null, trustedLogin) : []; } catch { return []; } } }) };
      const release = releaseFor(pr);
      // A cl:session its session left behind: the comment first, so a failed removal posts it again only once the pull request is quiet again.
      const seen = seenAt(pr);
      if (staleSession(pr, { running, waiting: waits, mergers, hours: cfg.sessionHours, now: Date.now(), seen, labels: names, release })) {
        comment(repo, pr.number, releaseComment(cfg.sessionHours, seen !== undefined, names.session, names.needsHuman));
        dropLabel(repo, pr.number, 'pull request', names.session);
        pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.session));
        poll.sessionSeen.delete(key(repo, pr.number));
        log(`${at}: ${names.session} removed, no worker on it and quiet for ${seen === undefined ? `${cfg.sessionHours} hours` : `${WORKTREE_MINUTES} minutes, no process in its worktree`}`);
      }
      const quiet = poll.unanswered.get(at);
      // The newest worker on it stopped past its usage cap, and the owner's cap of its task now differs from the one it passed (decide).
      const newest = poll.jobs.findLast((j) => ofRepo(j) && j.pr === pr.number);
      // The stage its newest job, ended, was handed back at (handback --stage): review asks decide for a review follow-up, merge for none.
      const stage = newest?.handled && newest.stage !== 'build' ? newest.stage : undefined;
      const owner = newest?.handled && newest.capped !== undefined ? capOf(poll.caps, newest, poll.jobs) : null;
      const capRaised = owner !== null && newest?.capped !== undefined && applied(owner, newest.caps ?? {}, onOf(cfg.caps))[newest.capped.metric] !== newest.capped.cap;
      // At never, the newest follow-up that carried trusted text ran out of time and took the default (decide): its start head's date.
      const redo = levelFor(cfg.answers, 'cappedStop') === 'never' && newest?.head !== undefined && newest?.handled === true && newest.outOfTime === true && newest.requested === true && !hasLabel(pr, names.needsHuman);
      let threads: Thread[] | undefined;
      const openThreads = () => (threads ??= reviewThreads(repo, pr.number));
      const approvedHead = hasLabel(pr, names.needsHuman) && approved(pr.headRefOid);
      const lead = running ? null : leadAt(pr);
      const heldBy = (taken ? `taken: \`cedarloom handback ${at}\` hands it back` : null) ?? (lead ? `a session works on its branch in ${lead}; no follow-up or merge until no process has worked there for ${WORKTREE_MINUTES} minutes` : null) ?? held(pr, running, waits, cfg.resumeOnReply, mergers, names, release);
      // An approval, and the unresolved review threads of an approved head, change nothing GitHub shows on the pull request, so both are
      // part of the state a cached skip holds for. A head without an approval reads no threads for it.
      const state = JSON.stringify([capRaised, redo, approvedHead, ...(approvedHead && !heldBy ? [openThreads().map((t) => t.id).sort()] : []), pr.updatedAt, pr.mergeable, pr.mergeStateStatus, pr.reviewDecision, pr.checks, defaultHead?.oid, cfg.resumeOnReply, cfg.trustedAuthors, cfg.reviewBots, cfg.flow.followUps, running, waits, repoBot, release && [release.provider.name, release.passes]]);
      const skipped = heldBy ?? (quiet?.state === state ? quiet.reason : null);
      let d: Decision;
      // A skip for the run that holds the pull request, which lasts only as long as the run: never kept for a later poll.
      let runHeld = false;
      let all: Text[] = [];
      if (skipped) {
        d = { action: 'skip', reason: skipped };
        // Populate run-heads.json for skipped non-fork pull requests that cedarloom todo may read (release-please, needs-human, outsiders),
        // without changing pr.checks.
        if (!pr.isCrossRepository && !hasLabel(pr, names.session) && (!pr.isDraft || hasLabel(pr, names.needsHuman))) own(repo, pr.checks);
      } else {
        if (!COMMIT.test(pr.headRefOid)) throw new Error('no head commit');
        // The list holds the first 100 checks only, commitChecks all of them. Keep pr.checks as read for pulls.json so a transient
        // run-head lookup failure never persists a synthetic pending check there.
        const judged: Pr = { ...pr, checks: headChecks(repo, pr.headRefOid, pr.checks.length < 100 ? pr.checks : repositoryOf(repo).commitChecks(repo, pr.headRefOid)) };
        all = texts(repo, pr.number);
        const trust: Trust = { writes, trustedAuthors: cfg.trustedAuthors, reviewBots: cfg.reviewBots.logins };
        const headDate = commitDate(repo, pr.headRefOid);
        const started = redo && newest?.head !== undefined ? commitDate(repo, newest.head) : undefined;
        // The label events, oldest first: when cl:session was last removed, and when needs-human was last added and removed.
        const last = labelTimes(repo, pr.number);
        const needsOwner = { labelled: last('labeled', names.needsHuman), unlabelled: last('unlabeled', names.needsHuman) };
        // Read only where a needs-human verdict holds (reviewGate, below): the owner's answer to it by removing the label.
        let answered: ReturnType<typeof ownerAnswer> | undefined;
        const ownerAnswered = () => answered ??= ownerAnswer(repo, pr.number, names.needsHuman, cfg.trustedAuthors, poll.self ?? '');
        const unsigned = () => signs(pr.baseRefName) && unverified(repo, pr.number);
        // Once per job that names an issue, before any merge: a failed check throws and holds the pull request until the next poll. So
        // does a bot's pull request while the App bot login is not read this poll: it may be the App's, which would merge without its
        // closing reference or lose the check for good. An outside tracker's issue has no closing reference here: its merge closes it (closeOutside).
        const job = poll.jobs.find((j) => ofRepo(j) && j.pr === pr.number && j.issue !== undefined && j.tracker === undefined && !j.closesIssue);
        if (job?.issue !== undefined) {
          if (appUnread(pr)) throw new NextPoll('closing reference not checked: the GitHub App bot login was not read this poll');
          const added = closeLine(repo, pr.number, job.issue, poll.self ?? '', repoBot);
          job.closesIssue = true;
          if (added) log(`${at}: ${added}`);
        }
        // The build job of the pull request, whose issue names its risk class.
        const built = poll.jobs.find((j) => ofRepo(j) && j.pr === pr.number && j.issue !== undefined && !j.followUp);
        // The review gate holds the watcher's own pull requests (reviewGate), read once its checks are green; one handed back at review
        // gets a full review whatever its verdicts say.
        const review = stage === 'review' ? () => ({ standing: { valid: false, failed: false, recheck: null }, fixRounds: cfg.flow.gates[riskOf()].fixRounds }) : ours && !noReviews ? () => reviewGate(repo, clone, pr, cfg, poll, riskOf(), reviewAfter(), ownerAnswered) : undefined;
        d = decide(judged, { threads: openThreads, fixBots: () => fixesBots(cfg.reviewBots.fix, flowRuns.critical || labelledCritical, () => (built?.issue !== undefined ? trackerOf(homeOf(built)).issue(homeOf(built), built.issue)?.body ?? null : flowIssue?.issue != null ? trackerOf(issueHome(flowIssue)).issue(issueHome(flowIssue), flowIssue.issue)?.body ?? null : null), () => repositoryOf(repo).pullRequest(repo, pr.number).body), unsigned, texts: all, trust, headDate, sessionEnd: sessionEnd(all, poll.self ?? '', last('labeled', names.session), last('unlabeled', names.session), last('unlabeled', names.session, last('labeled', names.session))), running, waiting: waits, needsOwner, labels: names, resume: cfg.resumeOnReply, merge: cfg.merge, paused, defaultBranch: base, defaultHead, redFixes, adoptedRed, self: poll.self ?? '', appBot: repoBot, codeOwners: owners, capRaised, redo: started, needsHuman: levelAt(levelFor(cfg.answers, 'questions'), riskOf()), release, followUps: cfg.flow.followUps, redHeads: () => redHeads(pr.headRefName, pr.headRefOid), contains: (p) => red !== null && holdsRed(repo, red, p, poll) === true, restarts: restartsOf(repo, pr.number), noTries: noTriesOf(repo, pr.number), approved, authored: () => repositoryOf(repo).commitChecks(repo, pr.headRefOid), requiredChecks: () => rulesOf(pr.baseRefName).requiredChecks, ...(review ? { review } : {}), ...(newest?.takenAt !== undefined && newest.released !== undefined ? { taken: { from: newest.takenAt, to: newest.released } } : {}) });
        // Handed back at merge, it gets no follow-up: only the merge checks decide, and one it needs goes to the owner, which ends the stage.
        if (stage === 'merge' && (d.action === 'follow-up' || d.action === 'review')) {
          const why = `handed back at merge, it needs ${d.action === 'review' ? `a review follow-up: ${d.reason}` : `a follow-up for ${d.reasons.join('; ')}`}`;
          d = { action: 'needs-human', reason: why, comment: `CedarLoom leaves this pull request to you: it was ${why}, and \`--stage merge\` starts none. Push a fix or remove \`${names.needsHuman}\`, and its follow-ups go on by the usual rules.` };
        }
        // A pull request an open flow run holds merges, and takes a review or review fix follow-up, only at the head the run's gates judged
        // to stand by its verdicts (flow-runner.mts mergeHead): another head is the run's to judge or review again. Its review gate holds
        // the merge as for any pull request, and a head it still fails gets the poll's review follow-ups, which end with you.
        const holder = flowRuns.find((r) => r.status === 'open');
        runHeld = holder !== undefined && mergeHead(holder) !== pr.headRefOid && (d.action === 'merge' || d.action === 'review' || (d.action === 'follow-up' && 'review' in d && d.review));
        if (runHeld) d = { action: 'skip', reason: `its flow run ${holder!.runId} judges ${pr.headRefOid}` };
        // At needsHuman never a run that ended escalated, or on a failing verdict, leaves its pull request open without needs-human
        // (issues.mts leavePullRequest), as the safety stop does: no merge and no follow-up at the head it last pushed; one you push goes on
        // by the usual rules. Below never its needs-human label holds it.
        const left = flowRuns.at(-1);
        if (d.action !== 'skip' && left?.status === 'ended' && left.prHead === pr.headRefOid && (left.outcome === 'escalated' || (left.outcome === 'failed' && (left.verdicts.at(-1)?.verdict === 'fail' || holdsHuman(ownerCleared(left.verdicts.filter((v) => v.headSha === left.prHead), ownerAnswered().labelled, ownerAnswered().unlabelled))))) && askOf(repo, 'questions') === 'never') d = { action: 'skip', reason: `its flow run ${left.runId} ended ${left.outcome} at this head, left open by needsHuman never` };
        // A take that landed while decide read GitHub holds the pull request from here: no push, comment, label or start.
        if (d.action !== 'skip' && takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) d = { action: 'skip', reason: 'taken' };
      }
      // A take that landed since the poll's read holds each push, comment, label, rerun or start that follows: checked before each one
      // that comes after another read or action.
      const takenNow = () => takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName));
      const fence = () => { if (takenNow()) throw new NextPoll('skip: taken'); };
      // null: the start order logs it (startAll).
      let line: string | null = `${d.action}: ${'reason' in d ? d.reason : d.reasons.join('; ')}`;
      const wait = greenWait(poll.green.get(at), pr.headRefOid, Date.now());
      // A conflict alone is merged in code first, so only a real conflict takes a worker; a merge that fails (a moved head, a refused
      // push or signature) leaves it to the worker too.
      let pushed: string | null = null;
      let conflicts: string[] = [];
      if (d.action === 'follow-up' && 'conflict' in d) {
        try {
          const merged = mergeBase(clone(), pr, signs(pr.baseRefName), fence);
          if (typeof merged === 'string') pushed = merged;
          else conflicts = merged;
        } catch (e) {
          if (e instanceof NextPoll) throw e;
          note(poll, `${at} merge`, `${pr.baseRefName} not merged in code: ${message(e)}`, 'warn');
        }
      }
      if (pushed !== null && d.action === 'follow-up') {
        fence();
        // The comment counts it as the conflict follow-up at this head of the default branch, as decide reads one.
        counted(repo, pr.number, countLine(d, [], pushed), true);
        line = `conflict follow-up: merged ${pr.baseRefName} in code and pushed ${pushed}, no worker`;
      } else if (d.action === 'follow-up') {
        const f = d;
        // Runs that cannot be read (a token without Actions access, say) leave the worker without logs.
        let runs: WorkflowRun[] = [];
        // Logs are read here only where a rerun can follow (CI red alone), else once the worker starts.
        if (f.failed.length) try {
          runs = failedRuns(repo, newestRuns(repo, pr.headRefOid));
          if (f.reasons.length === 1) runs = rerunLogs(repo, runs);
        } catch (e) { note(poll, `${at} runs`, `not read: ${message(e)}`, 'warn'); }
        // A rerun GitHub refuses (a startup failure from a broken workflow file, say) leaves the follow-up to a worker.
        fence();
        const reran = rerunAll(repo, reruns(f, runs), poll, at);
        if (reran.length) {
          fence();
          counted(repo, pr.number, countLine(f, reran.map((r) => r.name)));
          line = `follow-up${'n' in f ? ` ${f.n}` : ''}: reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')}, no worker`;
        } else {
          line = null;
          queue(poll, { repo, work: 'follow-up', at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => {
            // The start order runs this later in the poll: a take that landed since holds it.
            if (takenNow()) return hold('skip: taken');
            // A pull request that waits for the owner (needs-human) may be critical, so a follow-up there is critical work; a reply lifts a label its question set.
            // A follow-up on a pull request a critical flow run opened, a red fix's included, is critical work too, and one on a red fix
            // branch is part of that fix, which goes first (hostRoom).
            const isCritical = (!f.resume && hasLabel(pr, names.needsHuman)) || flowRuns.critical || labelledCritical;
            const builtJob = poll.jobs.findLast((j) => !j.followUp && !j.closed && sameRepo(j.repo, repo) && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number));
            const prRisk: Risk = isCritical ? 'critical' : builtJob?.role?.risk ?? 'elevated';
            const prBuild = cfg.models.levels?.build[prRisk] ?? cfg.models.build;
            const hasCapped = cappedRun(poll.jobs, repo, pr.number) !== null;
            const prRole: Role = { build: prBuild, risk: prRisk, session: sessionOf(cfg.watch, repo, cfg.session), ...(isCritical ? { critical: true } : {}), ...(redFixes.includes(pr.headRefName) ? { fix: true as const } : {}), ...(hasCapped ? { noModelServer: true as const } : {}) };
            const room = admitted(poll, prRole);
            const merges = conflicted(f.reasons);
            if (merges && poll.merging.has(repo.toLowerCase())) return hold(`follow-up held: a conflict follow-up runs in ${repo}`);
            // A resume swaps the worker that waits on this pull request for a new one, so it adds no worker to any scope.
            const why = !room.fits ? room.line : f.resume && waiting ? null : scopeHeld(poll, repo, false);
            // A take that landed during the reads above holds the comment, the stop, the label and the start.
            if (takenNow()) return hold('skip: taken');
            if (why) {
              // The owner sees on the pull request why its review threads stay open, once per head.
              const said = heldThreads(f, pr.headRefOid, all, poll.self ?? '');
              if (said) comment(repo, pr.number, said);
              return hold(`follow-up held: ${why}`);
            }
            // A conflict in generated files alone goes to a regenerate job; one that does not start leaves it to the worker.
            let regenerating: Job | null = null;
            if (merges) {
              try { regenerating = startRegenerate(repo, clone(), pr, f, cfg, poll, base, signs(pr.baseRefName), fence); } catch (e) {
                if (e instanceof NextPoll) return hold(e.message);
                note(poll, `${at} regenerate`, `not started, a worker resolves the conflict: ${message(e)}`, 'warn');
              }
            }
            const resolvedRoom = regenerating ? null : resolveRoomBeforeStart(poll, room, prRole);
            if (!regenerating && takenNow()) return hold('skip: taken');
            if (!regenerating && (!resolvedRoom || !resolvedRoom.fits)) {
              const said = heldThreads(f, pr.headRefOid, all, poll.self ?? '');
              if (said) comment(repo, pr.number, said);
              return hold(`follow-up held: ${resolvedRoom?.line ?? room.line}`);
            }
            // A reply to a question: the worker that still waits for its answer goes, and so does the label.
            if (f.resume) {
              if (waiting) { provider(waiting.sessionProvider, 'stop', waiting.job); endWaits(waiting, Date.now(), 'owner'); }
              if (takenNow()) return hold('skip: taken');
              ownerLift(repo, pr.number, 'pull request');
              pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
            }
            if (!regenerating && resolvedRoom) startFollowUp(repo, clone(), pr, { ...f, ...('review' in f && f.review ? { texts: inFull(repo, pr.number, f.texts) } : {}), signed: signs(pr.baseRefName), logs: failedLogs(withLogs(repo, runs)), facts: factsOf(cfg, resolvedRoom), redCi: cfg.flow.points.followUp.redCi, reviewAfter: reviewAfter() }, resolvedRoom, poll);
            poll.running.add(key(repo, pr.number));
            if (merges) poll.merging.add(repo.toLowerCase());
            note(poll, at, regenerating ? `conflict follow-up: regenerate job ${regenerating.job} started for ${regenerating.regenerate?.files.join(', ')}, no worker` : startedLine(f, conflicts));
          });
        }
      } else if (d.action === 'review') {
        const r = d;
        // The merge waits for the verdicts the review follow-up gives, with no label; the start order logs the line, once per state.
        line = null;
        queue(poll, { repo, work: 'follow-up', at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => {
          const risk = riskOf();
          // A review of a red fix branch is part of that fix, which goes first (hostRoom).
          const role: Role = { build: cfg.models.levels?.build[risk] ?? cfg.models.build, risk, ...(risk === 'critical' ? { critical: true as const } : {}), ...(redFixes.includes(pr.headRefName) ? { fix: true as const } : {}) };
          const admit = admitted(poll, role);
          const why = !admit.fits ? admit.line : scopeHeld(poll, repo, false);
          if (why) return hold(`wait: ${r.reason}, review follow-up held: ${why}`);
          const room = resolveRoomBeforeStart(poll, admit, role);
          if (!room.fits) return hold(`wait: ${r.reason}, review follow-up held: ${room.line}`);
          // A start that fails still names the wait it leaves: the start order logs the error.
          let job: Job;
          try { job = startWorker(clone(), reviewBrief({ repo, pr, risk, facts: factsOf(cfg, room), head: r.head, recheck: r.recheck, findings: inFull(repo, pr.number, r.findings) }), { repo, pr: pr.number, followUp: true, review: true, branch: pr.headRefName, count: reviewLine(r), head: pr.headRefOid }, undefined, room, poll); } catch (e) { throw new Error(`wait: ${r.reason}, review follow-up not started: ${message(e)}`); }
          try { countJob(job, poll.jobs); } catch (e) { log(`${at}: review follow-up comment not posted yet: ${message(e)}`, 'warn'); }
          poll.running.add(key(repo, pr.number));
          note(poll, at, `wait: ${r.reason}, review follow-up started`);
        });
      } else if (d.action === 'needs-human') {
        if (d.comment) comment(repo, pr.number, d.comment);
        fence();
        ownerTakes(pr, `${d.action}: ${d.reason}`);
        if (stage === 'merge' && newest) {
          delete newest.stage;
          writeJobs(poll.jobs);
        }
      } else if ('took' in d && d.comment) {
        // needsHuman never leaves it open: why, once per head.
        const said = d.comment;
        defaulted({ repo, n: pr.number, ask: 'never', ...d.took }, () => comment(repo, pr.number, said));
      } else if (d.action === 'lift') {
        ownerLift(repo, pr.number, 'pull request');
        pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
      } else if (d.action === 'merge' && !wait.merges) {
        line = 'wait: green, merges once its head was first seen 3 minutes ago';
      } else if (d.action === 'merge' && merged) {
        line = 'wait: green, a merge of this repository ran this poll, judged against its base on the next poll';
      } else if (d.action === 'merge') {
        // A part of a stack, one a run stacked on the part below or one with a run's part on it, merges by the asynchronous merge, which takes
        // every open part below it too: so only once the part below merged, never while it is open (a retarget by hand, say).
        const parents = flowRuns.flatMap((r) => stackParent(r) ?? []);
        const stacked = stacksOn(cfg) && (parents.length > 0 || runsOf(poll).some((r) => r.status === 'open' && isFlowRun(r.runId) && sameRepo(r.repo, repo) && stackParent(r) === pr.number));
        const lower = parents.at(-1);
        if (lower !== undefined && repositoryOf(repo).pullRequest(repo, lower).state !== 'MERGED') throw new NextPoll(`not merged: the part below it, #${lower}, has not merged`);
        const tip = baseTipOf(repo, base);
        // The poll judged the default branch's state (red or not) and its config at defaultHead: a base that moved since waits.
        if (tip !== defaultHead?.oid) throw new NextPoll(`not merged: ${base} moved to ${tip.slice(0, 7)} since this poll read it, judged on the next poll`);
        // A base that requires a merge queue: the same checks of what lands, then an enqueue in place of the merge. A queued pull
        // request waits; every other ready one is enqueued in the same poll, and the queue groups them. A head the watcher enqueued
        // that is back (the queue or a person took it out) is not enqueued again: the owner looks, with the host's reason. The base is
        // merged into a head behind it first, as for a merge: GitHub's test merge, which the file checks judge, is exact only at the tip.
        const { required: queue, queued, removed } = repositoryOf(repo).mergeQueue(repo, pr.number);
        const enqueued = (poll.enqueued ??= new Map());
        // A head behind the tip gets it merged in and merges on a later poll, once green; a conflict waits for GitHub to report it.
        // shortcut: GitHub reports such a conflict only once it makes a new test merge; start the conflict follow-up here if one waits long.
        const again = queue && !queued && enqueued.get(at) === pr.headRefOid;
        // The host's words, as one short line in one code span.
        const reason = removed?.replace(/[\x00-\x1f\x7f-\x9f\s`]+/g, ' ').trim().slice(0, 200).trimEnd();
        const merges = !(queued || again || holdsTip(clone(), pr, tip));
        if (again) fence();
        const pushed = merges ? mergeBase(clone(), pr, signs(pr.baseRefName), fence) : undefined;
        if (queued) line = `wait: in the merge queue of ${base}`;
        else if (again) {
          line = `not queued again, labelled ${names.needsHuman}: ${pr.headRefOid.slice(0, 7)} left the merge queue of ${base} unmerged${reason ? `: \`${reason}\`` : ''}`;
          ownerTakes(pr, line);
        } else if (pushed !== undefined) {
          line = Array.isArray(pushed) ? `wait: ${base} moved to ${tip.slice(0, 7)}, and merging it in conflicts in ${pushed.join(', ')}: the conflict follow-up takes it once GitHub reports it`
            : `wait: ${base} moved to ${tip.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`;
        } else {
          const landed = landedFiles(repo, pr, tip);
          const links = typeof landed === 'string' ? landed : baseLinks(repo, tip);
          const files = typeof landed === 'string' ? landed : typeof links === 'string' ? links : landed.files;
          const manifests = typeof landed === 'string' || typeof files === 'string' ? { changes: [], added: [] } : manifestHolds(repo, landed.files, tip, landed.merge);
          // The level of the merge row: a high-grade merge and merge.before holds are judged at critical.
          const mergeAt = levelFor(cfg.answers, 'merge');
          const hold = mergeHold(files, typeof links === 'string' ? [] : links, manifests.changes, cfg.sensitivePaths, { sensitive: levelFor(cfg.answers, 'sensitivePaths'), owned: ownerListsOf(cfg), merge: mergeAt, dependencies: levelFor(cfg.answers, 'dependencies'), dependencyScope: cfg.scopes.dependencies }, d.pass === true, manifests.added, release);
          // No grade holds the default branch red for its own fix; a fix the owner must merge is named as the fix, and its notice says so at once.
          // A bot's pull request, maybe the App's, waits for its login: graded without it, the App's would read as another author's;
          // so does a red fix branch's, which may be the App's own fix.
          if (appUnread(pr) && ((hold.owner === null && d.fix !== 'own') || redFixes.includes(pr.headRefName))) throw new NextPoll('not graded: the GitHub App bot login was not read this poll');
          const graded = hold.owner === null && d.fix !== 'own' ? mergeGrade(repo, pr, poll.jobs, flowRuns, labelledCritical, poll.self ?? '', repoBot) : null;
          const why = graded ? `merge grade ${graded.grade}${graded.reasons.length ? ` (${graded.reasons.join('; ')})` : ''}` : '';
          fence();
          // The owner approved the owner gate of this head: it merges past its high grade.
          const approvedHigh = graded?.grade === 'high' && approved(pr.headRefOid);
          let holds: Hold[] = [];
          if (hold.owner !== null) {
            line = `not merged, labelled ${names.needsHuman}: ${d.fix ? `the fix of red ${base}, ` : ''}${hold.owner}`;
            ownerTakes(pr, line, d.fix ? 'red default branch' : 'owner merge');
          } else if (graded?.grade === 'high' && mergeAt !== 'never' && !approvedHigh) {
            // The comment first, once per head: one that fails leaves the label off, so the next poll posts it.
            if (!lastPost(all, poll.self ?? '', `${GRADE_HIGH} ${pr.headRefOid}:`)) comment(repo, pr.number, gradeComment(pr.headRefOid, graded, names.needsHuman));
            fence();
            line = `not merged, labelled ${names.needsHuman}: ${why}`;
            // The owner gate of the head, in the run that holds it, where one does and waits at no gate of its own: one decision at a time.
            const held = holder();
            if (held && !held.waits) ownerGate(held, repo, pr.number, pr.headRefOid, why);
            ownerTakes(pr, line, 'owner merge');
          } else if (graded?.grade === 'medium' && !inHours(cfg.mergeHours, new Date())) {
            line = `wait: ${why}, merges within mergeHours ${cfg.mergeHours}`;
          } else if ((holds = mergeHolds(cfg.flow.points.merge.before, { repo, pr: pr.number, head: pr.headRefOid, tree: () => verifiedTree(clone(), pr.headRefOid), base: { ref: base, sha: tip }, files: (files as ComparedFile[]).map((f) => f.path) }, (text) => note(poll, `${at} merge.before`, text, 'warn'))).length && (mergeAt !== 'never' || holds.some((h) => h.step.atNever === 'hold'))) {
            // At never only the steps set to hold keep it open, with one comment per head; elsewhere the owner takes it. Its steps ran
            // since the fence above.
            fence();
            const named = (mergeAt === 'never' ? holds.filter((h) => h.step.atNever === 'hold') : holds).map(holdLine).join('; ');
            if (mergeAt === 'never') {
              if (!lastPost(all, poll.self ?? '', `${MERGE_HELD} ${pr.headRefOid}:`)) comment(repo, pr.number, `${MERGE_HELD} ${pr.headRefOid}: ${named}. It stays open while these steps hold, also where nobody is asked.`);
              line = `not merged: merge.before held by ${named}`;
            } else {
              line = `not merged, labelled ${names.needsHuman}: merge.before held by ${named}`;
              ownerTakes(pr, line, 'owner merge');
            }
          } else {
            const taken = [hold.taken, graded?.grade === 'high' && !approvedHigh ? why : null, holds.length ? `merge.before ${holds.map(holdLine).join('; ')}` : null].filter((s) => s !== null).join('; ') || null;
            // Set first: a merge can land and the read after it fail. An enqueue moves no base, so the next pull request enqueues too.
            merged = true;
            line = merge(repo, pr.number, pr.headRefOid, base, queue, takenNow, releaseFor, () => cfg.reviewBots.logins, stacked);
            if (line === 'skip: taken' || line.startsWith('queued ')) merged = false;
            // Queued, the merge is the queue's: what is said after a merge is said now; the pull request stays open until it lands.
            const entered = line.startsWith('queued ') || line.startsWith('pending ');
            if (entered) enqueued.set(at, pr.headRefOid);
            if (line.startsWith('merged ')) {
              mergedNumbers.add(pr.number);
              scoped.mine = scoped.mine.filter((p) => p !== pr);
            }
            if (line.startsWith('merged ') || entered) {
              if (graded?.grade === 'medium') line += `; ${why}`;
              if (approvedHigh) line += `; the owner approved its gate at ${pr.headRefOid} past ${why}`;
              // At never, the sensitive paths, weakened tests and high grade it merged past, said after the merge, so a merge that fails says nothing.
              // One past sensitive paths alone is answered by the sensitivePaths row, one past new dependencies alone by the dependencies
              // row, any other by the merge row.
              if (taken !== null) {
                line += `; ${cfg.needsHuman === 'never' ? 'needsHuman never' : 'actions'} took the merge past ${taken}`;
                mergedAtNever({ repo, n: pr.number, kind: taken === hold.taken && hold.took.every((a) => a === 'sensitivePaths') ? 'sensitive merge' : taken === hold.taken && hold.took.every(isOwnerKind) ? 'owner-path merge' : taken === hold.taken && hold.took.every((a) => a === 'dependencies') ? 'dependency merge' : 'merge', ask: 'never', reason: taken, ...(taken === hold.taken && hold.took.some(isOwnerKind) ? { action: hold.took.find((a) => cfg.answers[a].critical === 'notify') ?? hold.took.find(isOwnerKind) ?? hold.took[0] } : {}) }, `${TOOK} the merge instead of asking: ${taken}. Review it yourself.`, (e) => note(poll, `${at} needsHuman never comment`, `not posted: ${message(e)}`, 'warn'), cfg.answers);
              }
              // A release pull request merges by the release row alone, which notify lists among the choices.
              if (release?.passes) {
                line += '; actions.release took the merge of a release pull request';
                mergedAtNever({ repo, n: pr.number, kind: 'release merge', ask: 'never', reason: 'a release pull request' }, `${TOOK} the merge of this release pull request instead of asking (actions.release). Review the release yourself.`, (e) => note(poll, `${at} release merge comment`, `not posted: ${message(e)}`, 'warn'));
              }
              // The watcher's own red fix past sensitive paths says so once, after the merge.
              if (hold.passed !== null) {
                line += `; the fix of red ${base} merged past ${hold.passed}`;
                try { comment(repo, pr.number, `This fix of red \`${base}\` merged past ${hold.passed}: the watcher's own fix flow run's, ${reviewAfterOf('critical', cfg) ? 'reviewed as critical work and ' : ''}green at ${pr.headRefOid} with every check that fails on \`${base}\`. Review it yourself.`); } catch (e) { note(poll, `${at} red fix comment`, `not posted: ${message(e)}`, 'warn'); }
              }
            }
          }
        }
      }
      keep(poll.green, at, wait.green);
      if (d.action !== 'skip' && !line?.startsWith('merged ')) poll.handled.push({ repo, number: pr.number });
      // A fenced take's skip is no answer to wait for: the next poll reads the take itself.
      if (d.action === 'skip' && d.reason !== 'taken' && !runHeld && hasLabel(pr, names.needsHuman)) poll.unanswered.set(at, { state, reason: d.reason });
      else poll.unanswered.delete(at);
      if (line !== null) note(poll, at, line);
    } catch (e) {
      // The change probe keeps reading the pull request.
      poll.handled.push({ repo, number: pr.number });
      note(poll, at, message(e), 'error');
      // A rate limit pauses the budget, which the next poll waits out.
      if (!(e instanceof NextPoll) && !budget.paused()) ownerStep('step failed', repo, pr.number, 'pull request');
    }
    if (!paused) try { requestReviews(repo, pr, codeowners, poll); } catch (e) { note(poll, `${at} reviews`, message(e), 'warn'); }
  }
  poll.pulls.set(repo.toLowerCase(), {
    repo,
    polled: new Date().toISOString(),
    // The sensitive paths that hold a merge: none where the sensitivePaths row does not ask; ownerPaths, each kind of the built-in list with its level and paths.
    ...(configRead ? { merge: cfg.merge, sensitivePaths: levelFor(cfg.answers, 'sensitivePaths') === 'never' ? [] : cfg.sensitivePaths, ownerPaths: ownerListsOf(cfg), reviewBots: cfg.reviewBots.logins } : {}),
    prs: prs.filter((pr) => !mergedNumbers.has(pr.number)),
  });

  // The next flows of chains whose runs ended (followChains), with the ready issues' read and before every other issue read, so the issue a
  // chain's run kept goes to its next run first, whatever trigger is on.
  if (issuesDue && !paused) try { followChains(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} flow chains`, message(e), 'error'); }
  // Shape issues with the ready issues' read, while the default trigger shape is on and within its activeHours; before them, so a shape
  // run whose claim was not labelled still holds its issue from a ready start (takenIn).
  const shape = cfg.flow.triggers['shape']!;
  if (issuesDue && shape.enabled && inActiveHours(shape, new Date())) {
    if (paused) noteHeld(poll, `${repo} shape issues`, `held: ${PAUSED}`);
    else try { pollShape(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} shape issues`, message(e), 'error'); }
  }
  // Security alerts and ready issues, every 10 minutes: on the first poll at least that long after the last read; ready issues also on `poll`.
  // The owner's queued issues on every poll, with the default trigger build on or off; the labelled ones when their read is due, while
  // build is on and within its activeHours.
  const ready = cfg.flow.triggers['build']!;
  const readyOn = ready.enabled && inActiveHours(ready, new Date());
  const labelled = readyOn && issuesDue;
  if ((labelled || queued.length) && paused) noteHeld(poll, `${repo} ready issues`, `held: ${PAUSED}`);
  else if (labelled || queued.length) {
    try { pollIssues(repo, clone, base, defaultHead?.oid, prs, cfg, writes, poll, queued, labelled); } catch (e) { note(poll, `${repo} ready issues`, message(e), 'error'); }
  } else if (configRead && !readyOn) poll.readyWaits.delete(repo.toLowerCase());
  // The user triggers, with the ready issues' read, after them: an issue a ready run took is held from a trigger's run.
  if (issuesDue && paused) noteHeld(poll, `${repo} triggers`, `held: ${PAUSED}`);
  else if (issuesDue) try { fireTriggers(repo, clone, base, cfg, writes, poll); } catch (e) { note(poll, `${repo} triggers`, message(e), 'error'); }
  // Issue claims no worker, run or heartbeat holds, with the ready issues' read.
  if (issuesDue && !paused) try { releaseStaleClaims(repo, cfg, poll); } catch (e) { note(poll, `${repo} issue claims`, message(e), 'error'); }
  // Accepted plans, with the ready issues' read.
  if (issuesDue && paused) note(poll, `${repo} plans`, `held: ${PAUSED}`);
  else if (issuesDue) try { pollPlans({ repo, gh: budget, ready: cfg.flow.triggers['build']!.enabled, trustedAuthors: cfg.trustedAuthors, ownTrusted: withBot(cfg.trustedAuthors, cfg.providers.issues === 'github' ? poll.appBot ?? null : null), own: cfg.answers.plans.elevated !== 'ask', inScope: (kind) => inScope(cfg.scopes.plans, kind), log, chose: (n, kind) => chose({ repo, n, kind: 'plan accepted', ask: 'never', reason: `a ${kind} plan` }, null, cfg.answers) }); } catch (e) { note(poll, `${repo} plans`, message(e), 'error'); }
  // Reverts of recent merges, with the ready issues' read.
  if (issuesDue) try { pollAfterMerge(repo, clone, base); } catch (e) { note(poll, `${repo} reverts and fixes after merge`, message(e), 'warn'); }
  // The weekly analysis, on each poll that read the config.
  if (configRead) try { pollAnalyze(repo, clone, base, cfg, poll); } catch (e) { note(poll, `${repo} analyze run`, message(e), 'error'); }
  // Failed scheduled and deploy runs on the default branch, every 10 minutes, with alerts on or off and in a paused repository too.
  if (alertsDue) try { pollWorkflows(repo, base, poll); } catch (e) { note(poll, `${repo} workflow runs`, message(e), 'error'); }
  if (cfg.alerts.enabled && alertsDue) pollAlerts(repo, clone, base, prs, cfg, poll, paused);
}
