// The subcommand retry: a person has the watcher go on with a failed ticket or a stopped pull request.
import { parseArgs } from 'node:util';
import { BRANCH_SUCCESS_OUTCOMES } from '@cedarloom/config/flow';
import { checkSummary, listRuns, type RunState } from '@cedarloom/flow/journal';
import { sameRepo } from '@cedarloom/shared/repository';
import { byAgent } from '@cedarloom/shared/thread';
import { loginAt } from '../branch-rules.mts';
import { addLabel, dropLabel, HOUR, labelsOf, message, QUEUE, readJobs, readJson, repositoryOf, sameLabel, trackerOf, UNSETTLED } from '../common.mts';
import { headOf, labelTimes, texts } from '../ends.mts';
import { CONFLICT, COUNT, DEFAULT, FINDINGS, NO_TRY, OPEN, REVIEW, REVIEW_FIX, REVIEW_STOPPED, STOPPED, THREADS_LEFT } from '../merge/comments.mts';
import { entryOf, refOf } from '../queue.mts';
import { branchOf, branchStem } from '../ready.mts';
import { hasLabel, type Text } from '../records/pull-request.mts';
import { recordRetry } from '../records/retries.mts';
import { pushKept, unkept } from '../runs/end.mts';
import { endedInLoop, isFlowRun, issueHome, issuesOf } from '../runs/facts.mts';
import { labelRunOf } from '../select/issue-reads.mts';
import { labelComment, lastPost } from '../watch.mts';
import { queueCommand } from './queue.mts';
import { RETRY_USAGE } from './usage.mts';

type Asked = { target: string; fresh: boolean; note?: string };
const endedWell = (run: RunState) => (BRANCH_SUCCESS_OUTCOMES as ReadonlySet<string | null>).has(run.outcome);

// `retry <owner/repo#n|KEY-n> [--fresh] [--note <text>]`: an issue whose newest flow run failed starts again, on the commits that run kept, which
// it pushes to the run's branch as the watcher pushes a run's (pushKept), or with --fresh on a new branch; a pull request the watcher
// stopped repairing gets one more follow-up. The note goes to the next worker that builds or repairs it. An issue with an open pull
// request, as its run's or by a closing line, stands for that one. Everything else that holds a start or a merge still does.
export function retryCommand(args: string[]) {
  const { values: { note, fresh = false }, positionals } = parseArgs({ args, options: { note: { type: 'string' }, fresh: { type: 'boolean' } }, allowPositionals: true, strict: true });
  const [target = ''] = positionals, entry = entryOf(target);
  if (!entry || positionals.length !== 1 || (note !== undefined && !note.trim())) throw new Error(`usage: cedarloom.mts ${RETRY_USAGE}`);
  if (note !== undefined) checkSummary(note);
  const asked: Asked = { target, fresh, ...(note === undefined ? {} : { note }) }, { tracker, n } = entry;
  const run = listRuns({ only: isFlowRun }).runs.filter((r) => sameRepo(issueHome(r), tracker) && issuesOf(r).includes(n)).sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? '')).at(-1);
  const pull = run === undefined ? null : openPull(run, n);
  if (run !== undefined && pull === null && !(run.status === 'ended' && endedWell(run))) return retryIssue(run, n, asked);
  if (entry.key && pull === null) throw new Error(`${target}: no flow run of it failed, so there is nothing to retry`);
  return retryPull(run?.repo ?? tracker, pull ?? n, asked);
}

// The open pull request of issue n, which run worked on: the run's own, else one of the repository itself that closes the issue.
function openPull(run: RunState, n: number): number | null {
  if (run.pr !== null && run.repo !== null && repositoryOf(run.repo).pullRequest(run.repo, run.pr).state === 'OPEN') return run.pr;
  return run.tracker === null ? trackerOf(issueHome(run)).closing(issueHome(run), n)?.closedBy.find((p) => p.state === 'OPEN' && !p.isCrossRepository)?.number ?? null : null;
}

