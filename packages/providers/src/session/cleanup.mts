// Stops, pauses, resumes and cleans up a plain job, with the removal (removeJob) the terminal provider shares.
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { requireProgram, running, startTime } from '@cedarloom/shared/lock';
import { groupAlive, othersInGroup, signalGroup, stopGroup } from '@cedarloom/shared/process-group';
import { sandbox } from '../sandbox/registry.mts';
import { removeAppToken } from '../sandbox/srt.mts';
import { createdSince, engine, firstLine, jobContainers, removeContainers, stopContainers } from './containers.mts';
import { JOB_ID, readJob } from './process.mts';
import { decide, type Mode } from './salvage.mts';
import { endLeft, jobsDir, type Job } from './status.mts';
import { otherHolder } from './worker.mts';
import { cloned, dropWorktree, foreignGit, gitFolder, placed } from './worktree.mts';

export function stop(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  // A runner killed before its own cleanup leaves its App token in the job folder: it goes here too. A container a stop before left
  // running is stopped again: the runner's end does not end it.
  // A runner that ended without a result left the processes its CLI started in its group (endLingering runs after a result only). With no
  // process at the runner's pid, which is never reused while its group lives, a group still alive is the worker's: stopped as well.
  if (!running(job) && !(startTime(job.pid, { excludeExited: true }) === null && othersInGroup(job.pid))) {
    removeAppToken(join(jobsDir(), id));
    endLeft(id, job);
    return { job: id, stopped: false, reason: 'the worker is not running', ...containersOf(job) };
  }
  // Resume a paused group first so SIGTERM reaches it immediately instead of waiting for SIGKILL.
  signalGroup(job.pid, 'SIGCONT');
  signalGroup(job.pid, 'SIGTERM');
  // Ten seconds for the worker and every process it started in its group, then SIGKILL for what ignores SIGTERM.
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && groupAlive(job.pid); i++) Atomics.wait(wait, 0, 0, 500);
  signalGroup(job.pid, 'SIGKILL');
  // A runner the kill ended before its cleanup leaves its App token: a killed runner writes no more.
  removeAppToken(join(jobsDir(), id));
  endLeft(id, job);
  return { job: id, stopped: true, ...containersOf(job) };
}
// The CLI of a container sandbox runs in its container, which no signal to the group reaches; the engine stops no paused container.
// Stops the containers of job's sandbox, if any. An engine not on PATH reads none: its containers count as kept, unread.
function containersOf(job: Job) {
  const box = engineOf(job);
  if (!box) return {};
  try { requireProgram(box); } catch { return { containers: { stopped: [], kept: [`${box} not found on PATH: its containers not read`] } }; }
  const found = jobContainers([job.worktree], [box]);
  // A running container refuses unpause, and a paused one the engine keeps paused shows in stopContainers' kept lines.
  for (const c of found.containers.filter((c) => c.running)) { try { engine(c.engine, ['unpause', c.id]); } catch { /* not paused */ } }
  return { containers: stopContainers(found) };
}

// The engine of the container a worker job's sandbox runs it in (container.mts), if any.
const engineOf = (job: Job) => ('sandbox' in job ? sandbox(job.sandbox).engine : undefined);
// Pauses or unpauses the running containers of a container sandbox's job, as its group gets SIGSTOP or SIGCONT: a line for each one
// the engine refuses.
function pauseContainers(job: Job, command: 'pause' | 'unpause') {
  const box = engineOf(job);
  if (!box) return {};
  const found = jobContainers([job.worktree], [box]);
  const kept = [...found.kept];
  for (const c of found.containers.filter((c) => c.running)) { try { engine(c.engine, [command, c.id]); } catch (e) { kept.push(`${c.name} not ${command}d: ${firstLine(e)}`); } }
  return kept.length ? { kept } : {};
}

// Throws, and the whole group goes on, when a process in it keeps running: one of another user, as a command under sudo, takes no signal of
// this one. A group stopped in part would read as paused while that process works on, so the caller tries again, the watcher at its next poll.
export function pause(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!running(job) || !stopGroup(job.pid)) return { job: id, paused: false, reason: 'the worker is not running' };
  // The runner of a job with a GitHub App token, the group's leader, goes on alone: it only waits for the CLI and renews the token, which
  // is then fresh when the worker resumes. A runner that ended meanwhile (ESRCH) leaves nothing to renew.
  if ('app' in job && job.app) try { process.kill(job.pid, 'SIGCONT'); } catch { /* ended */ }
  return { job: id, paused: true, ...pauseContainers(job, 'pause') };
}

export function resume(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!running(job) || !signalGroup(job.pid, 'SIGCONT')) return { job: id, resumed: false, reason: 'the worker is not running' };
  return { job: id, resumed: true, ...pauseContainers(job, 'unpause') };
}

// The job folders of every session provider, as slots beside a clone (<clone>.worktrees) serve them all: each provider's folder beside root.
const providerRoots = (root: string) => readdirSync(dirname(root), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(dirname(root), entry.name));
// Whether a start that has no job.json yet may have made worktree, in a slot this job had: both are less than an hour old. A start
// writes its job.json last, after its checks.
function starting(root: string, worktree: string) {
  const recent = (path: string) => { const st = lstatSync(path, { throwIfNoEntry: false }); return st !== undefined && Date.now() - (st.birthtimeMs || st.ctimeMs) < 3_600_000; };
  return recent(worktree) && providerRoots(root).some((dir) => readdirSync(dir).some((name) => JOB_ID.test(name) && recent(join(dir, name)) && !existsSync(join(dir, name, 'job.json'))));
}

