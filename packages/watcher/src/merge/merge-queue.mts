// How a pull request stands to its base's merge queue or train: in it, or turned away at its head, and whether by a failure of its own.
import type { QueueRemoval } from '@cedarloom/contracts/tracker';
import { hookFreeGit } from '@cedarloom/shared/git';
import { comment, message, repositoryOf } from '../common.mts';
import { texts } from '../ends.mts';
import { type On, ownerTakes, type PullAct } from '../poll/pull-poll.mts';
import type { RepoPoll } from '../poll/repo.mts';
import { hasLabel, type Pr } from '../records/pull-request.mts';
import { failedRuns, newestRuns, withLogs } from '../select/red.mts';
import { failedStep, infrastructure, type WorkflowRun } from '../starts/failed-runs.mts';
import { lastPost } from '../watch.mts';
import { QUEUE_KEPT, QUEUE_LEFT } from './comments.mts';
import { fetchBranches, NextPoll } from './land.mts';
import { type QueueFault, settledSince } from './queue-fault.mts';

// away: read at its first call, as only a merge asks for it: the queue or a person took the pull request out at its current head, at
// which it is not enqueued again: the host's reason and time, the runs of its merge group that failed in the code, with their logs (failed),
// and those of them that failed on its own change (runs), none where something else ended them. fault: the fault of the queue that holds
// it for this removal, whose runs are not read again.
export type Away = { reason: string | null; at: string | null; failed: WorkflowRun[]; runs: WorkflowRun[]; fault?: QueueFault };
// first: for a queued one, whether it stands at the front or was put there, absent where the host can put none there.
export type QueueState = { required: boolean; queued: boolean; first?: boolean; away: () => Away | null };

