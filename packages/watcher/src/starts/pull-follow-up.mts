// The follow-up and the review follow-up a decision starts on a pull request, in code where that is enough.
import { existsSync } from 'node:fs';
import { sessionOf } from '@cedarloom/shared/order';
import type { Risk } from '@cedarloom/shared/ranks';
import { comment, type Job, key, log, message, note, ownedFor, type Role, sameLabel } from '../common.mts';
import { conflicted, countLine, reviewLine, startedLine } from '../merge/comments.mts';
import { buildOf } from '../merge/grade.mts';
import { conflictHeld } from '../merge/conflicts.mts';
import { mergeBase, NextPoll } from '../merge/land.mts';
import type { AnyCandidate } from '../model-servers.mts';
import type { On, PullAct, PullPoll } from '../poll/pull-poll.mts';
import { causesOf } from '../records/cause.mts';
import { hasLabel } from '../records/pull-request.mts';
import { inFull } from '../review-record.mts';
import { factsOf } from '../select/issue-reads.mts';
import { checkTexts, failedLogs, failedRuns, newestRuns, rerunAll, rerunLogs, withLogs } from '../select/red.mts';
import { admitted, endWaits, provider, queue, resolveRoomBeforeStart, scopeHeld, startWorker } from '../starts.mts';
import { heldThreads } from '../watch.mts';
import { heldByHooks, REASON } from './branch-hooks.mts';
import { reviewBrief, reviewsItself } from './brief.mts';
import { picturesOnly, reruns, type WorkflowRun } from './failed-runs.mts';
import { cappedRun, counted, countJob, startFollowUp, startRedFix, startRegenerate } from './follow-up.mts';

