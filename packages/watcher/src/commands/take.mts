// The subcommands take, handback and tell: a person takes a task from its worker, hands it back, or gives its worker a note.
import { lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { parseArgs } from 'node:util';
import { BRANCH } from '@cedarloom/config/policy';
import type { Status } from '@cedarloom/contracts/session';
import { acquireClaim, checkSummary, effectiveClaimKeys, isStage, readJournal, releaseClaim } from '@cedarloom/flow/journal';
import { escaped } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { withLock } from '@cedarloom/shared/lock';
import { sameRepo } from '@cedarloom/shared/repository';
import { byline } from '../byline.mts';
import { keysOf } from '../caps.mts';
import { cloneDir, edited, type Job, JOBS, loader, message, missingJob, readJobs, repositoryOf, watchEntries } from '../common.mts';
import { taskKeyOf } from '../queue.mts';
import { HANDBACK_LOCK, linkOf, stopForTake, TAKE_STOP_WAIT, takeClaims } from '../records/takes.mts';
import { claimRun } from '../run-journal.mts';
import { capabilitiesOf, provider } from '../starts.mts';
import { HANDBACK_USAGE, TAKE_USAGE, TELL_USAGE } from './usage.mts';

// Whether a take can stop job's worker.
const isRunning = (j: Job) => !j.closed && !j.handled && !j.stopped && !j.outOfTime && !j.waitedOut && !j.limited && !j.ended && !j.regenerate;
const noRunning = (target: string, only?: string) => new Error(`${target}: ${only === undefined ? 'no running job of the watcher works on it' : `job ${only} does not run on it`}`);

// `take <owner/repo#n|KEY-n>`: a person takes the live job of a task, its issue or pull request, from the watcher through the run journal
// (runs/<runId>/journal.jsonl under journal.jsonl.lock): take stops the job's worker (stopForTake) and hands over its worktree, and until
// its handback, or its pull request's close, the watcher holds the job's slot and its pull request or branch and does not follow up, continue or merge it (cycle).
// take refuses a task with no running job of the watcher (not handled, stopped, out of time, set aside, waiting after its usage limit,
// ended or a regenerate job) and a task taken by any of its keys (keysOf). only: the job to take and no other;
// unstopped: what its error adds where the stop fails.
export function takeCommand(target: string, only?: string, unstopped = '') {
  const key = taskKeyOf(target);
  if (!key) throw new Error(`usage: cedarloom.mts ${TAKE_USAGE}`);
  // Read before the lock, as the host may take seconds; a task without a running job is refused below.
  const { jobs: listed } = readJobs();
  const repo = listed.findLast((j) => isRunning(j) && keysOf(j, listed).includes(key))?.repo;
  const by = repo === undefined ? undefined : byline(repo);
  // Canonical JOBS -> run-journal lock order prevents a concurrent `take` from reading a pre-cancel jobs.json snapshot.
  const took = edited(JOBS, () => {
    const { jobs } = readJobs();
    const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
    const keys = [...new Set([key, ...mine.flatMap((j) => keysOf(j, jobs))])];
    const { claims, unreadable } = takeClaims();
    if (unreadable.length > 0) {
      throw new Error(`runs/${unreadable.map((u) => u.runId).join(', ')}: unreadable run journal, fix or remove it first`);
    }
    const held = keys.filter((k) => Object.hasOwn(claims, k));
    const job = mine.findLast((j) => isRunning(j) && (only === undefined || j.job === only));
    if (!job) throw noRunning(target, only);
    if (held.length) throw new Error(`${target}: already taken, as ${held.join(', ')}`);
    const ev = acquireClaim(claimRun(job.job), {
      holder: 'owner',
      taskKeys: keys,
      repo: job.repo,
      ...(job.issue !== undefined ? { issue: job.issue } : {}),
      ...(job.pr !== undefined ? { pr: job.pr } : {}),
      branch: job.branch,
      jobId: job.job,
      by,
    });
    return { job, generation: ev.generation };
  });
  // Outside jobs.json's lock: a stop takes up to 25 seconds, and the poll that reads the worker's end meanwhile skips it (takeMoved).
  let s: Status | undefined;
  try { s = stopForTake(took.job, took.generation); } catch (e) {
    throw new Error(`${target}: taking, worker ${took.job.job} not stopped: ${message(e)}; the watcher stops it at its next poll${unstopped}`);
  }
  // The session link the provider reports for a worker with its capability link (`take --open` runs its open command): the status's
  // after the stop, which drops a link the stop closed, else, where the provider no longer knows the job, the last one jobs.json kept.
  const session = linkOf(s ? s.session : took.job.session);
  return { task: key, job: took.job.job, state: 'taken', worktree: took.job.worktree ?? s?.worktree ?? null, generation: took.generation, session };
}

// The jobs of jobs.json and the open take runs whose claim names a key of the task key, by any key of its jobs (keysOf); refuses a
// task not taken, and fails closed on an unreadable run journal.
function takenRuns(target: string, key: string) {
  const { jobs } = readJobs();
  const keys = [...new Set([key, ...jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key)).flatMap((j) => keysOf(j, jobs))])];
  const { runs, unreadable } = takeClaims();
  if (unreadable.length > 0) throw new Error(`runs/${unreadable.map((u) => u.runId).join(', ')}: unreadable run journal, fix or remove it first`);
  const taken = runs.filter((r) => r.status === 'open' && r.claim.active && effectiveClaimKeys(r).some((k) => keys.includes(k)));
  if (!taken.length) throw new Error(`${target}: not taken`);
  return { jobs, runs: taken };
}

