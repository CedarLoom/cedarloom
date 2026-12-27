// The poll of one open pull request: who holds it, the decision (decide-pull.mts) and what it starts, merges or leaves to the owner.
import { answerAt } from '@cedarloom/config/config';
import { checkStates } from '@cedarloom/config/merge';
import { keep } from '@cedarloom/config/policy';
import type { FlowStep } from '@cedarloom/config/flow';
import type { Thread } from '@cedarloom/contracts/tracker';
import { budget } from '@cedarloom/providers/registry';
import { hookFreeGit } from '@cedarloom/shared/git';
import { onOf } from '@cedarloom/shared/metrics';
import { authorLogin } from '@cedarloom/shared/precheck';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { applied, capOf } from '../caps.mts';
import { CARE_TRIGGER, careHeldOf } from '../care.mts';
import { branchKey, comment, dropLabel, headChecks, isTaken, type Job, key, labelsOf, log, message, namesOf, note, notes, noTried, ownerLift, ownerStep, type Poll, repositoryOf, sameLabel, trackerOf, writeJobs } from '../common.mts';
import { defaulted, recordAsk } from '../ends.mts';
import { prRisk } from '../merge/grade.mts';
import { NextPoll } from '../merge/land.mts';
import { mergePull } from '../merge/merge-pull.mts';
import { leaveQueue, type QueueState, queueState } from '../merge/merge-queue.mts';
import { labelsAddedBy, type Release, releaseCause, releaseOf, releasePasses } from '../merge/release.mts';
import { keepDraft, makeDraft, makeReady, ownDraft, tellDraft } from '../merge/objection.mts';
import { postFindings } from '../merge/review-gate.mts';
import { approvable, takeBack } from '../merge/approve.mts';
import { requestReviews } from '../merge/reviewers.mts';
import { flowRunsOf, listedOf, runsOf } from '../records/flow-runs.mts';
import { type Decision, hasLabel, isOwnAuthor, type Pr } from '../records/pull-request.mts';
import { prKeys, prTaken } from '../records/takes.mts';
import { gateDecision, type GateHolder, takeMoved, unsandboxed } from '../run-journal.mts';
import { builtPull, isFlowRun, openFlowRuns, runsNoReviews } from '../runs/facts.mts';
import { pickable, pickAt } from '../runs/plan.mts';
import { markStopped, provider } from '../starts.mts';
import { movedReviews, reviewAfterOf } from '../starts/brief.mts';
import { asPending, type Lost, rerunLost } from '../starts/lost-runner.mts';
import { followUpPull, mergedInCode, reviewPull } from '../starts/pull-follow-up.mts';
import { greenWait, held, releaseComment, staleSession, withoutBots, WORKTREE_MINUTES } from '../watch.mts';
import { decidePull, handedBack, reviewThreads } from './decide-pull.mts';
import { isJobOf, liftApproved, ownerTakes, type PullAct, type PullHold, type PullPoll } from './pull-poll.mts';
import type { RepoPoll } from './repo.mts';