// The runs that failed in the merge group removed names (failed), but none that ended outside the code (a lost runner, a cancelled run), and
// those that failed on pr's own change (runs): none where the group stood on another pull request that did
// not land, whose failure it may be. A run of the group that
// goes on throws: which of its jobs failed shows once it ends.
function groupFailures({ repo, rulesOf, clone }: RepoPoll, pr: Pr, { commit }: QueueRemoval): Pick<Away, 'failed' | 'runs'> {
  if (commit === null) return { failed: [], runs: [] };
  const newest = newestRuns(repo, commit);
  if (newest.some((r) => r.status !== 'completed')) throw new NextPoll(`wait: it left the merge queue of ${pr.baseRefName}, and the checks of its merge group run on`);
  const failed = withLogs(repo, failedRuns(repo, newest)).filter((r) => r.jobs.some(failedStep) && !infrastructure(r));
  if (!failed.length) return { failed, runs: [] };
  // The commit the group stood on: below its one merge or squash commit, or below each commit of it a rebase queue wrote, which leaves
  // out its merges.
  let own = 1;
  if (rulesOf(pr.baseRefName).queue?.method === 'rebase') {
    const git = hookFreeGit(clone());
    fetchBranches(git, pr);
    own = Number(git('rev-list', '--count', '--no-merges', `refs/remotes/origin/${pr.baseRefName}..${pr.headRefOid}`));
  }
  let under: string | undefined = commit;
  for (let i = 0; i < own && under !== undefined; i++) under = repositoryOf(repo).commitParents(repo, under)[0];
  return { failed, runs: under !== undefined && ['ahead', 'identical'].includes(repositoryOf(repo).compareStatus(repo, under, pr.baseRefName, true)) ? failed : [] };
}
// How long after the watcher's record of its own removal the host may date that removal.
const LEFT_SLACK = 60_000;
// pr's standing to its base's queue, read from the host. A removal is of the current head where the watcher enqueued that head, or where a
// run of that head started before the removal: commit dates tell no push. The watcher's own removal at that head for a finding
// (leaveQueue) turned nothing away: once the finding is answered it is queued again. Nor does one a fault of the queue caused, once that is
// settled.
export function queueState(r: RepoPoll, pr: Pr): QueueState {
  const { repo, poll } = r;
  const { required, queued, removed, first } = repositoryOf(repo).mergeQueue(repo, pr.number);
  const bases = (poll.queueless ??= new Map());
  if (required) bases.delete(`${repo} ${pr.baseRefName}`); else bases.set(`${repo} ${pr.baseRefName}`, Date.now());
  let away: Away | null | undefined;
  const read = (): Away | null => {
    if (!required || queued) return null;
    const here = poll.enqueued?.get(`${repo}#${pr.number}`) === pr.headRefOid || (removed !== null && repositoryOf(repo).headRuns(repo, pr.headRefOid).some((r) => Date.parse(r.createdAt) < Date.parse(removed.at)));
    if (!here) return null;
    if (removed) {
      // The watcher's own removal, by its record, or by its comment after a restart.
      const left = poll.left?.get(`${repo}#${pr.number}`);
      const own = [left?.head === pr.headRefOid ? left.at : NaN, Date.parse(lastPost(texts(repo, pr.number), poll.self ?? '', `${QUEUE_LEFT} ${pr.headRefOid}:`)?.at ?? '')];
      if (own.some((at) => at + LEFT_SLACK >= Date.parse(removed.at))) return null;
    }
    const reason = removed?.reason ?? null, at = removed?.at ?? null;
    const fault = r.faults.find((f) => f.pulls[pr.number]?.head === pr.headRefOid && f.pulls[pr.number]?.at === at);
    if (fault && at !== null && settledSince(fault, at)) return null;
    if (fault && !r.queueFixes.has(pr.number)) return { reason, at, failed: [], runs: [], fault };
    return { reason, at, ...(removed ? groupFailures(r, pr, removed) : { failed: [], runs: [] }) };
  };
  return { required, queued, ...(first === undefined ? {} : { first }), away: () => (away === undefined ? (away = read()) : away) };
}
// How long a base read without a queue counts as one for the check of a finding, which would else read it for each pull request and poll.
const QUEUELESS = 10 * 60_000;
export const mayQueue = ({ repo, poll }: RepoPoll, pr: Pr) => Date.now() - (poll.queueless?.get(`${repo} ${pr.baseRefName}`) ?? 0) >= QUEUELESS;
// The jobs of runs that failed, by name.
export const failedJobs = (runs: WorkflowRun[]) => [...new Set(runs.flatMap((r) => r.jobs.filter(failedStep).map((j) => j.name)))].sort();
// Takes a queued pull request out of its base's queue or train for a finding at its head or a follow-up at work, and says so on it. One
// the host keeps in is said once per head and goes to the owner with that reason, and each later poll tries again, as the queue would
// merge it.
export function leaveQueue(a: PullAct, d: On<'dequeue'>): string {
  const { r: { repo, poll, names }, pr, at, careHeld, fence } = a;
  const head = pr.headRefOid, queue = `the merge queue of ${pr.baseRefName}`, works = d.by === 'worker';
  fence();
  try { repositoryOf(repo).dequeuePullRequest(repo, pr.number); } catch (e) {
    // The queue may have merged it or taken it out since this poll read it.
    if (!repositoryOf(repo).mergeQueue(repo, pr.number).queued) return `wait: it left ${queue} before the watcher took it out`;
    const line = `not taken out of ${queue}, though ${d.reason}: ${message(e)}`;
    const said = lastPost(texts(repo, pr.number), poll.self ?? '', `${QUEUE_KEPT} ${head}:`);
    // Labelled first, so a comment that fails is posted by the next poll. The label may be on for another reason.
    if (!said || !hasLabel(pr, names.needsHuman)) ownerTakes(a, line);
    if (!said) comment(repo, pr.number, `${QUEUE_KEPT} ${head}: ${d.reason}. Take it out by hand, or it merges ${works ? 'without the follow-up\'s push' : 'with that finding'}, then remove \`${names.needsHuman}\`${careHeld || works ? '' : ' and its follow-up starts'}.`);
    return line;
  }
  poll.enqueued?.delete(at);
  // A removal for a follow-up answers no finding: one that took it out before at this head stays the newest.
  const before = poll.left?.get(at), found = !works ? { verdicts: poll.begun, texts: d.read } : before?.head === head ? before : { verdicts: -Infinity, texts: -Infinity };
  (poll.left ??= new Map()).set(at, { head, at: Date.now(), verdicts: found.verdicts, texts: found.texts });
  const label = d.by === 'verdict' && !careHeld && hasLabel(pr, names.needsHuman) ? ` Remove \`${names.needsHuman}\` to let its follow-up start.` : '';
  comment(repo, pr.number, `${QUEUE_LEFT} ${head}: ${d.reason}. ${works ? 'It is queued again once the follow-up ended and its checks are green.' : `It is queued again once that is fixed or answered. To merge it as it is, queue it by hand: only a newer finding or a running follow-up takes it out again.${label}`}`);
  return `taken out of ${queue}: ${d.reason}`;
}