// The git of job's worktree, with its hooks and command-running config off (hookFreeGit) and pinned to the worktree and its git folder
// (GIT_DIR, GIT_WORK_TREE), as salvage's is. Refuses a worktree whose git works elsewhere by a core.worktree, a .git file or a commondir
// a worker wrote: its top folder must be the worktree, and its git folder the worktree's own .git folder or a linked worktree of the
// repository's clone (cloneDir, whose common git folder git names), whose gitdir file names the worktree back, also as a relative path.
function worktreeGit(job: Job, worktree: string) {
  if (!lstatSync(worktree).isDirectory()) throw new Error(`its worktree ${worktree} is no folder`);
  const top = realpathSync.native(worktree);
  const own = join(top, '.git');
  const git = hookFreeGit(top);
  const at = (...args: string[]) => realpathSync.native(git('rev-parse', '--path-format=absolute', ...args).trim());
  if (at('--show-toplevel') !== top) throw new Error(`its git config moves its work tree elsewhere (core.worktree)`);
  const dir = at('--git-dir'), common = at('--git-common-dir');
  const linked = () => {
    try {
      // The clone's own git names its common folder: a watch path can be a linked worktree or a subfolder of a checkout.
      const clone = realpathSync.native(hookFreeGit(cloneDir(job.repo, watchEntries(loader()).get(job.repo.toLowerCase())?.[1]))('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
      return common === clone && dirname(dir) === join(clone, 'worktrees') && realpathSync.native(resolvePath(dir, readFileSync(join(dir, 'gitdir'), 'utf8').trim())) === own;
    } catch { return false; }
  };
  if (!(dir === own && common === own) && !linked()) throw new Error(`its git folder ${dir} is neither its own .git folder nor a worktree of the repository's clone`);
  return hookFreeGit(top, undefined, undefined, { GIT_DIR: dir, GIT_WORK_TREE: top });
}

// `handback <owner/repo#n|KEY-n> [--push | --discard] [--summary <text>]`: hands a task a person took back to the watcher, which goes on from
// the job's status: releases every open claim matching its keys (claim.released, reason handback, with the summary). --push first
// pushes the worktree's head to the job's branch, never forced and without tags; --discard first checks out, detached, the head of that
// branch origin holds, ends an unfinished rebase or `git am` and removes the worktree's untracked files. Either one refuses until the
// take's stop is confirmed (taken), runs the worktree's own git (worktreeGit), and only once every fetch and push URL of its origin names the job's repository, which it then
// pushes to or fetches from by URL. Refuses a task not taken; a push or reset that fails leaves the claim.
export const handbackCommand = (args: string[]) => withLock(HANDBACK_LOCK, () => handBack(args), TAKE_STOP_WAIT);
function handBack(args: string[]) {
  const { values, positionals } = parseArgs({ args, options: { push: { type: 'boolean' }, discard: { type: 'boolean' }, stage: { type: 'string' }, summary: { type: 'string' } }, allowPositionals: true, strict: true });
  const [target = ''] = positionals;
  const key = taskKeyOf(target);
  if (!key || positionals.length !== 1 || (values.push && values.discard) || (values.stage !== undefined && !isStage(values.stage))) throw new Error(`usage: cedarloom.mts ${HANDBACK_USAGE}`);
  const stage = values.stage;
  if (values.summary !== undefined) checkSummary(values.summary);
  let moved: { branch: string; head: string } | null = null;
  // A stage, a push and a reset each wait for the worker's confirmed stop: a worker that still runs would race them.
  const held = values.push || values.discard || stage !== undefined ? takenRuns(target, key) : null;
  if (held?.runs.some((r) => r.claim.state !== 'taken')) throw new Error(`${target}: its worker's stop is not confirmed yet (taking), the watcher stops it at its next poll: nothing pushed, reset or handed back`);
  if (held && stage === 'build') {
    const job = held.jobs.findLast((j) => held.runs.some((r) => r.jobId === j.job));
    // Only a provider that reports usage limits has continue.
    if (!job?.agent || !capabilitiesOf(job.sessionProvider, job.agent).limit) throw new Error(`${target}: --stage build continues the worker, which ${job ? `its session provider ${escaped(job.sessionProvider)} cannot` : 'a job that left jobs.json cannot'}: nothing handed back`);
  }
  if (held && (values.push || values.discard)) {
    const { jobs, runs } = held;
    const job = jobs.findLast((j) => runs.some((r) => r.jobId === j.job));
    if (!job) throw new Error(`${target}: the job it took has left jobs.json, so its worktree is not known: nothing pushed or reset`);
    let worktree = job.worktree;
    if (!worktree) try { worktree = (provider(job.sessionProvider, 'status', job.job) as Status).worktree; } catch (e) { if (!missingJob(e)) throw e; }
    if (!worktree) throw new Error(`${target}: its session provider names no worktree for job ${job.job}: nothing pushed or reset`);
    if (!BRANCH.test(job.branch)) throw new Error(`${target}: the job's branch ${escaped(job.branch)} has no plain name`);
    let git: ReturnType<typeof hookFreeGit>;
    try { git = worktreeGit(job, worktree); } catch (e) { throw new Error(`${target}: ${message(e)}: nothing pushed or reset`); }
    // A worker can point the worktree's origin at another repository, or add a second URL or push URL to it.
    const urls = (push: boolean) => {
      const listed = git('remote', 'get-url', '--all', ...(push ? ['--push'] : []), 'origin').split('\n').map((l) => l.trim()).filter(Boolean);
      const wrong = listed.map((url) => repositoryOf(job.repo).parseRepository(url)).filter((named) => !sameRepo(named, job.repo));
      if (!listed.length || wrong.length) throw new Error(`${target}: a ${push ? 'push URL' : 'URL'} of the worktree's origin names ${wrong[0] ?? 'no repository'}, not ${job.repo}: nothing pushed or reset`);
      return listed;
    };
    const fetchUrl = urls(false)[0] ?? '', pushUrl = urls(true)[0] ?? '';
    if (values.push) git('-c', 'push.pushOption=', 'push', '--quiet', '--no-follow-tags', '--recurse-submodules=no', pushUrl, `HEAD:refs/heads/${job.branch}`);
    else {
      try { git('fetch', '--quiet', '--no-tags', fetchUrl, `refs/heads/${job.branch}`); } catch (e) { throw new Error(`${target}: ${job.branch} not fetched from origin, nothing reset: ${message(e)}`); }
      // The checkout ends a merge or a cherry-pick the person left unfinished, but no rebase and no `git am`.
      // Their state is removed here: git's --quit and an absolute --git-path both follow a link in its place.
      const gitDir = git('rev-parse', '--absolute-git-dir').trim();
      for (const state of ['rebase-merge', 'rebase-apply']) rmSync(join(gitDir, state), { recursive: true, force: true });
      // Detached, as the worker's start left it: no branch of the clone moves.
      git('checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD');
      git('clean', '--quiet', '-fd');
    }
    moved = { branch: job.branch, head: git('rev-parse', 'HEAD').trim() };
  }
  // Read before the lock, as the host may take seconds.
  const by = byline((held ?? takenRuns(target, key)).runs[0]!.repo);
  try {
    edited(JOBS, () => {
      const runs = takenRuns(target, key).runs;
      // A push, reset or stage was checked against the takes read before it: a take that changed since is not released.
      if (held && (runs.length !== held.runs.length || runs.some((r) => !held.runs.some((h) => h.runId === r.runId && h.claim.generation === r.claim.generation)))) throw new Error(`${target}: taken again while it was handed back: not released`);
      for (const run of runs) releaseClaim(run.runId, { holder: 'owner', generation: run.claim.generation, reason: 'handback', ...(values.summary === undefined ? {} : { summary: values.summary }), ...(stage === undefined ? {} : { stage }), by });
    });
  } catch (e) {
    if (!moved) throw e;
    const done = `${moved.branch} was already ${values.push ? 'pushed as' : 'reset to'} ${moved.head}`;
    // The watcher releases a take whose pull request closed meanwhile (releaseClosed).
    const ended = held?.runs.map((r) => readJournal(r.runId).events.at(-1)).find((l) => l?.event === 'claim.released');
    if (ended?.event === 'claim.released') throw new Error(`${target}: ${ended.reason === 'closed' ? 'its pull request merged or closed meanwhile, so the watcher ended the take' : `its take was released meanwhile${ended.reason ? ` (${ended.reason})` : ''}`}: nothing left to hand back, and ${done}`);
    throw new Error(`${message(e)}; the claim stays, though ${done}`);
  }
  return { task: key, released: true as const, ...(moved ? { [values.push ? 'pushed' : 'reset']: moved.head, branch: moved.branch } : {}) };
}

// `tell <owner/repo#n|KEY-n> --note <text> [--job <id>]`: stops the worker of a task and has the watcher continue it in its worktree with the
// user's note in its brief: a take, released at the stage build with the note as its summary. Refuses, before anything stops, a job whose
// session provider cannot continue a worker or cannot give it a note. A stop not confirmed keeps the take, as the worker may still run.
export const tellCommand = (args: string[]) => withLock(HANDBACK_LOCK, () => tell(args), TAKE_STOP_WAIT);
function tell(args: string[]) {
  const { values: { note = '', job: only }, positionals } = parseArgs({ args, options: { note: { type: 'string' }, job: { type: 'string' } }, allowPositionals: true, strict: true });
  const [target = ''] = positionals;
  const key = taskKeyOf(target);
  if (!key || positionals.length !== 1 || !note.trim()) throw new Error(`usage: cedarloom.mts ${TELL_USAGE}`);
  checkSummary(note);
  const { jobs } = readJobs();
  const job = jobs.findLast((j) => isRunning(j) && keysOf(j, jobs).includes(key) && (only === undefined || j.job === only));
  if (!job) throw noRunning(target, only);
  const caps = job.agent && capabilitiesOf(job.sessionProvider, job.agent);
  if (!caps || !caps.limit || !caps.note) throw new Error(`${target}: its session provider ${escaped(job.sessionProvider)} cannot ${caps && caps.limit ? 'give a continued worker a note' : 'continue a worker'}: nothing stopped, no note sent`);
  const { generation } = takeCommand(target, job.job, `. The note is not sent: once \`cedarloom list\` shows the task taken, send it with \`cedarloom handback ${target} --stage build --summary <text>\``);
  releaseClaim(claimRun(job.job), { holder: 'owner', generation, reason: 'tell', summary: note, stage: 'build' });
  return { task: key, job: job.job, told: true as const };
}