// The base merged into a conflicted head in code, and the line that says so; else the files that conflict, none where the merge failed.
export function mergedInCode(a: PullAct, f: On<'follow-up'>): string | string[] {
  const { r: { repo, poll, clone, signs, mergeMessage }, pr, at, fence } = a;
  // A conflict alone is merged in code first, so only a real conflict takes a worker; a merge that fails (a moved head, a refused
  // push or signature) leaves it to the worker too.
  let pushed: string | null = null;
  let conflicts: string[] = [];
  if ('conflict' in f) {
    try {
      const merged = mergeBase(clone(), pr, signs(pr.baseRefName), fence, undefined, mergeMessage(pr));
      if (typeof merged === 'string') pushed = merged;
      else conflicts = merged;
    } catch (e) {
      if (e instanceof NextPoll) throw e;
      note(poll, `${at} merge`, `${pr.baseRefName} not merged in code: ${message(e)}`, 'warn');
    }
  }
  if (pushed !== null) {
    fence();
    // The comment counts it as the conflict follow-up at this head of the default branch, as decide reads one.
    counted(repo, pr.number, countLine(f, [], pushed), true);
    return `conflict follow-up: merged ${pr.baseRefName} in code and pushed ${pushed}, no worker`;
  }
  return conflicts;
}
// A follow-up: the base merged in code, a rerun of the failed runs, else a worker the start order starts. null: the start order logs it.
export function followUpPull(a: PullAct, f: On<'follow-up'>): string | null {
  const { r: { repo, poll }, pr, at, fence } = a;
  const conflicts = mergedInCode(a, f);
  if (typeof conflicts === 'string') return conflicts;
  // Runs that cannot be read (a token without Actions access, say) leave the worker without logs.
  let runs: WorkflowRun[] = f.runs ?? [];
  // Logs are read here only where a rerun can follow (CI red alone), else once the worker starts.
  if (f.failed.length && !f.runs) try {
    runs = failedRuns(repo, newestRuns(repo, pr.headRefOid));
    if (f.reasons.length === 1) runs = rerunLogs(repo, runs);
  } catch (e) { note(poll, `${at} runs`, `not read: ${message(e)}`, 'warn'); }
  // A rerun GitHub refuses (a startup failure from a broken workflow file, say) leaves the follow-up to a worker.
  fence();
  // A run cancelled on request is not started again.
  const reran = poll.stopped?.get(at)?.cancelled ? [] : rerunAll(repo, reruns(f, runs), poll, at);
  if (reran.length) {
    fence();
    counted(repo, pr.number, countLine(f, reran.map((r) => r.name)));
    return `follow-up${'n' in f ? ` ${f.n}` : ''}: reran ${reran.map((r) => `${r.name} (${r.id})`).join(', ')}, no worker`;
  }
  if (heldCare(a, f.reasons.join('; '))) {
    // Only a merge that found conflicts is kept: one that failed is tried again on the next poll.
    if (conflicts.length) (poll.conflicts ??= new Map()).set(at, { state: a.state, line: poll.seen.get(at) });
    return null;
  }
  queue(poll, { repo, work: 'follow-up', at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => runFollowUp(a, f, runs, conflicts, hold));
  return null;
}
// Whether CARE_TRIGGER holds the worker a needs (careHeld), and the line that says so: the owner's step while the trigger is off. Its page
// comes first, as a check's name, which the pull request may choose, may hold a link.
function heldCare({ r: { poll }, pr, at, careHeld }: PullAct, needs: string): boolean {
  if (careHeld) note(poll, at, careHeld.hold === 'owner' ? `waits for you at ${pr.url} (${careHeld.why}), no worker starts: ${needs}` : `no worker starts ${careHeld.why}: ${needs}`, 'info', careHeld.hold);
  return careHeld !== null;
}
type HoldStart = Parameters<Parameters<typeof queue>[2]>[0];
// Why the hook files of the pull request's branch, and of the worktree a capped run left, hold a worker on candidate, or on any agent where
// none is given (heldByHooks).
function hooksHold({ r: { repo, poll, clone }, pr }: { r: Pick<PullAct['r'], 'repo' | 'poll' | 'clone'>; pr: PullAct['pr'] }, candidate?: AnyCandidate | null) {
  const left = cappedRun(poll.jobs, repo, pr.number)?.worktree;
  return heldByHooks(poll, { repo, clone: clone(), ...(candidate ? { agent: candidate.agent } : {}), branch: pr.headRefName, ...(left !== undefined && existsSync(left) ? { tree: left } : {}), place: { home: repo, n: pr.number, on: 'pull request' } });
}
// Takes needs-human off a pull request that waits for the owner's word on its hook files alone, once they hold no start any more: true then.
export function liftHooks({ r, pr }: PullPoll): boolean {
  if (!hasLabel(pr, r.names.needsHuman) || ownedFor(r.repo, pr.number) !== REASON || hooksHold({ r, pr }) !== null) return false;
  pr.labels = pr.labels.filter((l) => !sameLabel(l.name, r.names.needsHuman));
  return true;
}
// Starts the follow-up's worker, or the job that regenerates its conflicted files, where there is room for it.
async function runFollowUp(a: PullAct, f: On<'follow-up'>, runs: WorkflowRun[], conflicts: string[], hold: HoldStart) {
  const { r: { repo, poll, cfg, names, base, prs, clone, redFixes, signs, mergeMessage, fixMessage }, pr, at, flowRuns, labelledCritical, reviewAfter, noReviews, waiting, all, takenNow, fence } = a;
  // The start order runs this later in the poll: a take that landed since holds it.
  if (takenNow()) return hold('skip: taken');
  // A pull request that waits for the owner (needs-human) may be critical, so a follow-up there is critical work; a reply lifts a label its question set.
  // A follow-up on a pull request a critical flow run opened is critical work too, and one on a red fix
  // branch is part of that fix, which goes first (hostRoom).
  const isCritical = (!f.resume && hasLabel(pr, names.needsHuman)) || flowRuns.critical || labelledCritical;
  const builtJob = poll.jobs.findLast(buildOf(repo, pr));
  const prRisk: Risk = isCritical ? 'critical' : builtJob?.role?.risk ?? 'high';
  const prBuild = cfg.models.levels?.build[prRisk] ?? cfg.models.build;
  const hasCapped = cappedRun(poll.jobs, repo, pr.number) !== null;
  const prRole: Role = { build: prBuild, risk: prRisk, session: sessionOf(cfg, repo, cfg.session), ...(isCritical ? { critical: true } : {}), ...(redFixes.includes(pr.headRefName) ? { fix: true as const } : {}), ...(hasCapped ? { noModelServer: true as const } : {}) };
  const room = admitted(poll, prRole);
  const merges = conflicted(f.reasons);
  // Red CI does not wait for another pull request's conflict.
  const meets = merges && !f.failed.length ? conflictHeld(repo, pr.number, prs, poll.merging, cfg.generated) : null;
  if (meets) return hold(`follow-up held: ${meets}`);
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
  // A conflict in generated files alone goes to a regenerate job, and red checks alone to the followUp.redCiFix commands; a job that does
  // not start leaves its cause to the worker.
  let regenerating: Job | null = null;
  // The checks of a merge queue's branch are jobs of its runs, whose logs say more.
  const checksSaid = () => (f.failed.length && !f.runs ? checkTexts(repo, pr.headRefOid, (c) => f.failed.includes(c.name), poll, at) : []);
  const mergeText = merges ? mergeMessage(pr) : undefined;
  try {
    regenerating = merges ? startRegenerate(repo, clone(), pr, f, cfg, poll, base, signs(pr.baseRefName), mergeText, fence)
      : cfg.flow.points.followUp.redCiFix.length ? startRedFix(repo, clone(), pr, f, runs, () => failedLogs(withLogs(repo, runs)), checksSaid, cfg, poll, signs(pr.baseRefName), fixMessage(pr), fence) : null;
  } catch (e) {
    if (e instanceof NextPoll) return hold(e.message);
    note(poll, `${at} regenerate`, `not started, a worker ${merges ? 'resolves the conflict' : 'takes the red checks'}: ${message(e)}`, 'warn');
  }
  const resolvedRoom = regenerating ? null : resolveRoomBeforeStart(poll, room, prRole);
  if (!regenerating && takenNow()) return hold('skip: taken');
  if (!regenerating && (!resolvedRoom || !resolvedRoom.fits)) {
    const said = heldThreads(f, pr.headRefOid, all, poll.self ?? '');
    if (said) comment(repo, pr.number, said);
    return hold(`follow-up held: ${resolvedRoom?.line ?? room.line}`);
  }
  const hooks = regenerating ? null : hooksHold(a, resolvedRoom?.candidate);
  if (hooks) return hold(`follow-up held: ${hooks}`);
  // A reply to a question: the worker that still waits for its answer goes; the label goes once the new one has started (countJob).
  if (f.resume) {
    if (waiting) {
      provider(waiting.sessionProvider, 'stop', waiting.job);
      waiting.stopped = true;
      waiting.moved = 'its question was answered';
      endWaits(waiting, Date.now(), 'owner');
    }
    if (takenNow()) return hold('skip: taken');
  }
  // Before the start, so a conflict follow-up decided beside it sees it.
  if (merges) poll.merging.add(key(repo, pr.number));
  const logged = !regenerating && resolvedRoom ? withLogs(repo, runs) : [];
  if (!regenerating && resolvedRoom) try { const reviews = { reviewAfter: reviewAfter(), noReviews: noReviews() }; await startFollowUp(repo, clone(), pr, { ...f, ...(mergeText === undefined ? {} : { said: mergeText }), ...('review' in f && f.review ? { texts: inFull(repo, pr.number, f.texts) } : {}), signed: signs(pr.baseRefName), logs: failedLogs(logged), checks: checksSaid(), facts: factsOf(cfg, resolvedRoom, prRisk, reviewsItself({ ...f, ...reviews }) ? undefined : 'repair'), risk: prRisk, redCi: cfg.flow.points.followUp.redCi, reviewBots: cfg.reviewBots.logins, ...reviews, causes: causesOf(f, cfg.reviewBots.logins) }, resolvedRoom, poll); } catch (e) {
    if (merges) poll.merging.delete(key(repo, pr.number));
    throw e;
  }
  if (f.resume) pr.labels = pr.labels.filter((l) => !sameLabel(l.name, names.needsHuman));
  poll.running.add(key(repo, pr.number));
  note(poll, at, regenerating ? (merges ? `conflict follow-up: regenerate job ${regenerating.job} started for ${regenerating.regenerate?.files.join(', ')}, no worker` : `follow-up: red CI job ${regenerating.job} started: ${f.reasons.join('; ')}, no worker`) : startedLine(f, conflicts, picturesOnly(logged)));
}
// A review follow-up: the merge waits for the verdicts it gives, with no label; the start order logs the line, once per state.
export function reviewPull(a: PullAct, d: On<'review'>) {
  const { r: { repo, poll }, pr, at } = a;
  if (heldCare(a, `a review, ${d.reason}`)) return;
  queue(poll, { repo, work: 'follow-up', at, number: pr.number, title: pr.title, age: pr.createdAt }, (hold) => runReview(a, d, hold));
}
async function runReview({ r: { repo, poll, cfg, clone, redFixes }, pr, at, riskOf }: PullAct, r: On<'review'>, hold: HoldStart) {
  const risk = riskOf();
  // A review of a red fix branch is part of that fix, which goes first (hostRoom).
  const role: Role = { build: cfg.models.levels?.build[risk] ?? cfg.models.build, risk, ...(risk === 'critical' ? { critical: true as const } : {}), ...(redFixes.includes(pr.headRefName) ? { fix: true as const } : {}) };
  const admit = admitted(poll, role);
  const why = !admit.fits ? admit.line : scopeHeld(poll, repo, false);
  if (why) return hold(`wait: ${r.reason}, review follow-up held: ${why}`);
  const room = resolveRoomBeforeStart(poll, admit, role);
  if (!room.fits) return hold(`wait: ${r.reason}, review follow-up held: ${room.line}`);
  const hooks = hooksHold({ r: { repo, poll, clone }, pr }, room.candidate);
  if (hooks) return hold(`wait: ${r.reason}, review follow-up held: ${hooks}`);
  // A start that fails still names the wait it leaves: the start order logs the error.
  let job: Job;
  try { job = await startWorker(clone(), reviewBrief({ repo, pr, risk, securityReview: cfg.flow.gates[risk].securityReview, facts: factsOf(cfg, room, risk), sandboxed: poll.cfg.sandbox !== 'none', head: r.head, recheck: r.recheck, findings: inFull(repo, pr.number, r.findings) }), { repo, pr: pr.number, followUp: true, review: true, branch: pr.headRefName, count: reviewLine(r), head: pr.headRefOid }, undefined, room, poll); } catch (e) { throw new Error(`wait: ${r.reason}, review follow-up not started: ${message(e)}`); }
  try { countJob(job, poll.jobs); } catch (e) { log(`${at}: review follow-up comment not posted yet: ${message(e)}`, 'warn'); }
  poll.running.add(key(repo, pr.number));
  note(poll, at, `wait: ${r.reason}, review follow-up started`);
}
