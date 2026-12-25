// The end of a scheduled run and of a pull request's worker: out of time, with a question, or done.
import { answerAt, levelAt, levelFor } from '@cedarloom/config/config';
import type { Status } from '@cedarloom/contracts/session';
import { answersOf, comment, dropLabel, type Job, labelsOf, log, message, noTried, ownerLabel, repoConfig, repositoryOf, writeJobs } from '../common.mts';
import { defaulted, recordAsk, recordQuestion } from '../ends.mts';
import { defaultComment, NO_TRY, OUT_OF_TIME, questionComment, QUICK_MINUTES, TOOK } from '../merge/comments.mts';
import { endAnalysis } from '../runs.mts';
import { ended, limitOf, provider } from '../starts.mts';
import { capDefault, hasRed, withoutBots, workerEnd } from '../watch.mts';
import { crashed, type JobsPoll, outcomeOf, type PullJob, takeLanded, whatOf } from './jobs.mts';

// Ends a scheduled run.
export function endSchedule({ cfg, memory, jobs }: JobsPoll, job: Job, s: Status) {
  const what = whatOf(job);
  // Nobody answers a scheduled run: one that waits is stopped. Handled before the plan, so a run never files twice.
  if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${job.schedule} run ${job.job} not stopped: ${message(e)}`, 'warn'); } }
  const end = s.status === 'needs-you' ? { ...s, status: 'stopped' as const, reason: 'stopped by the watcher: nobody answers a scheduled run' } : s;
  ended(job, s.status === 'done' && !job.stopped && !s.result?.question ? null : outcomeOf(job, end), end);
  job.handled = true;
  writeJobs(jobs);
  // Only the analysis runs as a scheduled job; any other schedule's run (a maintain or backlog run an earlier version started) files nothing.
  const filed = job.schedule === 'analyze' ? endAnalysis(job, s, cfg, memory) : 'nothing filed: this version runs no scheduled job but the analysis';
  log(`${job.repo}: ${what} ${job.job} ${s.status}${job.stopped ? ', stopped by cedarloom stop' : job.outOfTime ? `, stopped after ${limitOf(job)}` : ''}: ${filed}`);
}
// Ends a pull request's worker that ran out of time: it waits for the owner, or by needsHuman goes on by the usual rules.
export function endOutOfTime(job: PullJob, s: Status) {
  const raise = job.capped === undefined ? '' : ` To go on with a higher cap or none: \`cedarloom cap ${job.repo}#${job.pr} ${job.capped.metric === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}\`, or for none add the label \`${labelsOf(job.repo).uncapped}\`.`;
  // Where the cappedStop row does not ask, the pull request takes the default: no needs-human, the usual rules. A capped worker's is judged
  // at its task's class; one with a red check (capDefault), any other worker's out of time and one after trusted text at critical.
  const answers = answersOf(job.repo), capped = job.capped !== undefined && !job.requested;
  const risk = capped ? job.role?.risk ?? 'medium' : 'critical';
  const viewed = answerAt(answers, 'cappedStop', risk) === 'ask' ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
  const read = viewed && repositoryOf(job.repo).commitChecks(job.repo, viewed.headRefOid);
  const view = viewed && read && { labels: viewed.labels, checks: withoutBots(read, () => repoConfig(job.repo)?.cfg.reviewBots.logins ?? [], () => read).checks };
  // The level's name, for the record and the texts: never always where the default is taken.
  const ask = levelAt(levelFor(answers, 'cappedStop'), risk);
  if (view && ask !== 'always' && capDefault(answers, risk, view, labelsOf(job.repo).needsHuman)) {
    // cl:session goes first, as for a worker that ended, so held() lets the usual rules go on; a failed call keeps the job for the
    // next poll.
    dropLabel(job.repo, job.pr, 'pull request', labelsOf(job.repo).session);
    const pr = job.pr, kind = capped && !hasRed(view) ? 'usage cap' : 'out of time';
    defaulted({ repo: job.repo, n: pr, kind, ask, reason: `its worker ran out of time (${limitOf(job)})`, ...(job.role ? { risk: job.role.risk } : {}) }, (allow) => allow ? '' : comment(job.repo, pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped. ${ask === 'never' ? `${TOOK} the usual rules: it gets no \`${labelsOf(job.repo).needsHuman}\`, follow-ups go on within their caps, and it merges once green.` : `No check of its pull request is red, so by \`needsHuman\` ${ask} CedarLoom takes the default in place of asking you: it goes on by its usual rules and merges once green.`} To look first, add \`${labelsOf(job.repo).needsHuman}\`.${raise}`));
    job.handled = true;
    ended(job, outcomeOf(job, s), s);
    log(`${job.repo}#${job.pr}: worker ${job.job} stopped after ${limitOf(job)}${ask === 'never' ? '' : ', no red check'}: no ${labelsOf(job.repo).needsHuman} by needsHuman ${ask}`);
    return;
  }
  // The label first: a failed comment is posted again next poll, a posted one never twice.
  const stopped = `worker ${job.job} stopped after ${limitOf(job)}, labelled ${labelsOf(job.repo).needsHuman}`;
  ownerLabel(job.repo, job.pr, 'pull request', stopped, job.capped?.metric ?? null);
  // A capped one names the command that sets its cap again, removes this needs-human and lets a follow-up go on (capCommand).
  comment(job.repo, job.pr, `${OUT_OF_TIME} (${limitOf(job)}) and was stopped, so it waits for you.${raise}`);
  recordAsk({ repo: job.repo, n: job.pr, reason: `its worker ran out of time (${limitOf(job)})`, action: 'cappedStop', risk: view && hasRed(view) ? 'critical' : risk }, answers);
  job.handled = true;
  ended(job, outcomeOf(job, s), s);
  log(`${job.repo}#${job.pr}: ${stopped}`);
}
// Ends a pull request's worker, or posts the question it waits with.
export function endPull(p: JobsPoll, job: PullJob, s: Status) {
  const { before } = p;
  // A review follow-up that ended on a head that moved since, as its brief ends it, ends stopped too, and one that waits for an
  // answer about that head stops first: no question of a head that is gone. The new head gets its own. One that finished (done)
  // keeps its end: the head may have moved after it.
  if (job.review && !job.stopped && job.pr !== undefined && s.status !== 'done') {
    const now = repositoryOf(job.repo).pullRequest(job.repo, job.pr).headRefOid;
    if (now !== job.head) {
      if (s.status === 'needs-you') provider(job.sessionProvider, 'stop', job.job);
      job.stopped = true;
      job.moved = `its head moved to ${now}`;
      // Its try does not count at the old head either, should the branch go back to it.
      if (job.counted) noTried(job.repo, job.pr, job.job, job.counted);
    }
  }
  // needs-you is a question too, posted once while the worker waits (asked); its end still gets handled, with the question of
  // its result. `stop` is the owner's: no comment on its pull request.
  const { question, taken, ended: end } = workerEnd(s, !!job.stopped, () => levelAt(levelFor(answersOf(job.repo), 'questions'), job.role?.risk ?? 'medium'));
  // Its needsHuman read can take a while: a take meanwhile holds its label, comments and end.
  if (takeLanded(p, job)) return;
  // A worker that ended leaves its pull request to the watcher. cl:session goes first, so a failed removal posts no question twice;
  // a call that fails holds the pull request this poll (running, in the catch) and is tried again next poll.
  // A follow-up that crashed within QUICK_MINUTES costs no try (decide): it may have ended right after the last poll. Its count
  // comment, which countJob posted above, is recorded and NO_TRY posted before its end, so a failed write or post is done again
  // next poll.
  if (end && job.followUp && crashed(p, job, s)) job.quick ??= before - Date.parse(job.started) < QUICK_MINUTES * 60_000;
  const quick = end && job.quick === true;
  if (end) dropLabel(job.repo, job.pr, 'pull request', labelsOf(job.repo).session);
  if (quick) {
    if (job.counted) noTried(job.repo, job.pr, job.job, job.counted);
    comment(job.repo, job.pr, NO_TRY);
  }
  const pr = job.pr;
  if (taken) defaulted({ repo: job.repo, n: pr, kind: 'worker', ask: taken.ask, reason: 'a question of its worker', choice: taken.text, ...(job.role ? { risk: job.role.risk } : {}) }, (allow) => allow ? '' : comment(job.repo, pr, defaultComment(taken.text, taken.ask)));
  const said = `worker ${job.job} ${job.cancelled ? 'cancelled by cedarloom cancel' : job.moved ? `stopped: ${job.moved}` : job.stopped ? 'stopped by cedarloom stop' : s.status}${question ? `, question posted, labelled ${labelsOf(job.repo).needsHuman}` : taken ? `, its default posted by needsHuman ${taken.ask}` : !job.stopped && s.reason ? `: ${s.reason}` : ''}${end ? `, ${labelsOf(job.repo).session} off` : ''}${quick ? ', counts no try' : ''}`;
  if (question) {
    // The question first, then the label: replies (watch.mts) reads that order back as the label's reason.
    comment(job.repo, job.pr, questionComment(question));
    ownerLabel(job.repo, job.pr, 'pull request', said);
    recordQuestion({ repo: job.repo, n: pr }, job.role?.risk ?? 'medium', answersOf(job.repo));
  }
  if (end) {
    job.handled = true;
    ended(job, outcomeOf(job, s), s);
  } else job.asked = true;
  log(`${job.repo}#${job.pr}: ${said}`);
}
