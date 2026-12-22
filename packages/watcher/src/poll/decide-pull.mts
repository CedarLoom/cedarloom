// The decision on one open pull request: what watch.mts decide reads, and what a flow run or a take changes of it.
import { levelAt, levelFor } from '@cedarloom/config/config';
import { holdsHuman, ownerCleared } from '@cedarloom/config/verdict';
import type { Check } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { askOf, COMMIT, commitDate, headChecks, homeOf, log, message, note, noTriesOf, own, repositoryOf, restartsOf, sameLabel, trackerOf } from '../common.mts';
import { labelTimes, ownerAnswer, texts } from '../ends.mts';
import { NextPoll } from '../merge/land.mts';
import { failedJobs, mayQueue, type QueueState } from '../merge/merge-queue.mts';
import { reviewGate, verdictsOf } from '../merge/review-gate.mts';
import { closeLine } from '../records/closed.mts';
import { type Decision, hasLabel, type Pr, type Text, type Trust } from '../records/pull-request.mts';
import { prKeys, prTaken } from '../records/takes.mts';
import { takeMoved } from '../run-journal.mts';
import { issueHome, mergeHead } from '../runs/facts.mts';
import { holdsRed } from '../select/red.mts';
import { asPending, type Lost, lostRunner, refusal } from '../starts/lost-runner.mts';
import { changesAsked, decide, fixesBots, held, sessionEnd, withoutBots } from '../watch.mts';
import { isJobOf, type On, type PullHold, type PullPoll } from './pull-poll.mts';
import type { RepoPoll } from './repo.mts';