function retryIssue(run: RunState, n: number, { target, fresh, note }: Asked) {
  const repo = run.repo ?? '', home = issueHome(run), names = labelsOf(repo);
  const refuse = (why: string) => new Error(`${target}: ${why}`);
  if (run.status !== 'ended') throw refuse(`flow run ${run.runId} still works on it: \`cedarloom cancel ${target}\` ends it`);
  if (run.trigger !== null) throw refuse(`the trigger ${run.trigger} started flow run ${run.runId}, and only that trigger starts it again`);
  // Its end still to come would take the labels set here, or lacks commits it did not keep yet.
  if (Object.hasOwn(readJson<Record<string, string>>(UNSETTLED, {}), run.runId) || unkept(run.runId)) throw refuse(`the watcher still ends flow run ${run.runId}: try again after its next poll`);
  if (run.batch !== null && !fresh) throw refuse(`flow run ${run.runId} worked on several issues at once, so its commits are not of this one alone: start it without them with --fresh`);
  const item = trackerOf(home).read(home, n, true), labels = item.labels.map((l) => l.name);
  if (item.pullRequest || item.state !== 'OPEN') throw refuse('it is no open issue');
  const holds = [names.session, names.deferred].find((name) => labels.some((l) => sameLabel(l, name)));
  if (holds) throw refuse(`it has ${holds}, which holds its start`);
  // A refine or shape run works on a branch of its role, commits nothing, and starts by its own label.
  const role = labelRunOf(run.branch, n);
  let branch: string | undefined, pushed: ReturnType<typeof pushKept> = null;
  if (role === null && fresh) branch = freeBranch(repo, branchOf(branchStem(run.tracker === null ? null : home, n), item.title, labels));
  else if (role === null) {
    try { pushed = pushKept(run); } catch (e) { throw refuse(message(e)); }
    branch = run.branch ?? undefined;
  }
  const goesOn = !fresh && branch !== undefined && (pushed !== null || headOf({ repo, branch }) !== null);
  recordRetry(home, n, { ...(branch === undefined ? {} : { branch }), ...(note === undefined ? {} : { note }) });
  // needs-human goes last: it holds the start until all else is done, so a call that fails can run again.
  const ref = refOf(home, n, run.key);
  if (run.queued || run.tracker !== null) {
    if (!readJson<string[]>(QUEUE, []).some((e) => e.toLowerCase() === ref.toLowerCase())) queueCommand(['add', ref]);
  } else addLabel(home, n, 'issue', names[role ?? 'ready']);
  dropLabel(home, n, 'issue', names.needsHuman);
  return { task: ref, run: run.runId, from: goesOn ? 'commits' as const : 'start' as const, ...(branch === undefined ? {} : { branch }), ...(pushed?.beside.length ? { beside: pushed.beside } : {}) };
}
// name, or where origin has a branch of that name, whose commits a run on it would go on from, the first of name-2, name-3 and so on it lacks.
function freeBranch(repo: string, name: string): string {
  for (let i = 1; ; i++) {
    const branch = i === 1 ? name : `${name}-${i}`;
    if (headOf({ repo, branch }) === null) return branch;
  }
}

// The watcher's comments that ask the owner nothing.
const QUIET = [`${CONFLICT} `, `${REVIEW} `, `${REVIEW_FIX} `, `${FINDINGS} `, NO_TRY, DEFAULT];
function retryPull(repo: string, n: number, { target, fresh, note }: Asked) {
  const refuse = (why: string) => new Error(`${target}: ${why}`);
  let pr: ReturnType<ReturnType<typeof repositoryOf>['pullRequest']>;
  try { pr = repositoryOf(repo).pullRequest(repo, n); } catch (e) { throw refuse(`no flow run of it failed, and pull request ${repo}#${n} was not read: ${message(e)}`); }
  if (pr.state !== 'OPEN') throw refuse(`pull request #${n} is ${pr.state.toLowerCase()}`);
  if (fresh) throw refuse(`its pull request #${n} is open, and --fresh starts an issue without one: close it first, or retry it without --fresh`);
  const job = readJobs().jobs.find((j) => sameRepo(j.repo, repo) && j.pr === n && !j.handled && !j.closed);
  if (job) throw refuse(`worker ${job.job} still works on pull request #${n}`);
  const all = texts(repo, n), self = loginAt(repo, {}), { needsHuman } = labelsOf(repo), on = hasLabel(pr, needsHuman);
  const other = stopOf(repo, pr, all, self, on);
  if (other !== null) throw refuse(other);
  const after = all.map((t) => t.at).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? pr.createdAt;
  recordRetry(repo, n, { after, ...(note === undefined ? {} : { note }) });
  if (on) try { dropLabel(repo, n, 'pull request', needsHuman); } catch (e) { throw refuse(`the retry is recorded, and starts once you remove ${needsHuman} from pull request #${n}, which failed: ${message(e)}`); }
  return { task: `${repo}#${n}`, pr: n };
}
// Why the watcher's repairs of pr did not stop there for the owner to retry, or null where they did: its needs-human (on) is of the newest
// comment that asks the owner something, a stop's, or of its flow run's end at this head; without the label, it was left open so.
function stopOf(repo: string, pr: { number: number; headRefOid: string }, all: Text[], self: string, on: boolean): string | null {
  const { needsHuman } = labelsOf(repo);
  const left = listRuns({ only: isFlowRun }).runs.filter((r) => sameRepo(r.repo, repo) && r.pr === pr.number).sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? '')).at(-1);
  const ended = left?.status === 'ended' && left.prHead === pr.headRefOid && !endedWell(left) && (endedInLoop(left) || left.outcome === 'escalated' || left.outcome === 'failed') ? Date.parse(left.endedAt ?? '') : NaN;
  if (!on) return !Number.isNaN(ended) || lastPost(all, self, `${OPEN} ${pr.headRefOid}:`) ? null : `the watcher has not stopped its follow-ups on pull request #${pr.number}`;
  const asks = lastPost(all.filter((t) => !(t.author?.toLowerCase() === self.toLowerCase() && byAgent(t.body) && (COUNT.test(t.body) || QUIET.some((q) => t.body.startsWith(q))))), self, '');
  const last = labelTimes(repo, pr.number), needsOwner = { labelled: last('labeled', needsHuman), unlabelled: last('unlabeled', needsHuman) };
  if (asks && [STOPPED, REVIEW_STOPPED, THREADS_LEFT].some((heading) => labelComment([asks], self, needsOwner, heading))) return null;
  // The host dates the label and this machine the run's end.
  const near = (at: number) => Math.abs(at - ended) < HOUR / 4;
  if (near(Date.parse(needsOwner.labelled ?? '')) && !(asks && Date.parse(asks.at) > ended)) return null;
  return `${needsHuman} on pull request #${pr.number} is not for its stopped repairs${asks ? `, see ${asks.url}` : ''}: settle that and remove the label yourself`;
}
