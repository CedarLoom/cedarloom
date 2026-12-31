// The start of a follow-up on a pull request, its count comment, and the job that regenerates conflicted generated files.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Usage } from '@cedarloom/config/account-usage';
import type { PointStep } from '@cedarloom/config/flow';
import { BRANCH } from '@cedarloom/config/policy';
import type { RegenerateSpec } from '@cedarloom/contracts/session';
import { DEV_CONFIGS } from '@cedarloom/providers/sandbox/registry';
import { hookFreeGit } from '@cedarloom/shared/git';
import { sessionOf } from '@cedarloom/shared/order';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import type { Cause } from '@cedarloom/shared/task-record';
import type { Taken } from '../choices.mts';
import { comment, type Config, DIR, type Job, labelsOf, log, message, note, noTried, ownerLift, type Poll, type Role, syncCancelled, VERSION, writeJobs } from '../common.mts';
import { chose, defaulted } from '../ends.mts';
import { conflicted, countLine, moreOf, namedHead } from '../merge/comments.mts';
import { generatedOnly, mergeConflicts } from '../merge/conflicts.mts';
import { shadowGate } from '../merge/review-gate.mts';
import type { AnyCandidate } from '../model-servers.mts';
import { restarted } from '../records/restarts.mts';
import type { Decision, Pr } from '../records/pull-request.mts';
import { recordRedCi, redCiContext, redInput } from '../start-points.mts';
import { kindOf, markStopped, provider, startWorker } from '../starts.mts';
import { brief } from './brief.mts';
import type { CheckText, StepLog, WorkflowRun } from './failed-runs.mts';

