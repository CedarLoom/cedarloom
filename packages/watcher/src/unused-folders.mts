// The folders of CedarLoom's state folder that no part of this version uses (docs/watcher/scheduled.md#daily-cleanup): which they are,
// what holds one, and its move to the salvage.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, utimesSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { workerTools } from '@cedarloom/providers/session/registry';
import { running } from '@cedarloom/shared/lock';
import { usedInState, userFolder } from '@cedarloom/shared/state';
import { inside, jobsAt, quiet, stderr, unlisted, unlistedKept, walk } from './cleanup.mts';
import type { Cleaned } from './common.mts';
const { removeJob } = workerTools;

type Job = Parameters<typeof removeJob>[2] & { pid?: unknown; started?: unknown };
// What a check of an unused folder reads besides it: the paths processes hold (held), and whether another job may use a worktree (taken).
type Reads = { now: number; daysKept: number; held: string[]; taken: (worktree: string) => boolean };
// person: no later cleanup gets further on its own.
type Stays = { why: string; person: boolean };

// The folder of the mishap log that the user config names (monitor.folder), which can lie in the state folder under any name.
function mishaps(): string[] {
  const file = join(userFolder(), 'cedarloom.json');
  if (!existsSync(file)) return [];
  const folder: unknown = JSON.parse(readFileSync(file, 'utf8'))?.monitor?.folder;
  return typeof folder !== 'string' || !isAbsolute(folder) ? [] : existsSync(folder) ? [folder, realpathSync.native(folder)] : [folder];
}

// The folders in state, CedarLoom's state folder, that no part of this version uses; a link is none. It throws where the user config cannot be read.
export function unusedFolders(state: string): string[] {
  const used = mishaps();
  return readdirSync(state, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !usedInState(entry.name)).map((entry) => join(state, entry.name))
    .filter((path) => !used.some((folder) => inside(folder, path) || inside(folder, realpathSync.native(path))));
}

// Whether another job may use worktree: one of the job folders under roots, one of them that cannot be read, or one of worktrees.
export const takenBy = (roots: string[], worktrees: string[]) => (worktree: string) => {
  const { jobsOf, unread } = jobsAt(roots);
  return unread.length > 0 || jobsOf(worktree).length > 0 || worktrees.includes(worktree);
};

// The job folders in folder whose job.json names a worktree the job made, while it exists. One without a readable job.json is a folder as any other.
const jobsIn = (folder: string) => unlisted(folder, new Set()).flatMap(({ job: id, dir, made }) => {
  try { const own = made(); return own ? [{ id, own, job: JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8')) as Job }] : []; } catch { return []; }
});

const REPOSITORY: Stays = { why: 'it holds a git repository; move or remove that by hand', person: true };
// Whether dir holds a git repository or linked worktree outside the folders of apart.
const repository = (dir: string, apart: Set<string>): boolean => readdirSync(dir, { withFileTypes: true })
  .some((entry) => entry.name === '.git' || (entry.isDirectory() && !apart.has(join(dir, entry.name)) && repository(join(dir, entry.name), apart)));

// Why an unused folder of the state folder stays, or null. For now: a process holds a path in it, something in it changed in the last
// daysKept days (unlistedKept), as another program or version can still use it, or the same of the worktree of a job folder in it.
// Until a person acts: a git repository in it, whose worktrees a move would break, or a job the provider's cleanup refuses.
export function unusedHeld(folder: string, { now, daysKept, held, taken }: Reads): Stays | null {
  const top = realpathSync(folder), later = (why: string) => ({ why, person: false });
  if (held.some((path) => inside(path, top))) return later('a process uses it');
  if (now - walk(folder).newest < unlistedKept(daysKept)) return later(`something changed in it in the last ${daysKept} days`);
  const jobs = jobsIn(folder);
  if (repository(top, new Set(jobs.map(({ own }) => realpathSync(own.worktree))))) return REPOSITORY;
  for (const { id, own, job } of jobs) {
    if (typeof job.pid === 'number' && typeof job.started === 'string' && running({ pid: job.pid, started: job.started })) return later(`the worker of its job ${id} runs`);
    if (taken(own.worktree)) return later(`another job may use the worktree of its job ${id}`);
    if (!quiet(own, now, daysKept, () => held)) return later(`the worktree of its job ${id} is in use or changed in the last ${daysKept} days`);
    const out = removeJob(folder, id, job, { dryRun: true });
    if (out.worktree !== undefined) return { why: `the worktree of its job ${id} is ${out.worktree}`, person: true };
    if (!out.wouldRemove && out.salvage !== true) return { why: `its job ${id} stays: ${out.salvage ?? out.reason}`, person: true };
  }
  return null;
}

// Takes folder, an unused one, out of the state folder unless something holds it (unusedHeld): the worktree a job folder in it made goes
// as an unlisted job's does (removeJob, its unsaved work saved in salvage), and the rest moves whole to salvage, as nothing here knows
// what it is. Returns the new place or why it stays, and each job whose worktree went.
export function retireUnused(folder: string, salvage: string, reads: Reads): { jobs: { id: string; out: Cleaned }[] } & ({ moved: string } | Stays) {
  const jobs: { id: string; out: Cleaned }[] = [];
  const stays = unusedHeld(folder, reads);
  if (stays) return { jobs, ...stays };
  for (const { id, job } of jobsIn(folder)) {
    // A salvage that refuses throws.
    try {
      const out = removeJob(folder, id, job, { salvage: join(salvage, id) });
      if (!out.removed) return { jobs, why: `its job ${id} stays: ${out.reason}`, person: true };
      jobs.push({ id, out });
    } catch (e) { return { jobs, why: `its job ${id} stays: ${stderr(e)}`, person: true }; }
  }
  // Whatever kept a worktree there meanwhile.
  if (walk(folder).git) return { jobs, ...REPOSITORY };
  mkdirSync(salvage, { recursive: true, mode: 0o700 });
  const place = join(salvage, `unused-${basename(folder)}`);
  let moved = place;
  for (let n = 2; lstatSync(moved, { throwIfNoEntry: false }); n++) moved = `${place}-${n}`;
  // Its logDays in the salvage (retain) count from now, not from its last change.
  utimesSync(folder, new Date(), new Date());
  renameSync(folder, moved);
  return { jobs, moved };
}