// Removes the worktree, the folder, what its sandbox keeps outside it, the containers and the images built for them of a job whose
// worker no longer runs, or refuses a worktree with an unfinished git operation, uncommitted changes, untracked files or commits no
// origin branch holds (salvage.mts held):
// with mode.salvage it saves such work there first and removes it then. A dry run (mode.dryRun) only answers what it would do.
// A sandboxed job's clone of its own goes as a folder after the same checks. Its git folder is the worker's: one that is no real folder
// <worktree>/.git, whose work tree or common git folder is elsewhere (core.worktree, commondir), or that has an alternates file keeps
// the job, as the checks and the salvage would read that place. A worktree its caller made (given) stays as it is, unchecked, and takes no
// salvage. So does one that is no real folder or not where a start makes one (placed), as a link leads to another one, one a start may
// have just made, and one that is missing outside these places or with its clone, as a volume may not be mounted or a folder moved.
export function removeJob(root: string, id: string, job: { repo: string; worktree: string; gitDir: string; branch: string; sandbox?: string; given?: string }, mode: Mode = {}) {
  // A slot is reused, and a continue whose old folder stayed leaves a second job.json for its worktree: the worktree is that job's.
  const holder = providerRoots(root).map((dir) => otherHolder(dir, id, job.worktree)).find((found) => found !== undefined);
  // What the sandbox keeps outside the job folder. A sandbox name no provider has, or a failed removal, is reported in left, and the
  // job folder with its signing key goes all the same.
  const dropBox = () => {
    if (!job.sandbox) return {};
    try { sandbox(job.sandbox).remove?.(join(root, id)); return {}; } catch (e) { return { left: (e as Error).message }; }
  };
  if (job.given && mode.salvage !== undefined) return { job: id, removed: false as const, reason: 'its worktree is its caller\'s, which cleanup keeps: nothing to salvage' };
  if (holder) {
    const worktree = `kept: job ${holder} holds it`;
    if (mode.dryRun) return { job: id, removed: false as const, dryRun: true as const, wouldRemove: true as const, worktree };
    const left = dropBox();
    rmSync(join(root, id), { recursive: true, force: true });
    return { job: id, removed: true, worktree, ...left };
  }
  if (job.given) {
    const worktree = 'kept: its caller\'s';
    if (mode.dryRun) return { job: id, removed: false as const, dryRun: true as const, wouldRemove: true as const, worktree };
    const containers = createdSince(jobContainers([job.worktree], undefined, () => id), job.given);
    const left = dropBox();
    rmSync(join(root, id), { recursive: true, force: true });
    return { job: id, removed: true, worktree, containers: removeContainers(containers), ...left };
  }
  const at = lstatSync(job.worktree, { throwIfNoEntry: false });
  const place = placed(root, id, job);
  const refused = !at ? (place === 'state' || (place === 'clone' && existsSync(job.repo)) ? null : `its worktree ${job.worktree} is not there, and neither is its clone or it is not where a start makes one: a volume may not be mounted, or a folder moved; remove ${join(root, id)} by hand if it is gone`)
    : !at.isDirectory() ? 'its worktree is no folder: a link or a file is in its place'
    : !place ? `its worktree ${job.worktree} is not where a start makes one: a link on the way may lead to another folder`
    : starting(root, job.worktree) ? 'a job that is starting may have made its worktree'
    : cloned(job) ? foreignGit(job.worktree) : null;
  if (refused) return { job: id, removed: false as const, reason: refused, ...(mode.dryRun ? { dryRun: true as const } : {}) };
  const named = typeof job.gitDir === 'string' && isAbsolute(job.gitDir);
  const checkout = named || !at ? job : { ...job, gitDir: gitFolder(job) };
  // Git says first whether the folder stays: a container engine takes long to answer and is asked for no folder that does.
  if (!mode.dryRun) {
    const first = decide(id, checkout, mode, true);
    if ('out' in first) return first.out;
  }
  // Read before the checks, so the removal follows them at once; a dry run removes none.
  const containers = mode.dryRun ? { containers: [], kept: [] } : jobContainers([job.worktree], undefined, () => id);
  const go = decide(id, checkout, mode);
  if ('out' in go) return go.out;
  dropWorktree(job.repo, job.worktree, cloned(job), at !== undefined);
  const left = dropBox();
  rmSync(join(root, id), { recursive: true, force: true });
  return { job: id, removed: true, ...(go.salvaged ? { salvaged: go.salvaged } : {}), containers: removeContainers(containers), ...left };
}

export function cleanup(id: string, mode: Mode) {
  const job = readJob<Job>(jobsDir(), id);
  if (running(job)) return { job: id, removed: false, reason: 'the worker is running; stop it first' };
  if (!mode.dryRun) endLeft(id, job);
  return removeJob(jobsDir(), id, job, mode);
}
