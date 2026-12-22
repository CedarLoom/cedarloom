// The poll of one repository (pollRepo): its config and default branch, its open pull requests with their follow-ups, regenerate
// jobs, review requests, count comments and merges, its security alerts, plans and reverts, and the tasks its closed pull requests end.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { type RegenerateSpec } from '@cedarloom/contracts/session';
import { DEV_CONFIGS } from '@cedarloom/providers/sandbox/registry';
import { ALERT_KINDS, type AlertKind, type BranchRules, type CiRun, type ComparedFile, type PullRequest, type RequiredReviewer, type SecurityAlert, type Thread } from '@cedarloom/contracts/tracker';
import { addedDependencies, isManifest, manifestChanges } from './merge-checks.mts';
import { FlowValidationError, type PointStep } from '@cedarloom/config/flow';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { type Selected } from '@cedarloom/config/flow-select';
import { inActiveHours } from '@cedarloom/config/triggers';
import { gitSigns, hookFreeGit } from '@cedarloom/shared/git';
import { listRuns, readJournal, reduceRun, type RunState } from '@cedarloom/flow/journal';
import { freshness, holdsHuman, ruleHashOf, standing, ownerCleared, type Standing } from '@cedarloom/config/verdict';
import { budget, unguarded } from '@cedarloom/providers/registry';
import { type Usage } from '@cedarloom/config/account-usage';
import { checkStates } from '@cedarloom/config/merge';
import { BRANCH, keep, RATE_LIMIT } from '@cedarloom/config/policy';
import { authorLogin, writers } from '@cedarloom/shared/precheck';
import { agentPost } from '@cedarloom/shared/thread';
import { inScope, levelAt, levelFor, type Action, type LabelRole } from '@cedarloom/config/config';
import { blockedPaths, OWNER_KIND_NAMES, type OwnerKind } from '@cedarloom/contracts/owner-paths';
import { alertTask, issueText, REOPEN_DAYS, reopen, reopenText, retry, todo, triage, type Alert, type Handled, type OpenPr } from './alerts.mts';
import { type Taken } from './choices.mts';
import { limitsOf, sessionOf } from '@cedarloom/shared/order';
import { applied, capOf, keysOf } from './caps.mts';
import { claimRun, gateDecision, type GateHolder, ownerGate, takeMoved, unsandboxed } from './run-journal.mts';
import { alertsOf, isFlowRun, issueHome, mergeHead, openFlowRuns, pickAt, pickTemplate, redOf, runsNoReviews, stackParent, startFlowRun } from './flow-runner.mts';
import { holdLine, mergeHolds, MERGE_HELD, verifiedTree, type Hold } from './merge-before.mts';
import { onOf } from '@cedarloom/shared/metrics';
import { grade, GRADE_HIGH, gradeComment, inHours, revertRate, type Graded } from '@cedarloom/config/grade';
import { botThreads, closing, FIX_DAYS, fixesAfter, fold, read as readTasks, REVERT_DAYS, reverts, roundGate } from './tasks.mts';
import type { BotThread, Event, RoundGate } from '@cedarloom/shared/task-record';
import { pollPlans } from './plan.mts';
import { brief, isOwnAuthor, mergeable, withoutBots, movedReviews, reviewAfterOf, reviewBrief, reviewLine, riskClass, sensitiveFiles, type OwnerLists, TOOK, conflictedFiles, mergeConflicts, generatedOnly, moreOf, namedHead, changedOwners, codeOwners, conflicted, countLine, decide, fixesBots, greenWait, held, heldThreads, hasLabel, lastPost, isRed, PAUSED, releaseComment, reruns, reviewers, rulesetTeams, mergeHold, sessionEnd, skipReason, staleSession, startedLine, WORKTREE_MINUTES, wantsReview, type Decision, type Pr, type StepLog, type Text, type Trust, type WorkflowRun, type Release, releaseCause, releaseOf, releasePasses, labelsAddedBy } from './watch.mts';
import { keptBranchRules } from './branch-rules.mts';
import { handedOver, inFull, pruneRecords, publish, recorded, type Finding } from './review-record.mts';
import { ALERTS, askOf, branchKey, edited, headChecks, own, homeOf, UNSETTLED, noTried, noTriesOf, restarted, restartsOf, type Cleaned, cleaned, cloneOf, comment, COMMIT, commitDate, type Config, cwds, DIR, dropLabel, HOUR, isPaused, type Job, key, labelsOf, log, message, namesOf, missingJob, note, noteHeld, notes, ownerLabel, ownerLift, type OwnerStep, ownerStep, type Poll, readJson, record, repoConfig, repositoryOf, type Role, sameLabel, syncCancelled, task, TASKS, trackerOf, VERSION, writeJobs, writeJson } from './common.mts';
import { type AnyCandidate } from './model-servers.mts';
import { admitted, ended, endWaits, kindOf, markStopped, provider, queue, resolveRoomBeforeStart, scopeHeld, startWorker } from './starts.mts';
import { recordRedCi, redCiContext } from './start-points.mts';
import { chose, closeOutside, defaulted, issueState, isTaken, labelEvents, labelTimes, ownerAnswer, ownerIssue, prOf, texts, withBot } from './ends.mts';
import { failedLogs, failedRuns, fixRed, holdsRed, markRed, newestRuns, pollWorkflows, type RedFix, redLine, redRun, rerunAll, rerunLogs, withLogs } from './red.mts';
import { factsOf, flowHooks, followChains, ownerAdded, pollIssues, pollShape, releaseStaleClaims } from './issues.mts';
import { labelRisk } from './ready.mts';
import { stacksOn } from './stack.mts';
import { fireTriggers } from './trigger-runner.mts';
import { pollAnalyze } from './runs.mts';
import { sameRepo } from '@cedarloom/shared/repository';