// The pull request's unresolved review threads, each by its opening comment; one without a readable author counts as a person's.
export const reviewThreads = (repo: string, n: number) => repositoryOf(repo).unresolvedThreads(repo, n);
// Whether a commit of the pull request may have no verified signature. GitHub lists a pull request's first 250 commits only, so a
// full listing counts too: its worker checks every commit locally and re-signs.
function unverified(repo: string, n: number) {
  const verified = repositoryOf(repo).commitVerifications(repo, n);
  return verified.length >= 250 || verified.includes('false');
}
// What a pull request handed back at merge gets in place of a follow-up or review d.
export function handedBack(d: On<'follow-up' | 'review'>, needsHuman: string): On<'needs-human'> {
  const why = `handed back at merge, it needs ${d.action === 'review' ? `a review follow-up: ${d.reason}` : `a follow-up for ${d.reasons.join('; ')}`}`;
  return { action: 'needs-human', reason: why, comment: `CedarLoom leaves this pull request to you: it was ${why}, and \`--stage merge\` starts none. Push a fix or remove \`${needsHuman}\`, and its follow-ups go on by the usual rules.` };
}
// The checks of pr's head, all of them as commitChecks reads them once, and what keeps the red ones from a runner (lostRunner): null too where the host refuses to
// say it, so the rules for a red check hold; another failed read holds the pull request until the next poll. The list holds the first 100 checks only, commitChecks all of them. pr.checks stays as read for pulls.json, so
// a transient run-head lookup failure never persists a synthetic pending check there.
function checksOf({ repo, cfg, poll }: RepoPoll, pr: Pr): { checks: Check[]; lost: Lost | null; all: () => Check[] } {
  let read: Check[] | undefined;
  const all = () => (read ??= repositoryOf(repo).commitChecks(repo, pr.headRefOid));
  const checks = headChecks(repo, pr.headRefOid, pr.checks.length < 100 ? pr.checks : all());
  try {
    return { checks, all, lost: lostRunner(repo, { ...pr, checks: withoutBots(checks, () => cfg.reviewBots.logins, all).checks }, poll) };
  } catch (e) {
    if (budget.paused() || !refusal(e)) throw e;
    note(poll, `${repo}#${pr.number} jobs`, `not read why they ended: ${message(e)}`, 'warn');
    return { checks, all, lost: null };
  }
}
// waiting: the lost jobs that run again without the owner.
type Decided = { d: Decision; runHeld: boolean; all: Text[]; waiting: Lost | null };
// What the watcher does with the pull request (watch.mts decide), and its texts.
// queueOf: its standing to its base's merge queue, read once.
export function decidePull(p: PullPoll, h: PullHold, queueOf: () => QueueState): Decided {
  const { r, pr, at, flowRuns, noReviews, labelledCritical, riskOf, approved, ours, reviewAfter } = p;
  const { repo, poll, cfg, names, base, defaultHead, clone, writes, owners, repoBot, appUnread, paused, red, adoptedRed, redFixes, redHeads, rulesOf, signs } = r;
  const { running, waits, release, newest, stage, capRaised, redo, openThreads, skipped } = h;
  const flowIssue = flowRuns.findLast((r) => r.issue !== null);
  let d: Decision;
  // A skip for the run that holds the pull request, which lasts only as long as the run: never kept for a later poll.
  let runHeld = false;
  let unstarted: Lost | null = null;
  // Read only where a needs-human verdict holds (reviewGate, below): the owner's answer to it by removing the label.
  let answered: ReturnType<typeof ownerAnswer> | undefined;
  const ownerAnswered = () => answered ??= ownerAnswer(repo, pr.number, names.needsHuman, cfg.trustedAuthors, poll.self ?? '');
  const gate = () => reviewGate(repo, clone, pr, cfg, poll, riskOf(), reviewAfter(), ownerAnswered);
  // What decide and changesAsked read of it, read once.
  let read: Parameters<typeof decide>[1] | undefined;
  let readAt = 0;
  const contextOf = () => read ??= ((): Parameters<typeof decide>[1] => {
    readAt = Date.now();
    const all = texts(repo, pr.number);
    const trust: Trust = { writes, trustedAuthors: cfg.trustedAuthors, reviewBots: cfg.reviewBots.logins };
    const headDate = commitDate(repo, pr.headRefOid);
    const started = redo && newest?.head !== undefined ? commitDate(repo, newest.head) : undefined;
    // The label events, oldest first: when cl:session was last removed, and when needs-human was last added and removed.
    const last = labelTimes(repo, pr.number);
    const needsOwner = { labelled: last('labeled', names.needsHuman), unlabelled: last('unlabeled', names.needsHuman) };
    const unsigned = () => signs(pr.baseRefName) && unverified(repo, pr.number);
    // The build job of the pull request, whose issue names its risk class.
    const built = poll.jobs.find((j) => isJobOf(repo, pr, j) && j.issue !== undefined && !j.followUp);
    // The review gate holds the watcher's own pull requests (reviewGate), read once its checks are green; one handed back at review
    // gets a full review whatever its verdicts say.
    const review = stage === 'review' ? () => ({ standing: { valid: false, failed: false, recheck: null }, fixRounds: cfg.flow.gates[riskOf()].fixRounds }) : ours && !noReviews ? gate : undefined;
    return { threads: openThreads, fixBots: () => fixesBots(cfg.reviewBots.fix, flowRuns.critical || labelledCritical, () => (built?.issue !== undefined ? trackerOf(homeOf(built)).issue(homeOf(built), built.issue)?.body ?? null : flowIssue?.issue != null ? trackerOf(issueHome(flowIssue)).issue(issueHome(flowIssue), flowIssue.issue)?.body ?? null : null), () => repositoryOf(repo).pullRequest(repo, pr.number).body), unsigned, texts: all, trust, headDate, sessionEnd: sessionEnd(all, poll.self ?? '', last('labeled', names.session), last('unlabeled', names.session), last('unlabeled', names.session, last('labeled', names.session))), running, waiting: waits, needsOwner, labels: names, resume: cfg.resumeOnReply, merge: cfg.merge, paused, defaultBranch: base, defaultHead, redFixes, adoptedRed, self: poll.self ?? '', appBot: repoBot, codeOwners: owners, capRaised, redo: started, needsHuman: levelAt(levelFor(cfg.answers, 'questions'), riskOf()), release, followUps: cfg.flow.followUps, redHeads: () => redHeads(pr.headRefName, pr.headRefOid), contains: (p) => red !== null && holdsRed(repo, red, p, poll) === true, restarts: restartsOf(repo, pr.number), noTries: noTriesOf(repo, pr.number), approved, requiredChecks: () => rulesOf(pr.baseRefName).requiredChecks, ...(review ? { review } : {}), ...(newest?.takenAt !== undefined && newest.released !== undefined ? { taken: { from: newest.takenAt, to: newest.released } } : {}) };
  })();
  if (skipped) {
    d = { action: 'skip', reason: skipped };
    // Populate run-heads.json for skipped non-fork pull requests that cedarloom todo may read (release-please, needs-human, outsiders),
    // without changing pr.checks.
    if (!pr.isCrossRepository && !hasLabel(pr, names.session) && (!pr.isDraft || hasLabel(pr, names.needsHuman))) own(repo, pr.checks);
  } else {
    if (!COMMIT.test(pr.headRefOid)) throw new Error('no head commit');
    // A job that never got a runner says nothing of the code: its check counts as pending, and what follows is decided by why it got none.
    const { checks, lost, all } = checksOf(r, pr);
    unstarted = lost;
    const judged: Pr = { ...pr, checks: asPending(checks, lost) };
    // Once per job that names an issue, before any merge: a failed check throws and holds the pull request until the next poll. So
    // does a bot's pull request while the App bot login is not read this poll: it may be the App's, which would merge without its
    // closing reference or lose the check for good. An outside tracker's issue has no closing reference here: its merge closes it (closeOutside).
    const job = poll.jobs.find((j) => isJobOf(repo, pr, j) && j.issue !== undefined && j.tracker === undefined && !j.closesIssue);
    if (job?.issue !== undefined) {
      if (appUnread(pr)) throw new NextPoll('closing reference not checked: the GitHub App bot login was not read this poll');
      const added = closeLine(repo, pr.number, job.issue, poll.self ?? '', repoBot);
      job.closesIssue = true;
      if (added) log(`${at}: ${added}`);
    }
    const context = { ...contextOf(), lost, authored: all };
    d = decide(judged, context);
    if (d.action === 'merge' || d.action === 'follow-up') {
      const { queued, away } = queueOf();
      // Its own failure in the queue is a red check of its head. A release pull request that only merges goes to the owner (mergePull).
      const runs = !queued && d.action === 'merge' && !release?.passes ? away()?.runs ?? [] : [];
      // A push takes a queued pull request out of the queue, or the host refuses it.
      if (queued) d = { action: 'wait', reason: `in the merge queue of ${pr.baseRefName}, which takes no push` };
      else if (runs.length) {
        d = decide(judged, { ...context, queueFailed: failedJobs(runs) });
        if (d.action === 'follow-up') d.runs = runs;
      }
    }
    // Handed back at merge, it gets no follow-up: only the merge checks decide, and one it needs goes to the owner, which ends the stage.
    // A conflict alone waits for the merge in code, which needs no worker (actOn).
    if (stage === 'merge' && (d.action === 'review' || (d.action === 'follow-up' && !('conflict' in d)))) d = handedBack(d, names.needsHuman);
    // A pull request an open flow run holds merges, and takes a review or review fix follow-up, only at the head the run's gates judged
    // to stand by its verdicts (runs/facts.mts mergeHead): another head is the run's to judge or review again. Its review gate holds
    // the merge as for any pull request, and a head it still fails gets the poll's review follow-ups, which end with you.
    const holder = flowRuns.find((r) => r.status === 'open');
    runHeld = holder !== undefined && mergeHead(holder) !== pr.headRefOid && (d.action === 'merge' || d.action === 'review' || (d.action === 'follow-up' && 'review' in d && d.review));
    if (runHeld) d = { action: 'skip', reason: `its flow run ${holder!.runId} judges ${pr.headRefOid}` };
    // At needsHuman never a run that ended escalated, or on a failing verdict, leaves its pull request open without needs-human
    // (runs/ended.mts leavePullRequest), as the safety stop does: no merge and no follow-up at the head it last pushed; one you push goes on
    // by the usual rules. Below never its needs-human label holds it.
    const left = flowRuns.at(-1);
    if (d.action !== 'skip' && left?.status === 'ended' && left.prHead === pr.headRefOid && (left.outcome === 'escalated' || (left.outcome === 'failed' && (left.verdicts.at(-1)?.verdict === 'fail' || holdsHuman(ownerCleared(left.verdicts.filter((v) => v.headSha === left.prHead), ownerAnswered().labelled, ownerAnswered().unlabelled))))) && askOf(repo, 'questions') === 'never') d = { action: 'skip', reason: `its flow run ${left.runId} ended ${left.outcome} at this head, left open by needsHuman never` };
    // A take that landed while decide read GitHub holds the pull request from here: no push, comment, label or start.
    if (d.action !== 'skip' && takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) d = { action: 'skip', reason: 'taken' };
  }
  // A finding at the head of a queued pull request takes it out of the queue, before its follow-up starts and also while a worker, a
  // session, a pause or the owner's label holds it, as the queue would merge it: an unanswered text that asks for changes, or a failed
  // verdict that stands at the head. Not one a person took, nor one the watcher leaves alone whoever works on it (a draft, an outsider's).
  // One queued again by hand after the watcher took it out at this head stays, until a newer finding. A read of these that fails keeps
  // the decision made without them.
  const mine = !prTaken(poll, repo, pr.number, pr.headRefName) && held({ ...pr, labels: pr.labels.filter((l) => !sameLabel(l.name, names.session)) }, false, false, false, r.mergers, names, release) === null;
  if (mine && COMMIT.test(pr.headRefOid) && mayQueue(r, pr)) try {
    const { queued } = queueOf();
    const left = poll.left?.get(at);
    const since = left?.head === pr.headRefOid ? left : { texts: -Infinity, verdicts: -Infinity };
    const asks = queued && changesAsked(contextOf(), since.texts);
    const failed = () => {
      if (!queued || !ours || noReviews || !verdictsOf(poll, repo, pr).some((v) => v.verdict === 'fail' && Date.parse(v.recordedAt) > since.verdicts)) return false;
      const standing = gate()?.standing;
      return standing !== undefined && !standing.valid && standing.failed;
    };
    if ((asks || failed()) && !takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) d = { action: 'dequeue', by: asks ? 'text' : 'verdict', read: readAt, reason: asks ? 'a trusted text asks for changes' : `a review has Blocking or Important findings at ${pr.headRefOid}` };
  } catch (e) {
    if (budget.paused()) throw e;
    note(poll, `${at} queue`, `not checked for a finding in the merge queue: ${message(e)}`, 'warn');
  }
  return { d, runHeld: runHeld && d.action === 'skip', all: read?.texts ?? [], waiting: d.action === 'rerun' || ('runner' in d && d.runner === 'due') ? unstarted : null };
}