// A count comment; a head it names is recorded first (restarted). One whose reasons take one more follow-up past the safety stop at full (moreOf) is a default taken. once: no
// later poll posts it again, so a failed post still records the default, without a link.
export const counted = (repo: string, n: number, body: string, once = false) => {
  const named = namedHead(body);
  if (named) restarted(repo, n, named);
  const why = moreOf(body);
  if (why === null) return void comment(repo, n, body);
  const taken: Taken = { repo, n, kind: 'safety stop', reason: why };
  try { defaulted(taken, () => comment(repo, n, body)); } catch (e) {
    if (once) chose(taken, null);
    throw e;
  }
};
// The run a pull request's next run continues in (startWorker): its newest job, once the watcher stopped it at its usage cap and handled
// its end; null otherwise, also once a later run started on it.
export function cappedRun<J extends Pick<Job, 'repo' | 'pr' | 'capped' | 'handled' | 'waitedOut' | 'stopped' | 'closed' | 'stuck'>>(jobs: J[], repo: string, pr: number): J | null {
  const last = jobs.findLast((j) => j.pr === pr && sameRepo(j.repo, repo));
  return (last?.capped && last.handled) || (last?.waitedOut && !last.handled && !last.stopped && !last.closed && !last.stuck) ? last : null;
}
// d.signed: the rules of the base require signed commits; d.said: the message of a conflict's merge, where the usual one breaks a rule; d.logs: the failed steps of the head's runs; d.checks: what its failed checks outside them say; d.facts: the config facts;
// d.redCi: the followUp.redCi steps, which run where checks failed (start-points.mts); d.reviewAfter: the class the review follow-up
// reviews the pull request at once green (reviewAfter), null where none does; d.reviewBots: the config's reviewBots.logins; d.noReviews: no flow of it reviews; d.causes: what made it start (records/cause.mts).
export async function startFollowUp(repo: string, clone: string, pr: Pr, d: FollowUpOf & { signed: boolean; said?: string; logs: StepLog[]; checks: CheckText[]; facts: string; risk: Risk; redCi: PointStep[]; reviewBots: string[]; reviewAfter: Risk | null; noReviews: boolean; causes: Cause[] }, room: { candidate: AnyCandidate | null; role: Role; usage?: Usage; modelServer?: string }, poll: Poll) {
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
  const red = d.failed.length ? redCiContext(d.redCi, { repo, pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, failed: d.failed, checks: d.checks, logs: d.logs }, warn) : null;
  const before = ranBefore(poll.jobs, repo, pr);
  const job = await startWorker(clone, brief({ repo, pr, ...d, sandboxed: poll.cfg.sandbox !== 'none', labels: labelsOf(repo), ...(merge ? { merge } : {}), ...(before === undefined ? {} : { before }), ...(red?.texts.length ? { context: red.texts } : {}) }), { repo, pr: pr.number, followUp: true, ...(conflicted(d.reasons) ? { conflict: true } : {}), ...(requested ? { requested: true } : {}), causes: capped?.causes ?? d.causes, branch: pr.headRefName, ...(d.resume ? { lifts: true as const } : {}), count: countLine(d), head: pr.headRefOid }, undefined, room, poll, capped, base === undefined ? undefined : { base: pr.baseRefName, commit: base });
  if (red) recordRedCi(job.job, kindOf(job), red.outputs, warn);
  // Counted once the worker runs, so a start that failed costs no attempt; a failed post is posted again next poll (cycle).
  try { countJob(job, poll.jobs); } catch (e) { log(`${repo}#${pr.number}: count comment not posted yet: ${message(e)}`, 'warn'); }
  const gate = shadowGate(repo, pr, d);
  if (gate) {
    job.roundGate = gate;
    writeJobs(poll.jobs);
  }
}
// The session providers under which a regenerate job runs in the dev container: it always runs through plain, which places its worktree
// as theirs.
const REGENERATING = ['plain', 'terminal'];
// The files whose change on the pull request could make the dev container, its Compose services or its image run something on this host
// or see more of it: no regenerate job runs in the dev container where the head changes one.
const SANDBOX = /(^|\/)(\.devcontainer(\/|\.json$|$)|\.env(\.[^/]*)?$|[^/]*compose[^/]*\.ya?ml$|Dockerfile[^/]*$|Containerfile[^/]*$)/i;
type FollowUpOf = Extract<Decision, { action: 'follow-up' }>;
// Whether the cause named alone is why f starts, with no text to answer, no resume and no capped run to continue: what a job without an
// agent may take.
const causeAlone = (repo: string, pr: Pr, f: FollowUpOf, poll: Poll) => f.reasons.length === 1 && !f.texts.length && !f.resume && !cappedRun(poll.jobs, repo, pr.number);
// The fetched tips of pr's branches, null where the head moved since this poll read it.
function tipsOf(git: (...args: string[]) => string, pr: Pr): { head: string; base: string } | null {
  if (!BRANCH.test(pr.baseRefName) || !BRANCH.test(pr.headRefName)) throw new Error('a branch has no plain name');
  git('fetch', '--quiet', 'origin', `+refs/heads/${pr.baseRefName}:refs/remotes/origin/${pr.baseRefName}`, `+refs/heads/${pr.headRefName}:refs/remotes/origin/${pr.headRefName}`);
  const tip = (branch: string) => git('rev-parse', '--verify', `refs/remotes/origin/${branch}^{commit}`).trim();
  const head = tip(pr.headRefName), base = tip(pr.baseRefName);
  return head === pr.headRefOid ? { head, base } : null;
}
// Starts the job of spec through the plain provider, mid-merge of regenerate.base where it has one, and records it; a start that fails
// throws, and so does fence, run right before the start, to hold it.
function startJob(repo: string, clone: string, pr: Pr, spec: RegenerateSpec, regenerate: NonNullable<Job['regenerate']>, cfg: Config, poll: Poll, fence: () => void): Job {
  mkdirSync(join(DIR, 'briefs'), { recursive: true, mode: 0o700 });
  const file = join(DIR, 'briefs', `${repo.replaceAll('/', '-')}-${pr.headRefName.replaceAll('/', '-')}.regenerate.json`);
  writeFileSync(file, JSON.stringify(spec), { mode: 0o600 });
  try {
    fence();
    const started = provider('plain', 'regenerate', '--repo', clone, '--branch', pr.headRefName, ...(regenerate.base === undefined ? [] : ['--merge', regenerate.base]), '--spec-file', file, ...(cfg.worktreesBesideClone ? ['--worktrees-beside-clone'] : [])) as { job: string; worktree?: unknown };
    const record: Job = { job: started.job, sessionProvider: 'plain', repo, pr: pr.number, branch: pr.headRefName, head: pr.headRefOid, started: new Date().toISOString(), version: VERSION, regenerate, ...(typeof started.worktree === 'string' && started.worktree ? { worktree: started.worktree } : {}) };
    poll.jobs.push(record);
    writeJobs(poll.jobs);
    return record;
  } finally {
    rmSync(file, { force: true });
  }
}
// A conflict follow-up whose conflicts are all in generated files (generatedOnly), started as a regenerate job through the plain
// provider in place of a worker (docs/watcher/follow-ups.md#follow-ups, Before the agent and Generated files): only where the follow-up is
// the conflict alone (causeAlone), base is the default branch and no regenerate job ran at this head and base tip. It runs the owner's
// followUp.conflictFix commands on this machine; without them the project config's followUp.conflict in the dev container, only where base
// wants no signed commits and takes the usual message (said unset), its tip holds a dev container config, the head changes no SANDBOX
// file and the session provider is plain or terminal. Returns its job, else null; it throws as startJob does.
export function startRegenerate(repo: string, clone: string, pr: Pr, f: FollowUpOf, cfg: Config, poll: Poll, defaultBranch: string, signed: boolean, said: string | undefined, fence: () => void): Job | null {
  const { conflict, conflictFix } = cfg.flow.points.followUp;
  const contained = conflict && !signed && said === undefined && REGENERATING.includes(sessionOf(poll.cfg, repo, poll.cfg.session)) ? conflict : null;
  if ((!conflictFix.length && !contained) || pr.baseRefName !== defaultBranch || !conflicted(f.reasons) || !causeAlone(repo, pr, f, poll)) return null;
  const git = hookFreeGit(clone);
  const tips = tipsOf(git, pr);
  if (!tips) return null;
  const { head, base } = tips;
  if (poll.jobs.some((j) => j.regenerate?.base === base && j.head === head && j.pr === pr.number && sameRepo(j.repo, repo))) return null;
  const conflicts = mergeConflicts(git, head, base);
  if (!generatedOnly(conflicts, cfg.generated)) return null;
  const files = conflicts.map((c) => c.file);
  const start = (spec: RegenerateSpec, here: boolean) => startJob(repo, clone, pr, spec, { base, files, count: countLine(f, [], { regenerated: files, ...(here ? { here } : {}) }) }, cfg, poll, fence);
  if (conflictFix.length) return start({ files, run: conflictFix.map((s) => s.run), input: { point: 'followUp.conflictFix', repo, pr: pr.number, head, base: pr.baseRefName, files }, message: said ?? `Merge branch '${pr.baseRefName}' into ${pr.headRefName}`, signed, head }, true);
  if (!contained) return null;
  // The config the dev container CLI reads first.
  const config = DEV_CONFIGS.find((path) => { try { git('cat-file', '-e', `${base}:${path}`); return true; } catch { return false; } });
  if (config === undefined) return null;
  const fork = git('merge-base', head, base).trim();
  if (git('diff', '--no-renames', '--name-only', '-z', fork, head).split('\0').some((path) => SANDBOX.test(path))) return null;
  return start({ files, commands: contained.steps.map((s) => s.container), gate: contained.gate.container, base: pr.baseRefName, head, config, engine: cfg.containerEngine }, false);
}
// A follow-up on red checks alone (causeAlone), not on those of a merge queue's branch, started as a job that runs the owner's
// followUp.redCiFix commands in place of a worker, once per head. text: its commit's message (BranchReads fixMessage); logs reads the failed
// steps and checks what the failed checks outside the runs say, for the commands' input. Returns its job, else null; it throws as startJob does.
export function startRedFix(repo: string, clone: string, pr: Pr, f: FollowUpOf, runs: WorkflowRun[], logs: () => StepLog[], checks: () => CheckText[], cfg: Config, poll: Poll, signed: boolean, text: string | undefined, fence: () => void): Job | null {
  const { redCiFix } = cfg.flow.points.followUp;
  if (!redCiFix.length || !f.failed.length || f.runs || text === undefined || !causeAlone(repo, pr, f, poll)) return null;
  if (poll.jobs.some((j) => j.regenerate && j.regenerate.base === undefined && j.head === pr.headRefOid && j.pr === pr.number && sameRepo(j.repo, repo))) return null;
  if (!tipsOf(hookFreeGit(clone), pr)) return null;
  const input = redInput('followUp.redCiFix', { repo, pr: pr.number, head: pr.headRefOid, base: pr.baseRefName, failed: f.failed, runs: runs.map(({ id, name }) => ({ id, name })), checks: checks(), logs: logs() });
  return startJob(repo, clone, pr, { files: [], run: redCiFix.map((s) => s.run), input, message: text, signed, head: pr.headRefOid }, { files: [], count: countLine(f, [], { regenerated: [] }) }, cfg, poll, fence);
}
// Why the job that ran before the agent on pr at its head failed (regenerateJob), for the worker's brief; undefined where none did.
const ranBefore = (jobs: Job[], repo: string, pr: Pr) => jobs.findLast((j) => j.regenerate?.why !== undefined && j.head === pr.headRefOid && j.pr === pr.number && sameRepo(j.repo, repo))?.regenerate?.why;
// Stops follow-up j of its pull request, whose log key is at, for why; its try counts no more. A stop that fails is noted.
export function stopFollowUp(poll: Poll, at: string, j: Job, why: string) {
  const what = `${j.review ? 'review ' : ''}follow-up ${j.job}`;
  try {
    const out = provider(j.sessionProvider, 'stop', j.job) as { stopped?: boolean };
    if (markStopped(j, out)) { j.moved = why; if (j.counted && j.pr !== undefined) noTried(j.repo, j.pr, j.job, j.counted); writeJobs(poll.jobs); note(poll, at, `${what} stopped: ${why}`); }
    else note(poll, `${at} ${what}`, `not stopped: its session provider did not stop it, tried again next poll`, 'warn');
  } catch (e) { note(poll, `${at} ${what}`, `not stopped: ${message(e)}`, 'warn'); }
}
// Takes off the needs-human label of the question whose reply the job got (lifts), then posts its count comment, each again next poll
// until it succeeds. The label goes only now that jobs.json holds the worker, so a failed start leaves the question open, and before the
// comment, as a label removed after it would say that the owner looked at the worker's result (watch.mts unanswered).
export function countJob(job: Job, jobs: Job[]) {
  if (job.count === undefined || job.pr === undefined) return;
  if (job.lifts) {
    ownerLift(job.repo, job.pr, 'pull request');
    delete job.lifts;
    writeJobs(jobs);
  }
  counted(job.repo, job.pr, job.count);
  job.counted = job.count;
  delete job.count;
  writeJobs(jobs);
}