export const ALERT_POLL = 10 * 60_000;
// The risk class of an alert fix's flow run: a security fix, critical.
const ALERT_RISK: Risk = 'critical';
// Owner issues opened or updated per alert poll, below GitHub's limit on content creation.
const ISSUES_PER_POLL = 10;
// Whether a person's take holds pull request n of repo, whose head is branch: a job of it taken now, or a key of it claimed in an open run journal
// (poll.takes), also once its job ended (a take during the poll that ended it).
const prJobs = (poll: Pick<Poll, 'jobs'>, repo: string, n: number, branch: string) => poll.jobs.filter((j) => sameRepo(j.repo, repo) && (j.pr === undefined ? j.branch === branch : j.pr === n));
// The task keys of pull request n of repo, whose head is branch: its own and those of its jobs.
const prKeys = (poll: Pick<Poll, 'jobs'>, repo: string, n: number, branch: string) => [`${repo.toLowerCase()}#${n}`, ...prJobs(poll, repo, n, branch).flatMap((j) => keysOf(j, poll.jobs))];
function prTaken(poll: Pick<Poll, 'jobs' | 'takes'>, repo: string, n: number, branch: string): boolean {
  const mine = prJobs(poll, repo, n, branch);
  const keys = prKeys(poll, repo, n, branch);
  if (mine.some((j) => !j.handled && isTaken(j))) return true;
  if (keys.some((k) => Object.hasOwn(poll.takes.claims, k))) return true;
  if (poll.takes.partial && mine.length > 0 && (poll.takes.allUnreadable || mine.some((j) => poll.takes.unreadable.includes(claimRun(j.job))))) return true;
  return false;
}
// The kinds of the built-in owner-only list (packages/contracts/src/owner-paths.mts) with the level each row reaches and the config's paths for each.
const isOwnerKind = (a: Action): a is OwnerKind => (OWNER_KIND_NAMES as readonly string[]).includes(a);
const ownerListsOf = (cfg: Pick<Config, 'answers' | 'ownerPaths'>): OwnerLists => Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, { level: levelFor(cfg.answers, kind), ...cfg.ownerPaths[kind] }])) as OwnerLists;
// A default taken by a merge at never, said after the merge in one comment and recorded; the merge stands without its comment, so a
// failed post (said, the log) is recorded without a link and not posted again.
export function mergedAtNever(c: Taken, body: string, said: (e: unknown) => void, answers?: Config['answers']) {
  try { defaulted(c, (allow) => (allow ? '' : comment(c.repo, c.n, body)), answers); } catch (e) {
    said(e);
    chose(c, null, answers);
  }
}
// A count comment; a head it names is recorded first (restarted). One whose reasons take one more follow-up past the safety stop at never (moreOf) is a default taken. once: no
// later poll posts it again, so a failed post still records the default, without a link.
export const counted = (repo: string, n: number, body: string, once = false) => {
  const named = namedHead(body);
  if (named) restarted(repo, n, named);
  const why = moreOf(body);
  if (why === null) return void comment(repo, n, body);
  const taken: Taken = { repo, n, kind: 'safety stop', ask: 'never', reason: why };
  try { defaulted(taken, () => comment(repo, n, body)); } catch (e) {
    if (once) chose(taken, null);
    throw e;
  }
};
// A pull request step's error the next poll handles by itself, which is no failed step to notice.
class NextPoll extends Error {}
// The pull request's unresolved review threads, each by its opening comment; one without a readable author counts as a person's.
const reviewThreads = (repo: string, n: number) => repositoryOf(repo).unresolvedThreads(repo, n);
// Whether a commit of the pull request may have no verified signature. GitHub lists a pull request's first 250 commits only, so a
// full listing counts too: its worker checks every commit locally and re-signs.
function unverified(repo: string, n: number) {
  const verified = repositoryOf(repo).commitVerifications(repo, n);
  return verified.length >= 250 || verified.includes('false');
}
// GitHub lists at most 300 files of a comparison.
const COMPARED_FILES = 300;
// The files the squash merge of pr's judged head would land on its base, with their patches, from GitHub, or the reason there are
// none to judge. GitHub's test merge of the head into the base's tip, compared with that tip, is that change whatever the merge bases
// are, and each call names its commit, so nothing is read of another head. Not from the clone: a worker that shares its git
// directory can rewrite the history and the objects a local diff reads. A test merge GitHub has not made yet for this head and tip
// (the base moved) throws: no merge, and the next poll judges again. baseTip is the tip baseTipOf read for this decision; after a
// merge of this poll pollRepo still judges no other pull request of the repository, in case GitHub answers with the tip before it.
function landedFiles(repo: string, pr: Pr, baseTip: string): { files: ComparedFile[]; merge: string } | string {
  const { head, merge } = repositoryOf(repo).testMerge(repo, pr.number);
  if (head !== pr.headRefOid) return `the head moved to ${head}`;
  if (!COMMIT.test(merge)) throw new Error('not merged: GitHub has no test merge of the head');
  const parents = repositoryOf(repo).commitParents(repo, merge);
  if (parents.length !== 2 || parents[0] !== baseTip || parents[1] !== pr.headRefOid) throw new Error(`not merged: GitHub's test merge ${merge.slice(0, 7)} is not of the head into the base's tip`);
  const files = repositoryOf(repo).comparedFiles(repo, baseTip, merge);
  if (!Array.isArray(files)) return 'GitHub compared no files';
  if (files.length >= COMPARED_FILES) return `${files.length} changed files, the most GitHub compares`;
  return { files, merge };
}
// The package.json files of files whose scripts or pnpm settings the test merge changes against the base's tip (changes,
// merge-checks.mts manifestChanges) and those that add a dependency (added, addedDependencies), each side read from GitHub pinned to its
// commit, as landedFiles reads the files; a tree GitHub truncates counts as a change.
function manifestHolds(repo: string, files: ComparedFile[], baseTip: string, merge: string): { changes: string[]; added: ReturnType<typeof addedDependencies> } {
  if (!files.some((f) => [f.path, f.previousPath].some((p) => p !== null && isManifest(p)))) return { changes: [], added: [] };
  const base = repositoryOf(repo).treeBlobs(repo, baseTip, 'package.json');
  const head = repositoryOf(repo).treeBlobs(repo, merge, 'package.json');
  if (base.truncated || head.truncated) return { changes: [`unread: the tree of ${(base.truncated ? baseTip : merge).slice(0, 7)} is more than GitHub lists`], added: [] };
  const text = (blobs: [string, string][], path: string) => { const sha = blobs.find(([p]) => p === path)?.[1]; return sha === undefined ? null : repositoryOf(repo).blobText(repo, sha); };
  // Both checks read each manifest: once each from GitHub.
  const seen = new Map<string, { base: string | null; head: string | null }>();
  const read = (path: string) => { let sides = seen.get(path); if (!sides) seen.set(path, sides = { base: text(base.blobs, path), head: text(head.blobs, path) }); return sides; };
  return { changes: manifestChanges(files, read), added: addedDependencies(files, read) };
}
// The tip of base, read from GitHub when a merge is decided: the poll's read of the default branch can be minutes old.
function baseTipOf(repo: string, base: string): string {
  const tip = repositoryOf(repo).branchTip(repo, base);
  if (!COMMIT.test(tip)) throw new Error(`not merged: the tip of ${base} has no commit id`);
  return tip;
}
// The links of the base's tip as [path, read] pairs for sensitiveFiles (read gives a link's target), or the reason there are none to
// judge. From GitHub, pinned to the commit, for the reason landedFiles gives; a tree GitHub truncates cannot be judged.
function baseLinks(repo: string, baseTip: string): [string, () => string][] | string {
  const tree = repositoryOf(repo).treeLinks(repo, baseTip);
  if (tree.truncated) return `the tree of ${baseTip.slice(0, 7)} is more than GitHub lists`;
  return tree.links.map(([path, sha]) => [path, () => repositoryOf(repo).blobText(repo, sha)]);
}
// Merges pr pinned to the head the gate judged, never with --admin or --auto; where its base requires a merge queue (queue), enqueues it
// pinned to that head, and the queue merges it later by its own merge method; not where a take landed since the poll's read (taken).
// The review bots (bots) are never waited on (withoutBots). A part of a stack (stacked) merges by the asynchronous merge, which the legacy
// merge endpoints cannot do for one, and which queues it where the base has a merge queue. Returns what happened.
export function merge(repo: string, n: number, head: string, base: string, queue: boolean, taken: () => boolean, release: (now: Pick<Pr, 'headRefName' | 'title' | 'labels'>) => Release = () => null, bots: () => string[] = () => [], stacked = false): string {
  // Read again: a check can turn red after the list was read (merge.mts does the same).
  const now = repositoryOf(repo).pullRequest(repo, n);
  // --match-head-commit pins the head only: a retargeted pull request would land on a base the file check did not use.
  if (now.baseRefName !== base) return `not merged: the base changed to ${now.baseRefName}`;
  const read = headChecks(repo, now.headRefOid, repositoryOf(repo).commitChecks(repo, now.headRefOid));
  const own = withoutBots(read, bots, () => read);
  const checks = checkStates(own.checks);
  // A session or the owner may have taken it since the list was read.
  const skipped = now.isDraft ? 'a draft' : skipReason(now, false, labelsOf(repo), release(now));
  if (skipped) return `not merged: ${skipped}`;
  if (now.headRefOid !== head) return `not merged: the head moved to ${now.headRefOid}`;
  if (checks.some((c) => c.state !== 'green') || !mergeable(now.mergeStateStatus, own.bots)) return 'not merged: the checks changed';
  if (taken()) return 'skip: taken';
  let failed = '';
  // The head the queue entry holds, null for none.
  let queued: string | null = null;
  // The asynchronous merge of a stack's part still runs: it ends by itself, merged or not.
  let running = false;
  try {
    // An auto-merge already on is not the gate's: off first, so a later head of the author's is not merged or enqueued by it unjudged.
    if ((stacked || queue) && now.autoMerge) repositoryOf(repo).disableAutoMerge(repo, n);
    if (stacked) {
      const result = repositoryOf(repo).mergeStack(repo, n, head);
      if (result === 'queued') queued = head;
      else if (result === 'pending') running = true;
    } else if (queue) {
      queued = repositoryOf(repo).enqueuePullRequest(repo, n, head);
      if (queued === null) failed = 'the merge queue gave no entry';
    } else repositoryOf(repo).mergePullRequest(repo, n, head);
  } catch (e) { failed = message(e); }
  // The merge command may turn auto-merge on in place of a merge, which would merge later without the gate.
  let after: PullRequest;
  try {
    after = repositoryOf(repo).pullRequest(repo, n);
    if (after.autoMerge && queued === null) repositoryOf(repo).disableAutoMerge(repo, n);
  } catch (e) {
    // Not read, or auto-merge not turned off: once more, so the stop leaves no merge for later.
    // A queue entry holds on until the host's queue merges it or takes it out; GitLab marks a train car as auto-merge, which stays.
    if (queued === null) try { repositoryOf(repo).disableAutoMerge(repo, n); } catch { /* none on, or still not reachable */ }
    const line = `not confirmed merged (${message(e)}); auto-merge may be on: check it; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
  if (after.autoMerge && queued === null) {
    const line = `not merged: the merge command turned on auto-merge, turned off again; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
  if (after.state === 'MERGED') return `merged ${head}`;
  // Queued: merging, which the queue finishes or takes back; GitHub reports its merge state UNKNOWN meanwhile, so decide waits.
  if (queued === head) return `queued ${head}`;
  if (running) return `pending ${head}`;
  if (queued !== null) {
    // Its head moved: GitHub may have taken it out already, so a failed dequeue is said, not hidden.
    let out = 'taken out again';
    try { repositoryOf(repo).dequeuePullRequest(repo, n); } catch (e) { out = `not taken out (${message(e)}): check the queue`; }
    const line = `not queued: its head was ${queued} after the enqueue, not the judged ${head}; ${out}; labelled ${labelsOf(repo).needsHuman}`;
    ownerLabel(repo, n, 'pull request', line);
    return line;
  }
  if (!failed) return `not merged (${after.state})`;
  const line = `not merged (${after.state}): ${failed}; labelled ${labelsOf(repo).needsHuman}`;
  // A merge GitHub refused (a method the repository forbids, say) would fail on every poll: the owner takes it.
  if (after.state === 'OPEN') ownerLabel(repo, n, 'pull request', line);
  return line;
}
// The run a pull request's next run continues in (startWorker): its newest job, once the watcher stopped it at its usage cap and handled
// its end; null otherwise, also once a later run started on it.
export function cappedRun<J extends Pick<Job, 'repo' | 'pr' | 'capped' | 'handled' | 'waitedOut' | 'stopped' | 'closed' | 'stuck'>>(jobs: J[], repo: string, pr: number): J | null {
  const last = jobs.findLast((j) => j.pr === pr && sameRepo(j.repo, repo));
  return (last?.capped && last.handled) || (last?.waitedOut && !last.handled && !last.stopped && !last.closed && !last.stuck) ? last : null;
}
// The revert rate of agent in tasks.jsonl (grade.mts revertRate), or unread where it cannot be read: the error goes to the log alone,
// as a grade's reasons reach a pull request comment.
const revertOf = (agent: string) => {
  try { return revertRate(fold(readTasks(TASKS)), agent); } catch (e) {
    log(`tasks.jsonl not read for a merge grade: ${message(e)}`, 'warn');
    return { agent, unread: true as const };
  }
};
// The merge grade of pull request pr of repo (grade.mts), read once it would merge: its body's merge risk lines where self, the
// watcher's login, opened it; the Risk mentions of its closing issues and of the issues of its build job and of the flow runs of it
// (flowRunsOf), high where one cannot be read (a rate limit still stops the poll); whether one of those runs ran as critical
// work (a run's class), as its body's closing line is its worker's text; and the revert rate of its agent in tasks.jsonl, high where that cannot be read. Its build job: the newest job
// of pr with an agent that is no follow-up, regenerate or schedule, as a build continued past its usage cap may run on another agent.
// shortcut: read again on every poll a medium grade waits outside mergeHours; keep it per head in memory once those reads add up.
// Whether job is a build job of pr of repo (no follow-up, regenerate or schedule), by its pull request, else its branch.
const buildOf = (repo: string, pr: Pr) => (j: Job) => sameRepo(j.repo, repo) && !j.followUp && !j.regenerate && !j.schedule && (j.pr === undefined ? j.branch === pr.headRefName : j.pr === pr.number);
// Whether run is a red fix's (flow-runner.mts redOf), false where its start cannot be read.
const redFix = (run: RunState) => { try { return redOf(run) !== null; } catch { return false; } };
function mergeGrade(repo: string, pr: Pr, jobs: Job[], runs: ReturnType<typeof flowRunsOf>, labelledCritical: boolean, self: string, appBot?: string | null): Graded {
  const built = jobs.findLast((j) => buildOf(repo, pr)(j) && j.agent !== undefined);
  const refs = new Map(repositoryOf(repo).closingIssues(repo, pr.number).map((i) => [`${i.repo}#${i.number}`.toLowerCase(), i]));
  if (built?.issue !== undefined) refs.set(`${homeOf(built)}#${built.issue}`.toLowerCase(), { repo: homeOf(built), number: built.issue });
  for (const r of runs) for (const n of [r.issue, ...(r.batch?.issues ?? [])]) if (n !== null) refs.set(`${issueHome(r)}#${n}`.toLowerCase(), { repo: issueHome(r), number: n });
  return grade({
    body: isOwnAuthor(pr.author?.login, self, appBot) ? repositoryOf(repo).pullRequest(repo, pr.number).body : null,
    issues: [...refs.values()].map((i) => {
      const ref = `${i.repo}#${i.number}`;
      try { return { ref, body: trackerOf(i.repo).issue(i.repo, i.number)?.body ?? null }; } catch (e) {
        if (RATE_LIMIT.test(`${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`)) throw e;
        log(`${repo}#${pr.number}: ${ref} not read for its merge grade: ${message(e)}`, 'warn');
        return { ref, body: null };
      }
    }),
    // A red fix's run takes the critical flow, yet grades no higher for it: its pull request merges past the red hold without the owner
    // (cedarloom#1815). A run whose start cannot be read counts as critical.
    critical: labelledCritical || runs.some((r) => r.risk === 'critical' && !redFix(r)),
    revert: built?.agent === undefined ? null : revertOf(built.agent),
  });
}
// The risk class of pr, a pull request of the watcher: the highest of its build
// job's level and the classes of its flow runs (flowRunsOf), a run escalated after its last step job included, else the Risk line of its
// build job's issue, else critical; then over that by its own risk labels (labelRisk), a lower one counting where the watcher's login
// added it last (ownerAdded), on GitHub alone, whose pull requests share the issues' numbers and label history. Never the pull
// request's body, which its worker writes.
function prRisk(repo: string, pr: Pr, jobs: Job[], runs: ReturnType<typeof flowRunsOf>, poll: Poll): Risk {
  const built = jobs.findLast(buildOf(repo, pr));
  const known = [built?.role?.risk, ...runs.map((r) => r.risk)].flatMap((r) => (r ? [RISKS.indexOf(r)] : []));
  const named = known.length || built?.issue === undefined ? undefined : riskClass(trackerOf(homeOf(built)).issue(homeOf(built), built.issue)?.body ?? null);
  const own = known.length ? RISKS[Math.max(...known)]! : ((named?.toLowerCase() ?? 'critical') as Risk);
  return labelRisk(own, pr.labels.map((l) => l.name), labelsOf(repo).risk, (label) => namesOf(repo).issues === 'github' && ownerAdded(repo, pr.number, label, poll));
}
// Whether head, origin's branch as fetched now, descends from one of left and changes no sensitive path since it (sensitiveFiles, by the
// links of the default branch's tip base, read only for a change): its sensitive files are then those of that head of left.
function ownSince(git: ReturnType<typeof hookFreeGit>, repo: string, branch: string, head: string, left: string[], base: string, sensitivePaths: string[]): boolean {
  if (!BRANCH.test(branch)) throw new Error('a branch has no plain name');
  git('fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
  if (git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim() !== head) return false;
  let links: [string, () => string][] | string | undefined;
  return left.some((from) => {
    try { git('merge-base', '--is-ancestor', from, head); } catch { return false; }
    // Without renames a moved file counts by both its paths.
    const files = git('diff', '--no-renames', '--name-only', '-z', from, head, '--').split('\0').filter(Boolean);
    if (!files.length) return true;
    links ??= baseLinks(repo, base);
    return typeof links !== 'string' && sensitiveFiles(files, sensitivePaths, links).length === 0;
  });
}
// The run journals, read once per poll.
const runsRead = new WeakMap<Poll, ReturnType<typeof listRuns>>();
// The runs of the journal as this poll first read them, and those it could not read.
const listedOf = (poll: Poll): ReturnType<typeof listRuns> => {
  if (!runsRead.has(poll)) runsRead.set(poll, listRuns());
  return runsRead.get(poll) ?? { runs: [], unreadable: [] };
};
const runsOf = (poll: Poll): RunState[] => listedOf(poll).runs;
// The flow runs of repo whose pull request is pr, as this poll read the journals, and an open one on its branch that recorded no pull
// request yet (one it opened before the record), never for a fork's pull request; oldest first. critical: one ran at class critical.
const flowRunsOf = (poll: Poll, repo: string, pr: { number: number; headRefName: string; isCrossRepository?: boolean }): RunState[] & { critical: boolean } => {
  const runs = runsOf(poll).filter((r) => isFlowRun(r.runId) && sameRepo(r.repo, repo) && (r.pr === pr.number || (r.pr === null && r.status === 'open' && !pr.isCrossRepository && r.branch === pr.headRefName))).sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  return Object.assign(runs, { critical: runs.some((r) => r.risk === 'critical') });
};
// Which of files are sensitive on repo (sensitiveFiles), by the links of the base's tip, read at the first call: every one without them.
function sensitiveOn(repo: string, tip: () => string, cfg: Config): (files: string[]) => string[] {
  let links: ReturnType<typeof baseLinks> | undefined;
  return (files) => { links ??= baseLinks(repo, tip()); return typeof links === 'string' ? files : sensitiveFiles(files, [...cfg.sensitivePaths, ...blockedPaths(cfg.ownerPaths)], links); };
}
// Records and posts the findings the newest review follow-up of pr handed over at its end (review-record.mts), once. A result file that
// cannot be read posts nothing: the review counts as one without findings (decide).
function postFindings(repo: string, pr: Pr, cfg: Config, poll: Poll) {
  const at = `${repo}#${pr.number}`;
  const job = poll.jobs.findLast((j) => sameRepo(j.repo, repo) && j.pr === pr.number && j.review);
  if (!job?.handled || job.stopped || !job.worktree || !job.head) return;
  const review = { job: job.job, repo, pr: pr.number, head: job.head, worktree: job.worktree };
  if (recorded(review)) return;
  let findings: Finding[];
  try { findings = handedOver(review.worktree); } catch (e) { return note(poll, `${at} findings`, `of review follow-up ${job.job} not posted: ${message(e)}`, 'warn'); }
  if (!findings.length || takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) return;
  let summary = cfg.reviewFindings === 'summary';
  if (cfg.reviewFindings === null) try { summary = repositoryOf(repo).isPublic(repo); } catch (e) {
    summary = true;
    note(poll, `${at} findings`, `posted as on a public repository, its visibility was not read: ${message(e)}`, 'warn');
  }
  publish(review, findings, summary, sensitiveOn(repo, () => baseTipOf(repo, pr.baseRefName), cfg), (body) => comment(repo, pr.number, body));
}
// The review gate of pr at risk (decide's review), null where required, the class it needs a review at (reviewAfter), is null and no needs-human verdict holds: the standing of its head by
// the verdicts the runs of its pull request recorded (a run without one: of its branch; a needs-human one the owner answered by removing the label counts as a pass, ownerCleared) under the gates of risk or a higher class
// (packages/config/src/verdict.mts), judged in the clone against the tip of its base. A head that moved since the list was read throws, and the pull
// request waits for the next poll. A recheck since a commit that is no ancestor of the head, as after a force push, takes a full review.
// shortcut: the head's merge base comes from the clone, which workers share; take it from the repository provider once one offers it.
function reviewGate(repo: string, clone: () => string, pr: Pr, cfg: Config, poll: Poll, risk: Risk, required: Risk | null, answered: () => { labelled: string | null; unlabelled: string | null }): { standing: Standing; fixRounds: number } | null {
  const gate = cfg.flow.gates[risk];
  const rules = new Set(RISKS.slice(RISKS.indexOf(risk)).map((r) => ruleHashOf(r, cfg.flow.gates[r])));
  const verdicts = ((v) => (holdsHuman(v) ? ownerCleared(v, answered().labelled, answered().unlabelled) : v))(runsOf(poll).filter((r) => sameRepo(r.repo, repo) && (r.pr === null ? r.branch === pr.headRefName : r.pr === pr.number)).flatMap((r) => r.verdicts).filter((v) => rules.has(v.ruleHash)));
  if (!required && !holdsHuman(verdicts)) return null;
  if (!verdicts.length) return { standing: { valid: false, failed: false, recheck: null }, fixRounds: gate.fixRounds };
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone());
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName);
  if (head !== pr.headRefOid) throw new NextPoll(`review gate: the head moved to ${head}, judged on the next poll`);
  const base = tip(pr.baseRefName);
  const at = { headSha: head, baseSha: git('merge-base', head, base).trim() };
  const sensitive = sensitiveOn(repo, () => base, cfg);
  const found = standing(verdicts, { treeSha: git('rev-parse', `${head}^{tree}`).trim(), baseSha: at.baseSha }, required ? gate.review : 0, (v) => freshness(git, v, at, { recheckShare: cfg.flow.recheckShare, sensitive }));
  const ancestor = (commit: string) => { try { git('merge-base', '--is-ancestor', commit, head); return true; } catch { return false; } };
  return { standing: !found.valid && found.recheck && !ancestor(found.recheck.since) ? { ...found, recheck: null } : found, fixRounds: gate.fixRounds };
}
// The round gate's shadow of follow-up f on pr (tasks.mts roundGate): logs whether each of its review bot threads would start or skip it,
// and gives the counts its job records. It runs once the worker runs and its count comment is posted, so its reads change no start; a
// push it cannot read is logged and records none.
function shadowGate(repo: string, pr: Pr, f: Extract<Decision, { action: 'follow-up' }>): RoundGate | undefined {
  if (!('pushed' in f) || f.pushed === undefined || !f.threads?.length) return undefined;
  try {
    const judged = roundGate(f.threads, comparedSince(repo, f.pushed, pr.headRefOid));
    for (const { thread, start } of judged) log(`${repo}#${pr.number}: round gate shadow, follow-up ${f.n}: ${start ? 'would-start' : 'would-skip'} ${thread.url}`);
    const wouldSkip = judged.filter((j) => !j.start).length;
    return { wouldStart: judged.length - wouldSkip, wouldSkip };
  } catch (e) {
    log(`${repo}#${pr.number}: round gate shadow not read: ${message(e)}`, 'warn');
    return undefined;
  }
}
// d.signed: the rules of the base require signed commits; d.logs: the failed steps of the head's runs; d.facts: the config facts;
// d.redCi: the followUp.redCi steps, which run where checks failed (start-points.mts); d.reviewAfter: the class the review follow-up
// reviews the pull request at once green (reviewAfter), null where none does.
function startFollowUp(repo: string, clone: string, pr: Pr, d: Extract<Decision, { action: 'follow-up' }> & { signed: boolean; logs: StepLog[]; facts: string; redCi: PointStep[]; reviewAfter: Risk | null }, room: { candidate: AnyCandidate | null; role: Role; usage?: Usage; modelServer?: string }, poll: Poll) {
  // The provider's start fetches the head only: a conflict's merge needs origin's base as it is now, also in a clone made just before. Its
  // continue fetches nothing: a worker that continues a capped run (cappedRun) merges in the head as it is now.
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  // A conflict's worker starts mid-merge of the base's tip, which the provider's start merges in (--merge), and its brief names the
  // conflicts that merge leaves.
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const base = conflicted(d.reasons) ? tip(pr.baseRefName) : undefined;
  const merge = base === undefined ? undefined : { commit: base, conflicts: mergeConflicts(git, tip(pr.headRefName), base) };
  // A run that continues a capped one answers what that one did: it stays requested; a concurrently cancelled set-aside job is not continued.
  const prior = cappedRun(poll.jobs, repo, pr.number);
  const capped = prior?.waitedOut && syncCancelled(prior) ? null : prior;
  const requested = d.texts.length > 0 || !!d.resume || capped?.requested === true;
  const warn = (line: string) => log(`${repo}#${pr.number}: ${line}`, 'warn');
  const red = d.failed.length ? redCiContext(d.redCi, { repo, pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, failed: d.failed, logs: d.logs }, warn) : null;
  const job = startWorker(clone, brief({ repo, pr, ...d, labels: labelsOf(repo), ...(merge ? { merge } : {}), ...(red?.texts.length ? { context: red.texts } : {}) }), { repo, pr: pr.number, followUp: true, ...(conflicted(d.reasons) ? { conflict: true } : {}), ...(requested ? { requested: true } : {}), branch: pr.headRefName, count: countLine(d), head: pr.headRefOid }, undefined, room, poll, capped, base === undefined ? undefined : { base: pr.baseRefName, commit: base });
  if (red) recordRedCi(job.job, kindOf(job), red.outputs, warn);
  // Counted once the worker runs, so a start that failed costs no attempt; a failed post is posted again next poll (cycle).
  try { countJob(job, poll.jobs); } catch (e) { log(`${repo}#${pr.number}: count comment not posted yet: ${message(e)}`, 'warn'); }
  const gate = shadowGate(repo, pr, d);
  if (gate) {
    job.roundGate = gate;
    writeJobs(poll.jobs);
  }
}
// The providers a regenerate job runs under: it always runs through plain, which places its worktree as theirs.
const REGENERATING = ['plain', 'terminal'];
// The files whose change on the pull request could make the dev container, its Compose services or its image run something on this host
// or see more of it: no regenerate job runs where the head changes one.
const SANDBOX = /(^|\/)(\.devcontainer(\/|\.json$|$)|\.env(\.[^/]*)?$|[^/]*compose[^/]*\.ya?ml$|Dockerfile[^/]*$|Containerfile[^/]*$)/i;
// A conflict follow-up whose conflicts are all in generated files (generatedOnly), started as a regenerate job through the plain
// provider in place of a worker (docs/watcher/follow-ups.md#follow-ups, Generated files): only where the follow-up is the conflict alone with no
// resume and no capped run to continue, base is the default branch and wants no signed commits, the project config sets followUp.conflict,
// its default branch's tip holds a dev container config, the head changes no SANDBOX file, the session provider is plain or terminal,
// and no regenerate job ran at this head and base tip. Returns its job, else null; a start that fails throws, and so does fence, run
// right before the start, to hold it.
function startRegenerate(repo: string, clone: string, pr: Pr, f: Extract<Decision, { action: 'follow-up' }>, cfg: Config, poll: Poll, defaultBranch: string, signed: boolean, fence: () => void): Job | null {
  const conflict = cfg.flow.points.followUp.conflict;
  if (!conflict || !REGENERATING.includes(sessionOf(poll.cfg.watch, repo, poll.cfg.session)) || signed || pr.baseRefName !== defaultBranch) return null;
  if (f.reasons.length !== 1 || !conflicted(f.reasons) || f.resume || cappedRun(poll.jobs, repo, pr.number)) return null;
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) return null;
  if (poll.jobs.some((j) => j.regenerate?.base === base && j.head === head && j.pr === pr.number && sameRepo(j.repo, repo))) return null;
  // The config the dev container CLI reads first.
  const config = DEV_CONFIGS.find((path) => { try { git('cat-file', '-e', `${base}:${path}`); return true; } catch { return false; } });
  if (config === undefined) return null;
  const fork = git('merge-base', head, base).trim();
  if (git('diff', '--no-renames', '--name-only', '-z', fork, head).split('\0').some((path) => SANDBOX.test(path))) return null;
  const conflicts = mergeConflicts(git, head, base);
  if (!generatedOnly(conflicts, cfg.generated)) return null;
  const files = conflicts.map((c) => c.file);
  mkdirSync(join(DIR, 'briefs'), { recursive: true, mode: 0o700 });
  const file = join(DIR, 'briefs', `${repo.replace('/', '-')}-${pr.headRefName.replaceAll('/', '-')}.regenerate.json`);
  writeFileSync(file, JSON.stringify({ files, commands: conflict.steps.map((s) => s.container), gate: conflict.gate.container, base: pr.baseRefName, head, config, engine: cfg.containerEngine } satisfies RegenerateSpec), { mode: 0o600 });
  try {
    fence();
    const started = provider('plain', 'regenerate', '--repo', clone, '--branch', pr.headRefName, '--merge', base, '--spec-file', file, ...(cfg.worktreesBesideClone ? ['--worktrees-beside-clone'] : [])) as { job: string; worktree?: unknown };
    const record: Job = { job: started.job, sessionProvider: 'plain', repo, pr: pr.number, branch: pr.headRefName, head, started: new Date().toISOString(), version: VERSION, regenerate: { base, files, count: countLine(f, [], { regenerated: files }) }, ...(typeof started.worktree === 'string' && started.worktree ? { worktree: started.worktree } : {}) };
    poll.jobs.push(record);
    writeJobs(poll.jobs);
    return record;
  } finally {
    rmSync(file, { force: true });
  }
}
// Whether pr's head holds tip, the base's tip a merge judges. A head behind it was green only against an older base, and GitHub's test
// merge may stay at that older base for hours: the watcher merges the base in first (mergeBase) and merges once the new head is green.
function holdsTip(clone: string, pr: Pr, tip: string): boolean {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  const git = hookFreeGit(clone);
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  // Exit 1: not an ancestor; any other failure throws.
  try { git('merge-base', '--is-ancestor', tip, pr.headRefOid); } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
  return true;
}
// Merges origin's base into pr's head in the clone, with no working tree, and pushes the merge commit, signed whenever the base's
// rules require it or git has commit.gpgsign enabled; fence runs right before the push and throws to hold it. Returns the pushed
// commit, or on a conflict, which a conflict follow-up resolves, the files it left conflicted.
export function mergeBase(clone: string, pr: Pick<Pr, 'baseRefName' | 'headRefName' | 'headRefOid'>, signed: boolean, fence: () => void, git: (...args: string[]) => string = hookFreeGit(clone)): string | string[] {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  if (head !== pr.headRefOid) throw new Error(`the head moved to ${head}`);
  let tree: string;
  // Exit 1: the merge conflicts; any other failure throws.
  try { tree = git('merge-tree', '--write-tree', '--name-only', '--no-messages', head, base).split('\n')[0] ?? ''; } catch (e) {
    if ((e as { status?: number }).status === 1) return conflictedFiles(String((e as { stdout?: unknown }).stdout ?? ''));
    throw e;
  }
  const sign = signed || gitSigns(git);
  const commit = git('commit-tree', ...(sign ? ['-S'] : []), '-p', head, '-p', base, '-m', `Merge branch '${pr.baseRefName}' into ${pr.headRefName}`, tree).trim();
  fence();
  // No force: a head pushed since the fetch rejects the push.
  git('push', '--quiet', 'origin', `${commit}:refs/heads/${pr.headRefName}`);
  return commit;
}
// The open Dependabot, code scanning and secret scanning alerts of repo: a fix per group of fixable ones, within the cap, while
// alerts.fix is on, and an owner issue for each other one. A fix is a flow run of the template flow.select picks at ALERT_RISK, on the
// group's task (alertTask). An alert key in alerts.json or in an open fix run is handled and gets nothing again, until the owner closes
// the issue of its failed fix run (retry); an urgent alert's owner issue reopens once closed for REOPEN_DAYS. open: the open pull requests.
function pollAlerts(repo: string, clone: () => string, base: string, open: OpenPr[], cfg: Config, poll: Poll, paused: boolean) {
  const { fix } = cfg.alerts, build = cfg.models.build;
  const read: Partial<Record<AlertKind, SecurityAlert[]>> = {};
  for (const kind of ALERT_KINDS) {
    try {
      read[kind] = repositoryOf(repo).alerts(repo, kind);
      note(poll, `${repo} ${kind} alerts`, 'read');
    } catch (e) { note(poll, `${repo} ${kind} alerts`, `not read: ${message(e)}`, 'warn'); }
  }
  const handled = readJson<Handled>(ALERTS, {});
  // save writes this poll's changes to handled into alerts.json as it is now, under its lock: another write since the read above (a run's
  // or a job's end, another repository's start) stays. write does the same where the caller holds the lock.
  let since = structuredClone(handled);
  const write = () => {
    const now = readJson<Handled>(ALERTS, {});
    for (const k of new Set([...Object.keys(since), ...Object.keys(handled)])) {
      if (JSON.stringify(since[k]) === JSON.stringify(handled[k])) continue;
      if (handled[k] === undefined) delete now[k];
      else now[k] = handled[k];
    }
    writeJson(ALERTS, now);
    since = structuredClone(handled);
  };
  const save = () => edited(ALERTS, write);
  const alerts = triage(repo, read, repositoryOf(repo));
  const closed = (n: number) => {
    let state: string | null;
    try { state = issueState(repo, n); } catch (e) { note(poll, `${repo} owner issue #${n}`, `state not read: ${message(e)}`, 'warn'); return false; }
    if (state !== null) return state === 'CLOSED';
    // A deleted issue stands for nothing: its alerts keep their job and retry no more.
    for (const [k, h] of Object.entries(handled)) if (h.job !== undefined && h.issue === n) handled[k] = { job: h.job };
    save();
    note(poll, `${repo} owner issue #${n}`, 'gone: its alerts no longer retry');
    return false;
  };
  const again = retry(alerts, handled, closed);
  if (again.length) { save(); note(poll, `${repo} alerts`, `owner issue closed: ${again.map((a) => `#${a.number}`).join(', ')} get ${fix ? 'a new fix' : 'an owner issue, as alerts.fix is off'}`); }
  // An alert fix's flow run holds its alerts while it is open, also where its start was not recorded in alerts.json, and so does an ended
  // one whose end is not settled yet (unsettled.json), which may still name them. One whose start cannot be read may hold any, and so may a
  // flow run journal that cannot be read, so then no fix starts this read.
  const unreadJournal = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
  let unread = unreadJournal ? `flow run ${unreadJournal.runId}'s journal not read: ${unreadJournal.error}` : undefined;
  const unsettledRuns = readJson<Record<string, string>>(UNSETTLED, {});
  const inRuns = new Set(runsOf(poll).filter((r) => sameRepo(r.repo, repo) && isFlowRun(r.runId) && (r.status === 'open' || Object.hasOwn(unsettledRuns, r.runId))).flatMap((r) => {
    try { return alertsOf(r).alerts; } catch (e) { unread ??= `flow run ${r.runId}'s start not read: ${message(e)}`; return []; }
  }));
  // An alert's entry holds it while it names an owner issue, or a holder still there: a flow run of the journal, or a job of jobs.json
  // that runs or has a pull request. One whose holder is gone without either (a worker that ended without a pull request, say) holds none.
  const holders = new Set([...runsOf(poll).map((r) => r.runId), ...poll.jobs.filter((j) => !(j.handled && j.pr === undefined)).map((j) => j.job)]);
  const holds = (e: Handled[string] | undefined) => e !== undefined && e.retry === undefined && (e.issue !== undefined || e.job === undefined || holders.has(e.job));
  const { fixes, covered, reports } = todo(alerts, (k) => holds(handled[k]) || inRuns.has(k), open, fix);
  for (const { group, pr } of covered) note(poll, `${repo} ${group[0]?.kind} alert #${group[0]?.number}`, `fix skipped: Dependabot's open pull request #${pr} bumps ${group[0]?.fix?.package}`);
  const done = (alerts: Alert[], value: Handled[string]) => { for (const a of alerts) handled[a.key] = value; save(); };
  for (const group of fixes) {
    const first = group[0];
    if (!first) continue;
    const at = `${repo} ${first.kind} alert #${first.number}`;
    if (paused) { noteHeld(poll, at, `fix held: ${PAUSED}`); continue; }
    if (unread !== undefined) { noteHeld(poll, at, `fix held: ${unread}`); continue; }
    const issue = group.map((a) => handled[a.key]?.retry).find((n) => n !== undefined);
    queue(poll, { repo, work: 'alert', at, number: first.number, title: `${first.kind} alert${first.fix ? ` in ${first.fix.package}` : ''}` }, (hold) => {
      try {
        const room = admitted(poll, { build });
        if (!room.fits) return hold(`fix held: ${room.line}`);
        // A scope's limit holds this fix alone: it skips maxOpenPullRequests but takes a worker.
        const limit = scopeHeld(poll, repo, false);
        if (limit) return hold(`fix held: ${limit}`);
        const branch = `cedarloom/${first.kind}-${first.number}`, alerts = group.map((a) => a.key), files = first.fix ? [first.fix.manifest] : [];
        let picked: Selected;
        try { picked = pickTemplate(cfg.flow, { risk: ALERT_RISK, repo, paths: files, labels: [] }, pickAt(clone(), base, repo)); } catch (e) {
          if (e instanceof FlowValidationError) return hold(`fix held: ${e.message}`);
          throw e;
        }
        const runId = startFlowRun({ repo, clone: clone(), base, branch, issue: null, alerts, ...(issue === undefined ? {} : { retries: issue }), body: alertTask(group), risk: ALERT_RISK, labels: [], taskKeys: issue === undefined ? [] : [key(repo, issue)], template: picked.template, step: picked.step, sandbox: poll.cfg.sandbox, files, config: cfg }, flowHooks);
        // The run holds its alerts once alerts.json names it, written under the lock its end settles them under (alertRunEnded), so
        // whether it ended is read under that lock too. A run that ended first, as one whose start was not recorded or one
        // `cedarloom cancel` ended meanwhile, is not named: its end settled its alerts, or does once its unsettled end is settled.
        const ended = edited(ALERTS, () => {
          const run = reduceRun(runId, readJournal(runId).events);
          if (run.status === 'ended') return run;
          // A failed write leaves handled as it was, so no later save of this read names the run.
          const before = group.map((a) => [a.key, handled[a.key]] as const);
          for (const a of group) handled[a.key] = { job: runId };
          try { write(); } catch (e) {
            for (const [k, v] of before) { if (v === undefined) delete handled[k]; else handled[k] = v; }
            throw e;
          }
          return null;
        });
        if (ended) return hold(`fix not started: flow run ${runId} ended ${ended.outcome ?? ''} before it held its alerts: ${ended.reason ?? ''}`, null);
        // The run holds its build's slot and its files' areas from its start (holdRunSlots), as a worker does: later starts of this
        // poll count them.
        poll.running.add(branchKey(repo, branch));
        poll.runFiles.set(branchKey(repo, branch), files);
        return note(poll, at, `fix flow run ${runId} of ${picked.template} started for ${group.map((a) => `#${a.number}`).join(', ')} on ${branch}${issue === undefined ? '' : `, again after owner issue #${issue} was closed`}`);
      } catch (e) { hold(`fix not started: ${message(e)}`, null); }
    });
  }
  // An urgent alert's owner issue closed REOPEN_DAYS ago reopens with one comment. Reopen first: a failed reopen posts nothing and is
  // tried on the next read, and a failed comment leaves the issue open, which ends the repeat. The closing times of the watcher's
  // closed alert issues come from one search, made only once an urgent alert's issue asks for one. The search index can lag behind a
  // reopen, so only an issue whose own state is closed counts.
  let closings: Map<number, string> | undefined;
  const closedAt = (n: number) => {
    closings ??= new Map(trackerOf(repo).list(repo, { state: 'closed', search: 'in:title "Security alert" author:@me', limit: 1000 }).flatMap((i) => (i.state === 'CLOSED' && i.closedAt !== null ? [[i.number, i.closedAt] as const] : [])));
    return closings.get(n) ?? null;
  };
  let issuesLeft = ISSUES_PER_POLL;
  let due: ReturnType<typeof reopen> = [];
  try { due = reopen(alerts, handled, closedAt, Date.now()); } catch (e) { note(poll, `${repo} alerts`, `closed owner issues not read: ${message(e)}`, 'warn'); }
  for (const { issue, alert } of due) {
    const at = `${repo} ${alert.kind} alert #${alert.number}`;
    if (issuesLeft <= 0) { note(poll, `${repo} alerts`, 'owner issues to reopen wait for the next alert poll'); break; }
    issuesLeft--;
    try {
      trackerOf(repo).reopen(repo, issue);
      trackerOf(repo).comment(repo, issue, agentPost(reopenText(repo, alert.key, repositoryOf(repo))));
      note(poll, at, `still open ${REOPEN_DAYS} days after owner issue #${issue} closed: reopened`);
    } catch (e) { note(poll, at, `owner issue #${issue} not reopened: ${message(e)}`, 'warn'); }
  }
  for (const [i, a] of reports.entries()) {
    const at = `${repo} ${a.kind} alert #${a.number}`;
    if (i >= issuesLeft) { note(poll, `${repo} alerts`, `${reports.length - i} owner issues wait for the next alert poll`); break; }
    try {
      const issue = ownerIssue(repo, issueText(repo, a.key, repositoryOf(repo)));
      done([a], { issue });
      note(poll, at, `owner issue #${issue}`);
    } catch (e) { note(poll, at, `owner issue not opened: ${message(e)}`, 'warn'); }
  }
}
export function countJob(job: Job, jobs: Job[]) {
  if (job.count === undefined || job.pr === undefined) return;
  counted(job.repo, job.pr, job.count);
  job.counted = job.count;
  delete job.count;
  writeJobs(jobs);
}
// The labels the watcher creates in each repository it polls, by role, with their descriptions: those it sets and reads, with --force;
// and the label of an accepted plan item that is no ready spec, and uncapped, without it, so an owner's color and description stay.
const FORCED: [LabelRole, string][] = [['session', 'A session works on this pull request'], ['needsHuman', 'Waits for the owner'], ['fromBacklog', "A backlog run's plan: nothing changed. The owner accepts its items or closes it."], ['fromMaintain', "A maintain run's plan: nothing changed. The owner accepts its items or closes it."], ['planAccepted', 'The owner accepts the plan: its accepted items are filed as issues.']];
const KEPT: [LabelRole, string][] = [['plan', 'CedarLoom may read and plan the issue and ask on it; it does not start work.'], ['uncapped', 'Lifts the usage caps of this task when a writer adds it']];
// The code owners' logins of the CODEOWNERS file on the default branch: @login entries, and the members of @org/team entries. A
// team that cannot be read is left out and logged, so its members get no follow-up and no merge.
function ownersOf(repo: string, found: { file: string; text: string } | undefined, poll: Poll): string[] {
  if (!found) return [];
  const { file } = found;
  const { logins, teams } = codeOwners(found.text);
  for (const [org, team] of teams) {
    try { logins.push(...repositoryOf(repo).teamMembers(org, team)); } catch (e) {
      note(poll, `${repo} ${file}`, `team @${org}/${team} left out: ${message(e)}`, 'warn');
    }
  }
  return logins;
}
// Requests the reviews pr needs to merge (wantsReview), once per head: the reviewers watch.mts reviewers picks, the code owners' and
// rules' teams only of the repository's own organization. With nobody but its author to ask it logs why, once per head, and posts nothing.
function requestReviews(repo: string, pr: Pr, codeowners: { text: string } | undefined, poll: Poll) {
  const at = `${repo}#${pr.number}`;
  if (!wantsReview(pr, labelsOf(repo).needsHuman) || poll.reviewsAsked.get(at) === pr.headRefOid) return;
  if (!COMMIT.test(pr.headRefOid)) throw new Error('no head commit');
  // Set first: a request that fails is logged and not repeated on the next poll.
  poll.reviewsAsked.set(at, pr.headRefOid);
  const owner = (repo.split('/')[0] ?? '').toLowerCase();
  const files = repositoryOf(repo).pullRequestFiles(repo, pr.number);
  const coded = changedOwners(codeowners?.text ?? '', files);
  let account: { type: string; id: number } | undefined;
  const ownerAccount = () => (account ??= repositoryOf(repo).ownerAccount(repo));
  // A rules read that fails (a plan without rulesets, say) names no team, as for the signature rule.
  let required: RequiredReviewer[] = [];
  try { required = keptBranchRules(repositoryOf(repo), repositoryOf(repo).login(), repo, pr.baseRefName).requiredReviewers; } catch (e) {
    note(poll, `${at} rules`, `not read, taken as no required reviewers: ${message(e)}`, 'warn');
  }
  // A team that cannot be read is left out and logged, as in ownersOf.
  const ruled = rulesetTeams(required, files).flatMap((id) => {
    try { return [repositoryOf(repo).teamSlug(ownerAccount().id, id)]; } catch (e) {
      note(poll, `${at} team ${id}`, `left out: ${message(e)}`, 'warn');
      return [];
    }
  });
  const teams = [...coded.teams.filter(([org]) => org.toLowerCase() === owner).map(([, team]) => team), ...ruled];
  const requested = repositoryOf(repo).requestedReviewers(repo, pr.number);
  // Reviewed: an approval or change request of this head that stands; a comment, a dismissed review or one of an earlier head leaves its author to ask again.
  const reviewed = repositoryOf(repo).reviewersAt(repo, pr.number, pr.headRefOid);
  // An organization's admins include its owners; a user's repository has its owner alone.
  const fallback = () => ownerAccount().type === 'User' ? [owner] : repositoryOf(repo).admins(repo);
  const r = reviewers(pr, { owners: { logins: coded.logins, teams }, fallback, requested, reviewed });
  // Each reviewer's name for the log and its request.
  const asks: [string, { users: string[]; teams: string[] }][] = [...r.users.map((u): [string, { users: string[]; teams: string[] }] => [u, { users: [u], teams: [] }]), ...r.teams.map((t): [string, { users: string[]; teams: string[] }] => [`@${owner}/${t}`, { users: [], teams: [t] }])];
  if (asks.length) {
    const ask = (who: { users: string[]; teams: string[] }) => repositoryOf(repo).requestReviewers(repo, pr.number, who);
    // GitHub refuses the whole request for one reviewer it refuses (no access, say): then each goes on its own.
    let asked = asks.map(([name]) => name);
    const refused: string[] = [];
    try { ask({ users: r.users, teams: r.teams }); } catch {
      asked = [];
      for (const [name, who] of asks) try { ask(who); asked.push(name); } catch (e) { refused.push(`${name} (${message(e)})`); }
    }
    note(poll, `${at} reviews`, `at ${pr.headRefOid.slice(0, 7)}${asked.length ? ` review requested from ${asked.join(', ')}` : ''}${refused.length ? `; refused: ${refused.join(', ')}` : ''}`);
    // Every request refused (GitLab asks no group): the code owners' users, else the repository's owner or admins, are asked instead.
    if (!asked.length && refused.length) {
      const instead = reviewers(pr, { owners: { logins: coded.logins, teams: [] }, fallback, requested, reviewed }).users.filter((u) => !r.users.includes(u));
      if (instead.length) {
        try { ask({ users: instead, teams: [] }); note(poll, `${at} reviews`, `review requested from ${instead.join(', ')} instead`); } catch (e) { note(poll, `${at} reviews`, `refused: ${message(e)}`, 'warn'); }
      }
    }
  } else if (r.none) {
    note(poll, `${at} reviews`, `no review requested at ${pr.headRefOid.slice(0, 7)}: nobody but the author to ask`);
  }
}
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
// The reverted events (tasks.mts reverts) of repo's tasks merged in the last REVERT_DAYS days that tasks.jsonl does not mark reverted yet,
// and the fixed-after events (tasks.mts fixesAfter) of those merged in the last FIX_DAYS days it does not mark fixed yet, appended: the
// default branch base is fetched into the clone and its commits since the oldest such merge read, only while one waits.
function pollAfterMerge(repo: string, clone: () => string, base: string) {
  if (!BRANCH.test(base)) return;
  const events = readTasks(TASKS).filter((e) => sameRepo(e.repo, repo));
  const waiting = (event: 'reverted' | 'fixed-after', days: number) => {
    const since = new Date(Date.now() - days * 24 * HOUR).toISOString();
    const marked = new Set(events.flatMap((e) => (e.event === event ? [e.merge] : [])));
    return events.filter((e): e is Extract<Event, { event: 'closed' }> & { mergeCommit: string } => e.event === 'closed' && e.state === 'merged' && typeof e.mergeCommit === 'string' && e.at >= since && !marked.has(e.mergeCommit));
  };
  const merged = waiting('reverted', REVERT_DAYS);
  const unfixed = waiting('fixed-after', FIX_DAYS);
  if (!merged.length && !unfixed.length) return;
  const git = hookFreeGit(clone());
  git('fetch', '--quiet', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`);
  const oldest = [...merged, ...unfixed].map((e) => e.at).sort()[0]!;
  const commits = git('log', '-z', '--format=%H%x1f%cI%x1f%s%x1f%b', `--since=${oldest}`, `refs/remotes/origin/${base}`).split('\0').filter(Boolean).map((c) => {
    const [oid = '', at = '', subject = '', body = ''] = c.split('\x1f');
    return { oid: oid.trim(), at, subject, body };
  });
  // A merge commit missing from the clone has no subject to match; its `This reverts commit` line still counts.
  const subject = (oid: string) => { try { return git('log', '-1', '--format=%s', oid).trim(); } catch { return ''; } };
  for (const e of reverts(merged.map((closed) => ({ closed, subject: subject(closed.mergeCommit) })), commits)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: reverted by ${e.commit.slice(0, 7)}`);
  }
  if (!unfixed.length) return;
  // Each first-parent commit with the files it changed against its first parent, newest first; a day before the oldest merge, as a squash
  // merge's commit time may come a little before GitHub's merge time. Without -z git quotes a file name holding a control character, so
  // no name can hold the record mark or a line break; the quotes go, so a lockfile's name still ends its path. A rename lists both names.
  const from = new Date(Date.parse(oldest) - 24 * HOUR).toISOString();
  const changed = git('log', '--first-parent', '--diff-merges=first-parent', '--no-renames', '--name-only', '--format=%x1e%H%x1f%cI', `--since=${from}`, `refs/remotes/origin/${base}`).split('\x1e').filter(Boolean).map((c) => {
    const [head = '', ...files] = c.split('\n');
    const [oid = '', at = ''] = head.split('\x1f');
    return { oid, at, files: files.filter(Boolean).map((f) => (f.startsWith('"') ? f.slice(1, -1) : f)) };
  });
  for (const e of fixesAfter(unfixed, changed)) {
    record(e, `${repo}#${e.pr}`);
    log(`${repo}#${e.pr}: changed again within ${FIX_DAYS} days of its merge by ${e.commit.slice(0, 7)}`);
  }
}
// The most files GitHub lists for a comparison; a list that long may be cut.
const COMPARE_CAP = 300;
// The files from commit to head of repo, as the repository provider compares them: null where head did not grow from commit (a rebase
// leaves the comparison running from the fork point, with the base's line numbers), and where it lists COMPARE_CAP files or more, which
// may lack a file.
function comparedSince(repo: string, commit: string, head: string): ComparedFile[] | null {
  if (repositoryOf(repo).compareStatus(repo, commit, head, true) !== 'ahead') return null;
  const files = repositoryOf(repo).comparedFiles(repo, commit, head);
  return files && files.length < COMPARE_CAP ? files : null;
}
// The closed event of pull request n of repo (tasks.mts closing): its times, the Actions runs of its commits on its branch, its texts and
// its label events.
function closeTask(repo: string, n: number, issue: number | null): Event {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  const oids = new Set(repositoryOf(repo).pullRequestCommits(repo, n));
  // Runs that cannot be read (a token without Actions access, Actions off) leave the task without CI rounds, logged.
  let runs: CiRun[] = [];
  if (BRANCH.test(pr.headRefName)) {
    try { runs = repositoryOf(repo).branchRuns(repo, pr.headRefName).filter((r) => oids.has(r.headSha)); } catch (e) {
      log(`${repo}#${n}: runs not read, its task has no CI rounds: ${message(e)}`, 'warn');
    }
  }
  // A merged one's review bot threads, each commit compared once (comparedSince). Unread (logged), the event has none.
  let bots: BotThread[] | undefined;
  if (pr.mergedAt) {
    try {
      const compared = new Map<string, ComparedFile[] | null>();
      const files = (commit: string) => (compared.has(commit) ? compared.get(commit)! : compared.set(commit, comparedSince(repo, commit, pr.headRefOid)).get(commit)!);
      bots = botThreads(repositoryOf(repo).reviewComments(repo, n, true), pr.headRefOid, files);
    } catch (e) { log(`${repo}#${n}: review bot threads not read: ${message(e)}`, 'warn'); }
  }
  return closing({ repo, issue, pr: n, state: pr.mergedAt ? 'merged' : 'closed', mergeCommit: pr.mergedAt ? pr.mergeCommit : null, opened: pr.createdAt, at: pr.mergedAt ?? pr.closedAt ?? '', runs, texts: texts(repo, n), labels: labelEvents(repo, n), needsHuman: labelsOf(repo).needsHuman, ...(bots ? { bots } : {}) });
}
// Merged or closed: each job of a pull request of repo that prs (its open ones) no longer lists is stopped if it runs or waits and
// goes through the provider's cleanup (worktree, job folder, containers), and its review request is forgotten. A build worker and a
// job that waits after its usage limit get their pull request by their branch first (prOf).
// The provider refuses a worktree with work only this machine holds: the job stays, logged, for the next poll and the daily cleanup,
// which salvages that work daysKept days after the close. A job it drops leaves jobs.json at once, so a worker without a sandbox among
// them is recorded (common.mts UNSANDBOXED) before this poll reads any owner gate approval.
export function retireClosed(repo: string, prs: Pick<Pr, 'number' | 'headRefName' | 'isCrossRepository'>[], poll: Poll) {
  const ofRepo = (j: Job) => sameRepo(j.repo, repo);
  const drop = (job: Job) => { poll.jobs.splice(poll.jobs.indexOf(job), 1); writeJobs(poll.jobs); };
  const open = new Set(prs.map((pr) => pr.number));
  // A fork's pull request on the same branch name is not the worker's.
  const heads = new Set(prs.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName));
  for (const at of poll.reviewsAsked.keys()) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.reviewsAsked.delete(at);
  for (const at of poll.enqueued?.keys() ?? []) if (at.startsWith(`${repo}#`) && !open.has(Number(at.slice(repo.length + 1)))) poll.enqueued?.delete(at);
  // A worker that ended was linked at its end; one that runs or waits only here, while no open pull request has its branch.
  const linked = new Set<Job>();
  for (const job of poll.jobs.filter((j) => ofRepo(j) && !j.handled && j.limited && j.pr === undefined && !heads.has(j.branch))) {
    try { if (prOf(job)) linked.add(job); } catch (e) { note(poll, `${repo} ${job.branch} worker ${job.job}`, `pull request not read: ${message(e)}`, 'warn'); }
  }
  for (const job of poll.jobs.filter((j): j is Job & { pr: number } => j.pr !== undefined && ofRepo(j) && !open.has(j.pr))) {
    // A person took it: no stop, closed event or cleanup until its handback.
    if (prTaken(poll, repo, job.pr, job.branch)) continue;
    try {
      const { state } = repositoryOf(repo).pullRequest(repo, job.pr);
      if (state === 'OPEN') continue;
      // The task's events first, so its jobs leave jobs.json only once they are written; a failed read or write keeps them for the next poll.
      const same = poll.jobs.filter((j) => ofRepo(j) && j.pr === job.pr);
      if (!same.some((j) => j.closed)) {
        // An outside tracker's issue is no issue of the repository: its task is the pull request's alone.
        task(closeTask(repo, job.pr, same.find((j) => j.issue !== undefined && j.tracker === undefined)?.issue ?? flowRunsOf(poll, repo, { number: job.pr, headRefName: job.branch }).findLast((r) => r.issue !== null && r.tracker === null)?.issue ?? null));
        for (const j of same) j.closed = true;
      }
      // A worker linked above still holds its branch's slot; a stopped worker frees its slots for the starts later in this poll. A handled
      // job holds none: a running follow-up on the same pull request holds that key.
      const taken = job.handled ? [] : [key(repo, job.pr), ...(linked.has(job) ? [branchKey(repo, job.branch)] : [])].filter((k) => poll.running.has(k));
      if (taken.length) { provider(job.sessionProvider, 'stop', job.job); delete job.paused; endWaits(job, Date.now()); for (const k of taken) poll.running.delete(k); }
      // One merged closes an outside tracker's issue, which no closing reference of the repository reaches.
      if (state === 'MERGED' && job.tracker !== undefined) closeOutside(job, repositoryOf(repo).webUrl(repo, { kind: 'pullRequest', number: job.pr }));
      ended(job, job.handled ? null : 'stopped', { status: 'stopped', result: null, reason: `its pull request ${state.toLowerCase()} while it ran` }, true);
      const out = provider(job.sessionProvider, 'cleanup', job.job) as Cleaned;
      if (out.removed) drop(job);
      note(poll, `${repo}#${job.pr} worker ${job.job}`, `${state.toLowerCase()}, ${cleaned(out)}`);
    } catch (e) {
      if (job.handled && job.count === undefined && missingJob(e)) {
        drop(job);
        note(poll, `${repo}#${job.pr} worker ${job.job}`, 'state gone, removed from jobs.json');
      } else {
        note(poll, `${repo}#${job.pr} worker ${job.job}`, `cleanup failed: ${message(e)}`, 'warn');
      }
    }
  }
  // A flow run's pull request that merged or closed: one that no job holds gets its closed event, as a job's does above, tasks.jsonl,
  // read only while one is due that this process has not seen recorded (closedSeen), saying which got it, unless it closed before
  // watch.logDays: retention (cleanup.mts retain) dropped its task's events, and would drop a new one again. A merged one closes the
  // run's outside tracker's issue (closeOutside), once per run (OUTSIDE_CLOSED, so a restart closes no reopened issue again), also
  // where a follow-up job holds it; one closed unmerged is read again, as it may be reopened and merged.
  const held = new Set(poll.jobs.filter(ofRepo).flatMap((j) => (j.pr === undefined ? [] : [j.pr])));
  const seen = (n: number) => `${repo}#${n}`.toLowerCase();
  const event = (r: RunState) => !held.has(r.pr!) && !closedSeen.has(seen(r.pr!));
  // An unreadable list closes no outside issue, as one it lost could be closed again.
  let settled: Set<string> | null = null;
  try {
    const list = readJson<unknown>(OUTSIDE_CLOSED, []);
    if (!Array.isArray(list) || !list.every((x) => typeof x === 'string')) throw new Error('not a list of run IDs');
    settled = new Set(list);
  } catch (e) { note(poll, `${repo} flow run outside issues`, `none closed: ${OUTSIDE_CLOSED} not read: ${message(e)}`, 'warn'); }
  // A stacked part's issue too: GitHub's closing keyword may not reach a pull request that was opened on another part's branch.
  const outside = (r: RunState) => settled !== null && (r.tracker !== null || stackParent(r) !== null) && r.issue !== null && !settled.has(r.runId);
  const due = runsOf(poll).filter((r) => isFlowRun(r.runId) && sameRepo(r.repo, repo) && r.pr !== null && !open.has(r.pr) && (event(r) || outside(r)));
  if (!due.length) return;
  if (due.some(event)) {
    try {
      for (const e of readTasks(TASKS)) if (e.event === 'closed' && sameRepo(e.repo, repo) && e.pr !== null) closedSeen.add(seen(e.pr));
    } catch (e) { return note(poll, `${repo} flow run pull requests`, `closed events not read: ${message(e)}`, 'warn'); }
  }
  for (const r of due) {
    const n = r.pr!;
    if (!event(r) && !outside(r)) continue;
    try {
      const { state, closedAt, mergedAt } = repositoryOf(repo).pullRequest(repo, n);
      if (state === 'OPEN') continue;
      if (outside(r) && state === 'MERGED') {
        closeOutside({ tracker: r.tracker ?? repo, issue: r.issue! }, repositoryOf(repo).webUrl(repo, { kind: 'pullRequest', number: n }));
        settled!.add(r.runId);
        // Only the runs still kept stay listed.
        const kept = new Set(runsOf(poll).map((x) => x.runId));
        writeJson(OUTSIDE_CLOSED, [...settled!].filter((id) => kept.has(id)));
      }
      if (!event(r)) continue;
      const at = Date.parse(mergedAt ?? closedAt ?? '');
      if (at < Date.now() - poll.cfg.watch.logDays * 24 * HOUR) { closedSeen.add(seen(n)); continue; }
      task(closeTask(repo, n, r.tracker === null ? r.issue : null));
      closedSeen.add(seen(n));
      note(poll, `${repo}#${n} flow run ${r.runId}`, 'closed event recorded');
    } catch (e) { note(poll, `${repo}#${n} flow run ${r.runId}`, `closed event or outside close not recorded: ${message(e)}`, 'warn'); }
  }
}
// The pull requests, `owner/repo#n` in lower case, whose closed event this process read in tasks.jsonl or recorded.
const closedSeen = new Set<string>();
// The flow runs whose outside tracker's issue the watcher settled after their pull request merged or closed.
const OUTSIDE_CLOSED = join(DIR, 'outside-closed.json');
// The fallback for the brief's `Closes` line, so the merge closes issue: open pull request n of repo, by the watcher's login (self) or
// its configured GitHub App's bot (appBot), gets `Closes <repo>#<issue>` appended to its body when GitHub links no closing reference to
// that issue. Another author's text stays as it is. The log line, or null when nothing changed.
export function closeLine(repo: string, n: number, issue: number, self: string, appBot?: string | null): string | null {
  const pr = repositoryOf(repo).pullRequest(repo, n);
  if (pr.state !== 'OPEN' || !isOwnAuthor(pr.author?.login, self, appBot) || repositoryOf(repo).closingIssues(repo, n).some((i) => i.number === issue && sameRepo(i.repo, repo))) return null;
  repositoryOf(repo).editPullRequestBody(repo, n, `${pr.body.trimEnd()}\n\nCloses ${repo}#${issue}\n`);
  return `no closing reference to #${issue}, Closes ${repo}#${issue} added to the body`;
}
// The worktrees of repo's clone on this machine, each folder in the case on disk, as lsof and /proc report it, with its branch or null
// when detached; none without a clone. A folder gone (prunable) is left out. MATCHABLE: a folder the process check can match, as in
// cleanAgentWorktrees.
type Worktree = { dir: string; branch: string | null };
const MATCHABLE = /^[\x20-\x5b\x5d-\x7e]+$/;
function worktreesOf(repo: string, path: string | undefined): Worktree[] {
  const clone = cloneOf(repo, path, false);
  if (clone === undefined) return [];
  return hookFreeGit(clone)('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0')).flatMap((lines) => {
    const listed = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    if (!listed || lines.some((l) => l.startsWith('prunable'))) return [];
    const branch = lines.find((l) => l.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null;
    try { return [{ dir: realpathSync.native(listed), branch }]; } catch { return []; }
  });
}
