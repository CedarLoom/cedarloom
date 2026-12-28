// The decision on one open pull request: what watch.mts decide reads, and what a flow run or a take changes of it.
import { answerAt } from '@cedarloom/config/config';
import { failsAt, holdsHuman, ownerCleared } from '@cedarloom/config/verdict';
import type { Check } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { authorLogin } from '@cedarloom/shared/precheck';
import { COMMIT, commitDate, headChecks, key, message, note, noTriesOf, own, repositoryOf, sameLabel } from '../common.mts';
import { labelTimes, ownerAnswer, texts } from '../ends.mts';
import { approvable, asApproved } from '../merge/approve.mts';
import { conflicted } from '../merge/comments.mts';
import { failedJobs, mayQueue, type QueueState } from '../merge/merge-queue.mts';
import { newObjection, settled } from '../merge/objection.mts';
import { reviewGate, verdictsOf } from '../merge/review-gate.mts';
import { type RulePart, ruleCheck } from '../merge/rule-check.mts';
import { restartsOf } from '../records/restarts.mts';
import { type Decision, hasLabel, type Pr, type Text, type Trust } from '../records/pull-request.mts';
import { prKeys, prTaken } from '../records/takes.mts';
import { runsBehind } from '../records/flow-runs.mts';
import { takeMoved, unsandboxed } from '../run-journal.mts';
import { lastEnd, restacks } from '../runs/checks-gate.mts';
import { endedInLoop, mergeHead } from '../runs/facts.mts';
import { unapproved } from '../runs/trust.mts';
import { holdsRed } from '../select/red.mts';
import { asPending, type Lost, lostRunner, refusal } from '../starts/lost-runner.mts';
import { changesAsked, decide, held, objections, sessionEnd, withoutBots } from '../watch.mts';
import { isJobOf, type On, type PullHold, type PullPoll } from './pull-poll.mts';
import { faultFor } from './queue-faults.mts';
import { readPull } from './read-ahead.mts';
import type { RepoPoll } from './repo.mts';