// The key of a release pull request's note: one that is red or old is the owner's step, with its cause; one gone green and young, or closed, is no more.
const releaseAt = (repo: string, n: number) => `${repo}#${n} release`;
// Ends the owner's steps noted on pull requests that closed: a release's, and one CARE_TRIGGER leaves to the owner.
export function endPullNotes({ repo, prs, poll }: RepoPoll) {
  // A noted one the open list (the newest 200) leaves out is cleared only once its state reads closed; a failed read keeps the note.
  for (const n of notes.values()) {
    if (n.hold !== 'owner' || !n.key.toLowerCase().startsWith(`${repo}#`.toLowerCase())) continue;
    const number = Number(n.key.slice(repo.length + 1).replace(/ release$/, ''));
    if (!Number.isSafeInteger(number) || prs.some((pr) => pr.number === number)) continue;
    try { if (repositoryOf(repo).pullRequest(repo, number).state !== 'OPEN') note(poll, n.key, 'closed'); } catch (e) { note(poll, `${n.key} state`, `not read, its note stays: ${message(e)}`, 'warn'); }
  }
}
// Notes a release pull request that is red or old as the owner's step. waiting: its lost jobs that the watcher starts again, which are
// no red ones.
function noteRelease({ repo, cfg, poll }: RepoPoll, pr: Pr, waiting: Lost | null) {
  try {
    // The list holds the first 100 checks only; a release is judged on all of them, and a failed read leaves its note as it is.
    const all = () => headChecks(repo, pr.headRefOid, repositoryOf(repo).commitChecks(repo, pr.headRefOid));
    const checks = asPending(withoutBots(pr.checks.length < 100 ? pr.checks : all(), () => cfg.reviewBots.logins, all).checks, waiting);
    const release = releaseCause({ ...pr, checks }, Date.now());
    if (release) note(poll, releaseAt(repo, pr.number), release, 'warn', 'owner');
    // Only a confirmed green result clears it: a pending or missing check, such as a rerun of a failed one, keeps the step.
    else if (notes.get(releaseAt(repo, pr.number).toLowerCase())?.hold === 'owner' && checkStates(checks).every((c) => c.state === 'green')) note(poll, releaseAt(repo, pr.number), 'green and recent');
  } catch (e) { note(poll, `${releaseAt(repo, pr.number)} checks`, `not read, its note stays: ${message(e)}`, 'warn'); }
}
// Whether a flow has a review step, a branch's included.
const hasReview = (steps: readonly FlowStep[]): boolean => steps.some((s) => s.role === 'review' || s.role === 'securityReview' || (s.kind === 'parallel' && s.branches.some((b) => hasReview(b.steps))));
function pullOf(r: RepoPoll, pr: Pr): PullPoll {
  const { repo, poll, cfg, base, clone, repoBot } = r;
  const at = `${repo}#${pr.number}`;
  // The flow runs of it, which take its build job's role there.
  const flowRuns = flowRunsOf(poll, repo, pr);
  // Where no flow of it reviews, it has no review gate but for a verdict that asks for the owner, and no review follow-up: CI and the
  // merge rules decide. A flow that cannot be read keeps the review, as
  // does a run journal that cannot be read, which may be of the run that built it.
  let none: boolean | undefined;
  const careReviews = () => {
    const unread = listedOf(poll).unreadable.find((u) => isFlowRun(u.runId));
    if (unread) {
      note(poll, `${at} flow`, `its review stays: flow run ${unread.runId}'s journal not read: ${unread.error}`, 'warn');
      return true;
    }
    try {
      const { template } = pickable(cfg.flow.triggers[CARE_TRIGGER]!.flow, cfg.flow, pickAt(clone(), base, repo));
      return template.noReviews !== true || hasReview(template.steps);
    } catch (e) {
      note(poll, `${at} flow`, `not read, its review stays: ${message(e)}`, 'warn');
      return true;
    }
  };
  const noReviews = () => (none ??= flowRuns.every(runsNoReviews) && (flowRuns.some(builtPull) || !careReviews()));
  // A critical risk label, whoever added it, makes it critical work for its merge grade and the review bots' fixes too.
  const labelledCritical = pr.labels.some((l) => sameLabel(l.name, `${labelsOf(repo).risk}:critical`));
  // Its risk class, read once it is needed (prRisk).
  let risk: Risk | undefined;
  const riskOf = () => (risk ??= prRisk(repo, pr, poll.jobs, flowRuns));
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
  // The class the review follow-up reviews it at once green, else null: the one place that decides it. A review asked for by a handback
  // at review stays whatever its flow says, as its findings then hold the merge.
  const reviewAfter = (): Risk | null => {
    const risk = ours ? reviewAfterOf(riskOf(), cfg) : null;
    return risk === null || poll.jobs.some((j) => isJobOf(repo, pr, j) && j.stage === 'review') || !noReviews() ? risk : null;
  };
  return { r, pr, at, flowRuns, noReviews, careHeld: careHeldOf(cfg), labelledCritical, riskOf, holder, approved, ours, reviewAfter, drafted: ownDraft(poll, repo, pr) };
}
// Whether somebody else pushed pr's head: follow-up j neither started from it nor has it in its worktree's history, nor had it there
// before a rewrite (the reflog). git exits 1 for no ancestor and 128 for a commit it does not know; any other failure says nothing.
function pushedByOther(poll: Poll, at: string, j: Job, pr: Pr): boolean {
  if (pr.headRefOid === j.head || !j.worktree) return false;
  const read = `${at} follow-up ${j.job} worktree`;
  const failed = (e: unknown) => { note(poll, read, `not read, the follow-up stays paused: ${message(e)}`, 'warn'); return false; };
  try { hookFreeGit(j.worktree)('merge-base', '--is-ancestor', pr.headRefOid, 'HEAD'); return false; } catch (e) {
    if (![1, 128].includes((e as { status?: number }).status ?? 0)) return failed(e);
  }
  try { return !hookFreeGit(j.worktree)('log', '--walk-reflogs', '--format=%H', 'HEAD').split('\n').includes(pr.headRefOid); } catch (e) { return failed(e); }
}
// Stops each review follow-up of a head the pull request no longer has, and each paused follow-up whose branch somebody else works on.
export function stopMoved({ r: { repo, poll, leadAt }, pr, at }: PullPoll) {
  const moved = `its head moved to ${pr.headRefOid}`;
  // A review follow-up whose head moved reviews a head that is gone: it stops, counts nothing, and the new head gets its own.
  const reviews = movedReviews(poll.jobs, repo, pr);
  // A paused one would resume onto a branch that went on without it: it stops too, its worktree kept, and frees its slot.
  const paused = poll.jobs.filter((j) => j.paused && isJobOf(repo, pr, j) && !j.handled && !j.stopped && !isTaken(j) && !reviews.includes(j));
  const ends = [...reviews.map((j) => ({ j, why: moved })), ...paused.flatMap((j) => (pushedByOther(poll, at, j, pr) ? [{ j, why: moved }] : leadAt(pr) ? [{ j, why: 'a session works on its branch' }] : []))];
  for (const { j, why } of ends) {
    const what = `${j.review ? 'review ' : ''}follow-up ${j.job}`;
    // A take that landed since the poll's read stops the worker itself.
    if (takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName))) break;
    try {
      const out = provider(j.sessionProvider, 'stop', j.job) as { stopped?: boolean };
      if (markStopped(j, out)) { j.moved = why; if (j.counted) noTried(repo, pr.number, j.job, j.counted); writeJobs(poll.jobs); note(poll, at, `${what} stopped: ${why}`); }
      else note(poll, `${at} ${what}`, `not stopped: its session provider did not stop it, tried again next poll`, 'warn');
    } catch (e) { note(poll, `${at} ${what}`, `not stopped: ${message(e)}`, 'warn'); }
  }
}
function pullHold(p: PullPoll): PullHold {
  const { r, pr, at, careHeld, drafted } = p;
  // The watcher's own draft holds nothing.
  const shown: Pr = { ...pr, isDraft: pr.isDraft && !drafted };
  const { repo, poll, cfg, names, writes, repoBot, mergers, providers, defaultHead, seenAt, leadAt, watchOnly } = r;
  // A job set aside past the wait limit holds the pull request as a worker would, one set aside while it waited for an answer as a
  // waiting one: only the follow-up a reply starts goes on, in its worktree (cappedRun), and that one needs a slot.
  const aside = poll.aside.get(key(repo, pr.number)) ?? poll.aside.get(branchKey(repo, pr.headRefName));
  // A person's take holds the pull request until its handback (`handback`) or its close (retireClosed), as a worker would: cl:session stays too.
  const taken = prTaken(poll, repo, pr.number, pr.headRefName);
  const running = taken || poll.running.has(key(repo, pr.number)) || poll.running.has(branchKey(repo, pr.headRefName)) || aside !== undefined;
  const waiting = poll.waiting.get(key(repo, pr.number));
  const waits = waiting !== undefined || (aside !== undefined && !aside.limited);
  // What it is to autonomy.actions.release: not a release pull request, one the owner merges, or one the row passes at critical and its lists let
  // through; only a provider the default branch has the config of passes. Read again at the merge with the labels and title it then has.
  const releaseKind = releaseOf(pr);
  // Not the code owners: one of a team may have triage only. The label history is the issue provider's, the pull request's only on GitHub, whose pull requests share the issues' numbers; a failed read holds the pull request.
  const trustedLogin = (login: string) => writes(login) || [poll.self ?? '', ...(repoBot ? [repoBot] : []), ...cfg.trustedAuthors].some((m) => authorLogin(m) === authorLogin(login));
  const releaseFor = (now: Pick<Pr, 'headRefName' | 'title' | 'labels'>): Release => releaseKind && { provider: releaseKind, passes: releasePasses({ provider: releaseKind, configured: providers, never: answerAt(cfg.answers, 'release', 'critical') !== 'ask', scope: cfg.scopes.release, pr: now, trusted: () => { try { return namesOf(repo).issues === 'github' ? labelsAddedBy(trackerOf(repo).labelled([{ repo, number: pr.number }])[0] ?? null, trustedLogin) : []; } catch { return []; } } }) };
  const release = releaseFor(pr);
  // A cl:session its session left behind: the comment first, so a failed removal posts it again only once the pull request is quiet again.
  const seen = seenAt(pr);
  if (staleSession(shown, { running, waiting: waits, mergers, hours: cfg.sessionHours, now: Date.now(), seen, labels: names, release })) {
    comment(repo, pr.number, releaseComment(cfg.sessionHours, seen !== undefined, names.session, names.needsHuman));
    dropLabel(repo, pr.number, 'pull request', names.session);
    pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.session));
    poll.sessionSeen.delete(key(repo, pr.number));
    log(`${at}: ${names.session} removed, no worker on it and quiet for ${seen === undefined ? `${cfg.sessionHours} hours` : `${WORKTREE_MINUTES} minutes, no process in its worktree`}`);
  }
  const quiet = poll.unanswered.get(at);
  // The newest worker on it stopped past its usage cap, and the owner's cap of its task now differs from the one it passed (decide).
  const newest = poll.jobs.findLast((j) => isJobOf(repo, pr, j));
  // The stage its newest job, ended, was handed back at (handback --stage): review asks decide for a review follow-up, merge for none.
  const stage = newest?.handled && newest.stage !== 'build' ? newest.stage : undefined;
  const owner = newest?.handled && newest.capped !== undefined ? capOf(poll.caps, newest, poll.jobs) : null;
  const capRaised = owner !== null && newest?.capped !== undefined && applied(owner, newest.caps ?? {}, onOf(cfg.caps))[newest.capped.metric] !== newest.capped.cap;
  // Where a capped stop does not ask at critical, the newest follow-up that carried trusted text ran out of time and took the default (decide): its start head's date.
  const redo = answerAt(cfg.answers, 'cappedStop', 'critical') !== 'ask' && newest?.head !== undefined && newest?.handled === true && newest.outOfTime === true && newest.requested === true && !hasLabel(pr, names.needsHuman);
  // The newest follow-up that got trusted text ended and pushed nothing: the head its worktree held at a clean end, else the pull
  // request's, is the one it started on.
  const asked = poll.jobs.findLast((j) => isJobOf(repo, pr, j) && j.requested === true && j.handled === true && !j.quick && !j.moved);
  const unpushed = asked?.head === undefined || asked.head !== (asked.left?.[0] ?? pr.headRefOid) ? undefined : asked.left ? 'done' : 'cut';
  const cut = asked?.cut ?? null;
  let threads: Thread[] | undefined;
  const openThreads = () => (threads ??= reviewThreads(repo, pr.number));
  const lifted = liftApproved(p, !taken && !watchOnly && cfg.merge);
  const lead = running ? null : leadAt(pr);
  const heldBy = (taken ? `taken: \`cedarloom handback ${at}\` hands it back` : null) ?? (lead ? `a session works on its branch in ${lead}; no follow-up or merge until no process has worked there for ${WORKTREE_MINUTES} minutes` : null) ?? held({ ...shown, labels: pr.labels }, running, waits, cfg.resumeOnReply, mergers, names, release);
  // An approval changes nothing GitHub showed on the pull request, so it is part of the state a cached skip holds for.
  const state = JSON.stringify([capRaised, redo, unpushed, cut, drafted !== null, lifted, pr.updatedAt, pr.mergeable, pr.mergeStateStatus, pr.reviewDecision, pr.checks, defaultHead?.oid, cfg.resumeOnReply, cfg.trustedAuthors, cfg.reviewBots, cfg.branchRules, cfg.flow.followUps, careHeld?.why, cfg.flow.triggers[CARE_TRIGGER]?.flow, running, waits, repoBot, release && [release.provider.name, release.passes], watchOnly, pr.headRefOid, cfg.answers.questions]);
  const skipped = heldBy ?? (quiet?.state === state ? quiet.reason : null);
  return { running, waiting, waits, releaseFor, release, newest, stage, capRaised, redo, unpushed, cut, openThreads, state, skipped };
}
// Acts on the decision: the line it logs, or null where the start order logs it (startAll).
function actOn(a: PullAct, decided: Decision, wait: ReturnType<typeof greenWait>): string | null {
  const { r, pr, stage, newest, fence } = a;
  const { repo, poll, cfg, names } = r;
  let d = decided;
  // Handed back at merge, a conflict that merges cleanly needs nobody; any other goes to the owner.
  if (stage === 'merge' && d.action === 'follow-up') {
    const merged = mergedInCode(a, d);
    if (typeof merged === 'string') return merged;
    d = handedBack(d, names.needsHuman);
  }
  if (d.action === 'rerun') return rerunLost(a, d);
  if (d.action === 'dequeue') return leaveQueue(a, d);
  if (d.action === 'ready') makeReady(a);
  if (d.action === 'follow-up') return followUpPull(a, d);
  if (d.action === 'review') {
    reviewPull(a, d);
    return null;
  }
  if (d.action === 'merge') {
    if (!wait.merges) return 'wait: green, merges once its head was first seen 3 minutes ago';
    if (r.merged) return 'wait: green, a merge of this repository ran this poll, judged against its base on the next poll';
    return mergePull(a, d);
  }
  if (d.action === 'needs-human') {
    if (d.comment) comment(repo, pr.number, d.comment);
    fence();
    ownerTakes(a, `${d.action}: ${d.reason}`);
    // Any other it leaves open where the questions row does not ask at critical.
    if (!d.always) recordAsk({ repo, n: pr.number, reason: d.reason, action: 'questions', risk: 'critical' }, cfg.answers);
    if (stage === 'merge' && newest) {
      delete newest.stage;
      writeJobs(poll.jobs);
    }
  } else if ('took' in d && d.comment) {
    // Left open without asking: why, once per head.
    const said = d.comment;
    defaulted({ repo, n: pr.number, ...d.took }, () => comment(repo, pr.number, said));
  } else if (d.action === 'lift') {
    ownerLift(repo, pr.number, 'pull request');
    pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
  }
  return `${d.action}: ${d.reason}`;
}
// Whether the note of pull request at is a step that failed, which no poll got through since (pollPull).
const stepFailed = (at: string) => /^(?:step failed|not through yet) at /.test(notes.get(at.toLowerCase())?.text ?? '');
// Judges one open pull request and acts on it: its follow-up, its review, its merge or the owner's step.
export function pollPull(r: RepoPoll, pr: Pr) {
  const { repo, poll, cfg, names, codeowners, watchOnly } = r;
  const at = `${repo}#${pr.number}`;
  poll.beat?.();
  // What this poll did, for the approval it leaves (takeBack).
  let did: string | null = null;
  try {
    const p = pullOf(r, pr);
    stopMoved(p);
    postFindings(repo, pr, cfg, poll);
    const h = pullHold(p);
    // A real conflict that waits for CARE_TRIGGER, with nothing changed and its line still the last one: no read and no merge in code again.
    // The list, and so the state, holds the first 100 checks only.
    const kept = h.skipped === null && pr.checks.length < 100 ? poll.conflicts?.get(at) : undefined;
    if (kept && kept.state === h.state && kept.line === poll.seen.get(at)) {
      poll.handled.push({ repo, number: pr.number });
      return;
    }
    let queue: QueueState | undefined;
    const queueOf = () => (queue ??= queueState(r, pr));
    const { d, runHeld, all, waiting, objected } = decidePull(p, h, queueOf);
    if (releaseOf(pr)) noteRelease(r, pr, waiting);
    // A take that landed since the poll's read holds each push, comment, label, rerun or start that follows: checked before each one
    // that comes after another read or action.
    const takenNow = () => takeMoved(poll.takes, prKeys(poll, repo, pr.number, pr.headRefName));
    const fence = () => { if (takenNow()) throw new NextPoll('skip: taken'); };
    // A draft's head counts from when it is ready: a workflow may run only then.
    const wait = greenWait(pr.isDraft ? undefined : poll.green.get(at), pr.headRefOid, Date.now());
    const act = { ...p, ...h, all, queueOf, takenNow, fence };
    // An objection makes it a draft first, once it left the queue, and what d starts comes on a later poll.
    const out = objected.length && d.action === 'dequeue' ? actOn(act, d, wait) : null;
    const own = p.drafted && keepDraft(act, p.drafted, objected);
    const made = objected.length && !p.drafted ? makeDraft(act, objected) : null;
    const line = [out, made].filter((l) => l !== null).join('; ') || actOn(act, d, wait);
    if (own && !own.told && d.action !== 'ready' && !watchOnly && !prTaken(poll, repo, pr.number, pr.headRefName)) tellDraft(act, own);
    keep(poll.green, at, wait.green);
    if (d.action !== 'skip' && !line?.startsWith('merged ')) poll.handled.push({ repo, number: pr.number });
    // A fenced take's skip is no answer to wait for: the next poll reads the take itself.
    if (d.action === 'skip' && d.reason !== 'taken' && !runHeld && hasLabel(pr, names.needsHuman)) poll.unanswered.set(at, { state: h.state, reason: d.reason });
    else poll.unanswered.delete(at);
    if (line !== null) note(poll, at, line);
    // What the start order logs, which clears a step that failed before.
    else if (stepFailed(at)) note(poll, at, d.action);
    did = line;
  } catch (e) {
    // The change probe keeps reading the pull request.
    poll.handled.push({ repo, number: pr.number });
    // A rate limit pauses the budget, which the next poll waits out.
    const failed = !(e instanceof NextPoll) && !budget.paused();
    // cedarloom todo lists a failed step until a poll gets through it: one the next poll handles is not through yet.
    if (failed || stepFailed(at)) note(poll, at, `${failed ? 'step failed' : 'not through yet'} at ${pr.url} (${message(e)})`, 'error', 'owner');
    else note(poll, at, message(e), 'error');
    if (failed) ownerStep('step failed', repo, pr.number, 'pull request');
  } finally {
    if (!watchOnly) takeBack({ r, pr }, did);
    // Nobody is asked for the approval the watcher gives by itself.
    if (!watchOnly) try { if (hasLabel(pr, names.needsHuman) || !approvable({ r, pr })) requestReviews(repo, pr, codeowners, poll); } catch (e) { note(poll, `${at} reviews`, message(e), 'warn'); }
  }
}
