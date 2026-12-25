// The end of a flow run's step worker: its usage cap, its question or done issue, and the step's result.
import { levelAt, levelFor } from '@cedarloom/config/config';
import type { Status } from '@cedarloom/contracts/session';
import { agentPost } from '@cedarloom/shared/thread';
import { capOf } from '../caps.mts';
import { answersOf, homeOf, type Job, labelsOf, live, log, message, note, ownerLabel, ownerLift, trackerOf, writeJobs } from '../common.mts';
import { closeDone, defaulted, recordQuestion, setAside, wait } from '../ends.mts';
import { defaultComment, questionComment } from '../merge/comments.mts';
import { refOf } from '../queue.mts';
import { endFlowRun } from '../runs/end.mts';
import { flowHooks } from '../runs/ended.mts';
import { openFlowRuns } from '../runs/facts.mts';
import { GitFailed } from '@cedarloom/extensions/verify';
import { stepRuns } from '../runs/places.mts';
import { flowStepEnded, mayEndDone } from '../runs/step-ends.mts';
import { ended, endWaits, limitOf, provider } from '../starts.mts';
import { workerEnd } from '../watch.mts';
import { type FlowJob, type JobsPoll, outcomeOf, pastWaits, whatOf } from './jobs.mts';

type CappedStep = FlowJob & { capped: NonNullable<Job['capped']>; issue: number };
export const isCappedStep = (job: FlowJob): job is CappedStep => job.capped !== undefined && !job.stopped && !job.cancelled && !job.stuck && job.issue !== undefined;
// A flow run's step worker stopped past its usage cap waits for the owner, as a capped build's pull request does, and holds its run:
// its end is recorded as capped, and its issue gets needs-human and the command that raises its cap. Once the owner's cap of its task
// is set after that stop (`cedarloom cap`), needs-human goes and it continues in the run's worktree as a worker at its usage limit
// does (continueLimited). Past the wait limit it is set aside, its cap still read; one whose step or run ended meanwhile ends with it.
// One whose continue failed (stuck) ends its step instead. True when the job stays or ended here.
export function cappedStep(p: JobsPoll, job: CappedStep, s: Status, now: number): boolean {
  const { cfg, caps, jobs, running, aside } = p;
  const what = whatOf(job);
  const owner = capOf(caps, job, jobs);
  let open: boolean;
  try { open = stepRuns(job); } catch (e) {
    log(`${job.repo}: ${what} ${job.job}: its flow run ${job.flow.run} not read: ${message(e)}`, 'warn');
    running.add(live(job));
    return true;
  }
  // The stop that waits: an owner wait closed before, as by an earlier cap's raise, is past.
  const stop = job.waited?.find((w) => w.cause === 'owner' && w.to === undefined)?.from;
  if (!open) {
    if (stop !== undefined) {
      ownerLift(homeOf(job), job.issue, 'issue');
      endWaits(job, now);
      job.handled = true;
      writeJobs(jobs);
      log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} ends with its step, ${labelsOf(job.repo).needsHuman} off`);
      return true;
    }
  } else {
    if (stop === undefined) {
      ownerLabel(homeOf(job), job.issue, 'issue', `${what} ${job.job} of flow run ${job.flow.run} stopped after ${limitOf(job)}`, job.capped.metric);
      trackerOf(homeOf(job)).comment(homeOf(job), job.issue, agentPost(`The CedarLoom worker of step \`${job.flow.step}\` of flow run ${job.flow.run} on this issue ran out of time (${limitOf(job)}) and was stopped, so its run waits for you. To go on with a higher cap or none: \`cedarloom cap ${refOf(homeOf(job), job.issue, job.key === true)} ${job.capped.metric === 'tokens' ? '<tokens|x2|unlimited>' : '<x2|unlimited>'}\`.`));
      ended(job, outcomeOf(job, s), s);
      wait(job, 'owner', now);
      writeJobs(jobs);
      log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} stopped after ${limitOf(job)}, labelled ${labelsOf(job.repo).needsHuman}`);
    } else if (owner !== null && Date.parse(owner.at) > Date.parse(stop)) {
      ownerLift(homeOf(job), job.issue, 'issue');
      job.limited = true;
      wait(job, 'limit', now);
      writeJobs(jobs);
      log(`${job.repo}#${job.issue}: ${what} ${job.job} of flow run ${job.flow.run} continues under its new cap, ${labelsOf(job.repo).needsHuman} off`);
      if (job.waitedOut) aside.set(live(job), job); else running.add(live(job));
      return true;
    } else if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
    if (job.waitedOut) aside.set(live(job), job); else running.add(live(job));
    return true;
  }
  return false;
}
type IssueStep = FlowJob & { issue: number };
export const isIssueStep = (job: FlowJob): job is IssueStep => job.issue !== undefined && !job.flow.branchPath?.length && job.flow.target === undefined && !job.stopped && !job.cancelled && !job.outOfTime && !job.stuck;
// A flow run's step outside parallel branches and fanOut targets, on an issue, ends by its result file: its
// question, where its brief offered one (flow.asks), goes to the issue with needs-human, and the step's worker, stopped, holds its
// run until a reply continues it (queueFlowSteps) or the wait limit sets it aside; a default needsHuman allows is posted once; while
// the step runs and its run built nothing (mayEndDone), a done commit closes the issue at never, else goes to the owner, and ends
// the run. An asked worker whose step or run ended meanwhile ends with it, and one whose continue failed (stuck) ends its step.
// Its status as the step's end takes it, or null when the job stays or ended here.
export function issueStep(p: JobsPoll, job: IssueStep, read: Status, now: number): Status | null {
  const { cfg, memory, jobs, appBot, running, aside } = p;
  const what = whatOf(job);
  let s = read;
  const n = job.issue, run = job.flow.run, flow = job;
  if (job.asked) {
    let open: boolean;
    try { open = stepRuns(flow); } catch (e) {
      log(`${job.repo}#${n}: ${what} ${job.job}: its flow run ${run} not read: ${message(e)}`, 'warn');
      running.add(live(job));
      return null;
    }
    if (!open) {
      ownerLift(homeOf(job), n, 'issue');
      endWaits(job, now);
      job.handled = true;
      writeJobs(jobs);
      log(`${job.repo}#${n}: ${what} ${job.job} of flow run ${run} ends with its step, ${labelsOf(job.repo).needsHuman} off`);
      return null;
    }
    if (!job.waitedOut && cfg.caps.waits !== false && pastWaits(job, now, cfg.caps.waits)) setAside(job, jobs, cfg.caps.waits);
    if (job.waitedOut) aside.set(live(job), job);
    else running.add(live(job));
    return null;
  }
  const { question, taken } = workerEnd(s, false, () => levelAt(levelFor(answersOf(job.repo), 'questions'), job.role?.risk ?? 'medium'));
  if (question && job.flow.asks) {
    if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, 'warn'); } }
    // The label first, as adding it again changes nothing: a poll that fails between the two posts the question once.
    ownerLabel(homeOf(job), n, 'issue', `${what} ${job.job} of flow run ${run} asked a question`);
    trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(questionComment(question)));
    recordQuestion({ repo: homeOf(job), n, issue: true }, job.role?.risk ?? 'medium', answersOf(job.repo));
    ended(job, 'question', s);
    job.asked = true;
    wait(job, 'owner', now);
    writeJobs(jobs);
    running.add(live(job));
    log(`${job.repo}#${n}: ${what} ${job.job} of flow run ${run} asked a question, labelled ${labelsOf(job.repo).needsHuman}`);
    return null;
  }
  // A question no reply continues (resumeOnReply off, an outside tracker), as a default needsHuman always leaves to the owner, goes to
  // the issue once: its step fails below, and its run's end gives the issue to the owner
  // (flowEnded). Once: a poll that fails to record the step's end below does not post it again.
  if (question) {
    if (!job.questionPosted) {
      trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(questionComment(question)));
      job.questionPosted = true;
      writeJobs(jobs);
    }
    if (s.status === 'done') s = { ...s, status: 'failed', reason: 'its worker left a question for the owner' };
  }
  // Once: a poll that fails to record the step's end below does not post it again.
  if (taken && !job.defaultPosted) {
    defaulted({ repo: homeOf(job), n, issue: true, kind: 'worker', ask: taken.ask, reason: 'a question of its worker', choice: taken.text, ...(job.role ? { risk: job.role.risk } : {}) }, (allow) => allow ? '' : trackerOf(homeOf(job)).comment(homeOf(job), n, agentPost(defaultComment(taken.text, taken.ask))));
    job.defaultPosted = true;
    writeJobs(jobs);
  }
  const done = s.status === 'done' ? s.result?.done : undefined;
  let may = false;
  if (typeof done === 'string') { try { may = mayEndDone(flow, s); } catch (e) { log(`${job.repo}#${n}: ${what} ${job.job}: its flow run ${run} not read: ${message(e)}`, 'warn'); if (e instanceof GitFailed) return null; } }
  if (typeof done === 'string' && may) {
    const sha = /^[0-9a-f]{40}$/.test(done) ? done : null;
    // An issue this job closed already, on a poll whose run end failed, is not read again: closeDone would find it finished.
    const closed = job.doneClosed ?? (sha === null ? null : closeDone({ ...job, ready: labelsOf(job.repo).ready }, sha, appBot));
    if (closed === undefined) {
      note(memory, `${job.repo}#${n}`, `${what} ${job.job} reports its issue done, by a bot, and the GitHub App bot login was not read this poll: it waits for the next poll`);
      return null;
    }
    if (closed !== null && job.doneClosed === undefined) {
      job.doneClosed = closed;
      writeJobs(jobs);
    }
    // The run ends first: a poll that fails after it finds the run ended and records the step's end as any other.
    try { endFlowRun(run, closed === null ? 'escalated' : 'done', closed ?? `its step's worker reports every done check passing on the default branch${sha ? ` at ${sha}` : ', at a commit it did not name in full,'} and built nothing`, flowHooks); } catch (e) {
      // Its end not recorded, the job waits for the next poll; an error after it, as a worktree not removed, is only logged.
      if (openFlowRuns().some((r) => r.runId === run)) {
        log(`${job.repo}#${n}: flow run ${run} not ended, tried again next poll: ${message(e)}`, 'warn');
        running.add(live(job));
        return null;
      }
      log(`${job.repo}#${n}: flow run ${run}: ${message(e)}`, 'warn');
    }
    ended(job, closed === null ? 'question' : 'closed', s);
    job.handled = true;
    writeJobs(jobs);
    log(`${job.repo}#${n}: ${what} ${job.job} reports its issue done: ${closed ?? `flow run ${run} ended escalated, to the owner`}`);
    return null;
  }
  return s;
}
// Ends a flow run's step.
export function endStep({ jobs }: JobsPoll, job: FlowJob, s: Status) {
  const what = whatOf(job);
  // Nobody answers a flow run's step: one that waits is stopped. Its end goes to its flow run, then its ended event with its usage to
  // tasks.jsonl: no pull request, label or follow-up.
  if (s.status === 'needs-you') { try { provider(job.sessionProvider, 'stop', job.job); } catch (e) { log(`${job.repo}: ${what} ${job.job} not stopped: ${message(e)}`, 'warn'); } }
  const end = s.status === 'needs-you' ? { ...s, status: 'stopped' as const, reason: "stopped by the watcher: nobody answers a flow run's step" } : s;
  try {
    const line = flowStepEnded(job, end, flowHooks);
    ended(job, end.status === 'done' && !job.stopped && !end.result?.question ? null : outcomeOf(job, end), end);
    job.handled = true;
    writeJobs(jobs);
    log(`${job.repo}: ${what} ${job.job} ${end.status}: ${line}`);
  } catch (e) { log(`${job.repo}: ${what} ${job.job} ${end.status}: its step's end not recorded, tried again next poll: ${message(e)}`, 'warn'); }
}