// The pull request's unresolved review threads, each by its opening comment; one without a readable author counts as a person's.
export const reviewThreads = (repo: string, n: number) => repositoryOf(repo).unresolvedThreads(repo, n);
// What a pull request handed back at merge gets in place of a follow-up or review d.
export function handedBack(d: On<'follow-up' | 'review'>, needsHuman: string): On<'needs-human'> {
  const why = `handed back at merge, it needs ${d.action === 'review' ? `a review follow-up: ${d.reason}` : `a follow-up for ${d.reasons.join('; ')}`}`;
  return { action: 'needs-human', always: true, reason: why, comment: `CedarLoom leaves this pull request to you: it was ${why}, and \`--stage merge\` starts none. Push a fix or remove \`${needsHuman}\`, and its follow-ups go on by the usual rules.` };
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
// waiting: the lost jobs that run again without the owner. objected: the objections that make it a draft first or, on the watcher's own
// draft, that its record lacks; none where nothing changes.
type Decided = { d: Decision; runHeld: boolean; all: Text[]; waiting: Lost | null; objected: Text[] };
// What the watcher does with the pull request (watch.mts decide), and its texts.
// queueOf: its standing to its base's merge queue, read once.
export function decidePull(p: PullPoll, h: PullHold, queueOf: () => QueueState): Decided {
  const { r, pr, at, flowRuns, riskOf, ours, reviewAfter, drafted } = p;
  const { repo, poll, cfg, names, base, defaultHead, clone, writes, owners, repoBot, watchOnly, red, adoptedRed, redFixes, rulesOf } = r;
  const { running, waits, release, newest, stage, capRaised, redo, retry, unpushed, cut, openThreads, skipped } = h;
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
  const seen = poll.green.get(at);
  // What its base's rules hold that no check could judge is said where it merges; the host judges the merge too.
  const unchecked = new Set<string>();
  const approves = skipped ? null : approvable(p), shown = approves ? asApproved(p) : p;
  const rules = (part: RulePart, clean: boolean, recent?: boolean) => { const found = ruleCheck(shown, part, clean, recent); for (const u of found.unchecked) unchecked.add(u); return found; };
  const contextOf = () => read ??= ((): Parameters<typeof decide>[1] => {
    readAt = Date.now();
    readPull(repo, pr, poll);
    const all = texts(repo, pr.number);
    const trust: Trust = { writes, trustedAuthors: cfg.trustedAuthors, reviewBots: cfg.reviewBots.logins };
    const headDate = commitDate(repo, pr.headRefOid);
    const started = redo && newest?.head !== undefined ? commitDate(repo, newest.head) : undefined;
    // The label events, oldest first: when cl:session was last removed, and when needs-human was last added and removed.
    const last = labelTimes(repo, pr.number);
    const needsOwner = { labelled: last('labeled', names.needsHuman), unlabelled: last('unlabeled', names.needsHuman) };
    // The review gate holds the watcher's own pull requests (reviewGate), read once its checks are green; one handed back at review
    // gets a full review whatever its verdicts say.
    const review = stage === 'review' ? () => ({ standing: { valid: false, failed: false, recheck: null }, fixRounds: cfg.flow.gates[riskOf()].fixRounds }) : ours ? gate : undefined;
    return { threads: openThreads, approves, rules, headSeen: seen?.head === pr.headRefOid ? seen.since : undefined, lastEnd: () => lastEnd(repo, pr.headRefOid, headChecks(repo, pr.headRefOid, repositoryOf(repo).commitChecks(repo, pr.headRefOid)), cfg.reviewBots.logins.map(authorLogin), pr.isCrossRepository), texts: all, trust, headDate, sessionEnd: sessionEnd(all, poll.self ?? '', last('labeled', names.session), last('unlabeled', names.session), last('unlabeled', names.session, last('labeled', names.session))), running, waiting: waits, needsOwner, labels: names, resume: cfg.resumeOnReply, merge: cfg.merge, watchOnly, defaultBranch: base, defaultHead, redFixes, adoptedRed, self: poll.self ?? '', appBot: repoBot, codeOwners: owners, capRaised, redo: started, ...(retry?.after !== undefined && !retry.used ? { retry: { after: retry.after } } : {}), unpushed, answers: cfg.answers, risk: riskOf(), release, followUps: cfg.flow.followUps, contains: (p) => red !== null && holdsRed(repo, red, p, poll) === true, restarts: restartsOf(repo, pr.number), noTries: noTriesOf(repo, pr.number), requiredChecks: () => rulesOf(pr.baseRefName).requiredChecks, ...(review ? { review } : {}), ...(newest?.takenAt !== undefined && newest.released !== undefined ? { taken: { from: newest.takenAt, to: newest.released } } : {}) };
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
    const judged: Pr = { ...shown.pr, isDraft: pr.isDraft && !drafted, checks: asPending(checks, lost) };
    const context = { ...contextOf(), lost, authored: all };
    d = decide(judged, context);
    if (d.action === 'merge' || d.action === 'follow-up') {
      const { queued, away } = queueOf();
      const left = !queued && d.action === 'merge' ? away() : null, fault = left && faultFor(r, pr, left);
      // Its own failure in the queue is a red check of its head. A release pull request that only merges goes to the owner (mergePull).
      const runs = release?.passes ? [] : left?.runs ?? [];
      // A push takes a queued pull request out of the queue, or the host refuses it.
      if (queued) d = { action: 'wait', reason: `in the merge queue of ${pr.baseRefName}, which takes no push` };
      else if (fault) d = { action: 'wait', reason: `${fault.name} fails in the merge queue of ${pr.baseRefName} for other pull requests too, queued again once that is fixed` };
      else if (runs.length) {
        d = decide(judged, { ...context, queueFailed: failedJobs(runs) });
        if (d.action === 'follow-up') d.runs = runs;
      }
    }
    if (d.action === 'merge' && unchecked.size) note(poll, `${repo} ${pr.baseRefName} unchecked rules`, `not checked before a merge: ${[...unchecked].join('; ')}`, 'warn');
    // Handed back at merge, it gets no follow-up: only the merge checks decide, and one it needs goes to the owner, which ends the stage.
    // A conflict alone waits for the merge in code, which needs no worker (actOn).
    if (stage === 'merge' && (d.action === 'review' || (d.action === 'follow-up' && !('conflict' in d)))) d = handedBack(d, names.needsHuman);
    // A pull request an open flow run holds merges, and takes a review or review fix follow-up, only at the head the run's merged gate
    // judged to stand by its verdicts (runs/facts.mts mergeHead): another head is the run's to judge or review again. Its review gate holds
    // the merge as for any pull request, and a head it still fails gets the poll's review follow-ups, which end with you.
    const holder = flowRuns.find((r) => r.status === 'open');
    // While the run is in its review loop, whose own fixes push the next heads, it holds the pull request whatever the decision.
    const looping = holder?.steps.at(-1)?.round !== undefined && d.action !== 'skip';
    runHeld = looping || (holder !== undefined && mergeHead(holder) !== pr.headRefOid && (d.action === 'merge' || d.action === 'review' || (d.action === 'follow-up' && 'review' in d && d.review)));
    if (runHeld) d = { action: 'skip', reason: `its flow run ${holder!.runId} ${looping ? 'is in its review loop' : `judges ${pr.headRefOid}`}` };
    // A stacked part whose lower part merged or moved conflicts until its run's gate rebases it, which needs no worker.
    else if (holder && d.action === 'follow-up' && conflicted(d.reasons) && restacks(holder, pr.headRefOid, base)) {
      runHeld = true;
      d = { action: 'skip', reason: `its flow run ${holder.runId} rebases it first, as the part below it changed` };
    }
    // A review gate's approval counts from the forge alone where a worker could have written its run's journal, open or ended (unapproved).
    if (d.action === 'merge') {
      const why = unapproved(runsBehind(poll, repo, pr), (run) => unsandboxed(poll.jobs, run.startedAt ?? ''), repo, pr.number, pr.headRefOid);
      if (why) d = { action: 'wait', reason: why };
    }
    // Where the questions row does not ask at critical, a run that ended escalated, or failed with a reviewer's last verdict a fail (failsAt: on its head, or on any while none stands there), leaves its pull request open without needs-human
    // (runs/ended.mts leavePullRequest), as the safety stop does: no merge and no follow-up at the head it last pushed; one you push goes on
    // by the usual rules. Elsewhere its needs-human label holds it.
    // One that ended in its review loop (endedInLoop) is left open there at every level, until its owner takes the label off.
    // The owner's retry since its end lets one repair start there, never a merge.
    const left = flowRuns.at(-1), inLoop = left?.status === 'ended' && endedInLoop(left);
    const goesOn = ['follow-up', 'review'].includes(d.action) && retry?.used === false && Date.parse(retry.at) > Date.parse(left?.endedAt ?? '');
    if (d.action !== 'skip' && !goesOn && inLoop && left.prHead === pr.headRefOid && !(Date.parse(ownerAnswered().unlabelled ?? '') > Date.parse(left.endedAt ?? ''))) d = { action: 'skip', reason: `its flow run ${left.runId} ended ${left.outcome} in its review loop at this head, left to its owner` };
    if (d.action !== 'skip' && !goesOn && left?.status === 'ended' && left.prHead === pr.headRefOid && (left.outcome === 'escalated' || (left.outcome === 'failed' && (failsAt(left.verdicts, left.prHead) || holdsHuman(ownerCleared(left.verdicts.filter((v) => v.headSha === left.prHead), ownerAnswered().labelled, ownerAnswered().unlabelled))))) && answerAt(cfg.answers, 'questions', 'critical') !== 'ask') d = { action: 'skip', reason: `its flow run ${left.runId} ended ${left.outcome} at this head, left open without asking` };
  }
  // Whether it is the watcher's to act on, whoever works on it: not one a person took, a person's draft or an outsider's.
  const mine = COMMIT.test(pr.headRefOid) && !prTaken(poll, repo, pr.number, pr.headRefName) && held({ ...pr, isDraft: pr.isDraft && !drafted, labels: pr.labels.filter((l) => !sameLabel(l.name, names.session)) }, false, false, false, r.mergers, names, release) === null;
  // The watcher's own draft is ready again once its objections are settled, whatever comes next, a run that waits for its checks too: a
  // workflow may run only then. Also while a session works on its branch, which may wait for just that. Not in the work mode watch, which
  // changes nothing.
  if (mine && drafted && !watchOnly && !running && !waits) {
    const c = contextOf();
    if (!objections(c).length) {
      if (settled(drafted, pr.headRefOid, c.texts, c.needsOwner.unlabelled, cut)) {
        runHeld = false;
        d = { action: 'ready', reason: 'the text that asked for changes is settled' };
      } else if (d.action === 'wait' || d.action === 'merge') d = { action: 'wait', reason: 'a draft: the text that asked for changes was answered without a push, or its worker did not finish; push, or mark it ready yourself' };
    }
  }
  // A take that landed while decide read GitHub holds the pull request from here: no push, comment, label or start.
  if (d.action !== 'skip' && takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) d = { action: 'skip', reason: 'taken' };
  // A finding at the head of a queued pull request takes it out of the queue, before its follow-up starts and also while a worker, a
  // session, a pause or the owner's label holds it, as the queue would merge it: an unanswered text that asks for changes, or a failed
  // verdict that stands at the head. One queued again by hand after the watcher took it out at this head stays, until a newer finding.
  // A follow-up at work on its branch, whose push the host would refuse, takes it out each time; not a review, which pushes nothing, nor
  // one that waits for an answer. A read of these that fails keeps the decision made without them.
  if (mine && !drafted && mayQueue(r, pr)) try {
    const { queued } = queueOf();
    const left = poll.left?.get(at);
    const since = left?.head === pr.headRefOid ? left : { texts: -Infinity, verdicts: -Infinity };
    const asks = queued && changesAsked(contextOf(), since.texts);
    const failed = () => {
      if (!queued || !ours || !verdictsOf(poll, repo, pr).some((v) => v.verdict === 'fail' && Date.parse(v.recordedAt) > since.verdicts)) return false;
      const standing = gate()?.standing;
      return standing !== undefined && !standing.valid && standing.failed;
    };
    const works = queued && !waits && poll.running.has(key(repo, pr.number)) && poll.jobs.some((j) => isJobOf(repo, pr, j) && !j.handled && !j.review);
    const by = asks ? 'text' : failed() ? 'verdict' : works ? 'worker' : null;
    const why = { text: 'a trusted text asks for changes', verdict: `a review has Blocking or Important findings at ${pr.headRefOid}`, worker: 'a follow-up works on its branch' };
    if (by && !takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) d = { action: 'dequeue', by, read: readAt, reason: why[by] };
  } catch (e) {
    if (budget.paused()) throw e;
    note(poll, `${at} queue`, `not checked for a finding or a follow-up in the merge queue: ${message(e)}`, 'warn');
  }
  // An objection makes it a draft, whatever holds it, as a merge queue, an auto-merge or a person could merge it meanwhile; not in the work
  // mode watch, which changes nothing. A pull request left alone is read again only once it changed.
  let objected: Text[] = [];
  if (mine && (drafted || !watchOnly) && (read || poll.unobjected?.get(at) !== pr.updatedAt)) try {
    const standing = objections(contextOf());
    if (newObjection(repo, pr.number, standing, drafted ? [] : poll.undrafted?.get(at))) objected = standing;
    else (poll.unobjected ??= new Map()).set(at, pr.updatedAt);
  } catch (e) {
    if (budget.paused()) throw e;
    note(poll, `${at} objections`, `not read: ${message(e)}`, 'warn');
  }
  return { d, objected, runHeld: runHeld && d.action === 'skip', all: read?.texts ?? [], waiting: d.action === 'rerun' || ('runner' in d && d.runner === 'due') ? unstarted : null };
}
