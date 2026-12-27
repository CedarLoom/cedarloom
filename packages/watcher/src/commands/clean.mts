// The subcommand clean: asks the running watcher for its cleanup, or lists what the cleanup would remove.
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type Kept as Refused, PROVIDERS, type Status } from '@cedarloom/contracts/session';
import { hookFreeGit } from '@cedarloom/shared/git';
import { finished, jobsAt, lsofPaths, pruneDependencies, pruneUnlisted, quiet, retire, salvageDue, unlisted, UNLISTED_PROVIDERS, unlistedKept, walk } from '../cleanup.mts';
import { CLEAN_NOW, DIR, HOUR, lead, loader, message, readJobs, readJson, repositoryOf, SALVAGE, type Watcher, WATCHER } from '../common.mts';
import { provider } from '../starts.mts';
import { takenBy, unusedFolders, unusedHeld } from '../unused-folders.mts';
import { wakeNow } from './wake.mts';

// A row of clean --dry-run: one job folder the cleanup covers, or a folder of the state folder by its name, its age in days (since its start; for a folder no jobs.json record
// lists, since its last change), the size of its worktree (of the job folder for an unlisted one; null when not read) and what the
// cleanup would do with it, why.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: 'remove' | 'salvage' | 'prune dependencies' | 'keep'; reason: string };

// The cleanup's verdict on each job folder it covers (cleanup), changing nothing: each jobs.json job, then each job folder of
// UNLISTED_PROVIDERS that no record lists, then each folder of the state folder that no part of CedarLoom uses. A built-in provider answers through its status's and its cleanup's --dry-run; an extension session provider, whose
// cleanup may not know that flag, is not asked.
export function cleanPlan(): CleanRow[] {
  const now = Date.now(), day = 24 * HOUR;
  const size = (path: string | undefined) => { if (!path) return null; try { return walk(path).bytes; } catch { return null; } };
  const dry = (name: string, id: string) => provider(name, 'cleanup', id, '--dry-run') as Refused;
  const date = (time: number) => new Date(time).toISOString().slice(0, 10);
  let open: string[] | undefined;
  try { open = lsofPaths(); } catch { open = undefined; }
  // The verdict on dependency folders that would go.
  const pruned = (found: { bytes: number }[]): [CleanRow['verdict'], string] => {
    const folders = `${found.length} dependency folders, ${found.reduce((sum, d) => sum + d.bytes, 0)} bytes`;
    return open ? ['prune dependencies', folders] : ['keep', `${folders}, kept: no lsof to see the processes that hold them`];
  };
  const { jobs } = readJobs();
  const rows: CleanRow[] = [];
  for (const job of jobs.filter((j) => !j.continued)) {
    const row = (bytes: number | null, verdict: CleanRow['verdict'], reason: string) => rows.push({ job: job.job, repo: job.repo, pr: job.pr ?? null, age: Math.floor((now - Date.parse(job.started)) / day), bytes, verdict, reason });
    try {
      if (!PROVIDERS.includes(job.sessionProvider)) { row(null, 'keep', 'not checked: an extension session provider'); continue; }
      const { daysKept: days } = loader(job.repo);
      const s = provider(job.sessionProvider, 'status', job.job, '--dry-run') as Status;
      const bytes = size(s.worktree);
      const pr = job.pr === undefined ? null : repositoryOf(job.repo).pullRequest(job.repo, job.pr);
      const why = job.pr === undefined || job.closed ? retire(job, s.status, pr?.state ?? null, now, days) : null;
      if (why) {
        const out = dry(job.sessionProvider, job.job);
        const due = salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, now, days);
        if (out.wouldRemove) row(bytes, 'remove', why);
        else if (due && out.salvage === true) row(bytes, 'salvage', `${why}; ${out.reason}, saved to ${join(SALVAGE, job.job)} first`);
        else if (out.salvage === true && pr?.closedAt) row(bytes, 'keep', `${out.reason}; salvaged from ${date(Date.parse(pr.closedAt) + days * day)}`);
        else row(bytes, 'keep', [out.reason ?? 'refused', ...(typeof out.salvage === 'string' && pr?.closedAt ? [out.salvage] : [])].join('; '));
        continue;
      }
      const dependencies = s.worktree && finished(job, s.status) ? pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open ?? [], false).removed : [];
      if (dependencies.length) row(bytes, ...pruned(dependencies));
      else row(bytes, 'keep', pr && !job.closed ? `its pull request is ${pr.state.toLowerCase()}` : finished(job, s.status) ? `ended; it goes ${days} days after its start` : `the worker is ${s.status}`);
    } catch (e) { row(null, 'keep', `not checked: ${message(e)}`); }
  }
  const { daysKept } = loader();
  const listed = new Set(jobs.map((j) => j.job));
  const roots = PROVIDERS.map((name) => join(DIR, '..', 'session', name));
  for (const name of UNLISTED_PROVIDERS) {
    const root = join(DIR, '..', 'session', name);
    for (const { job, dir, changed, made } of unlisted(root, listed)) {
      let last = now, keep: string | undefined;
      const row = (verdict: CleanRow['verdict'], reason: string) => rows.push({ job, repo: null, pr: null, age: Math.floor((now - last) / day), bytes: size(dir), verdict, reason });
      try {
        last = changed();
        const own = made();
        if (now - last < unlistedKept(daysKept)) keep = `no jobs.json record lists it; it goes ${daysKept} days after its last change`;
        else {
          const out = dry(name, job);
          if (out.wouldRemove) { row('remove', 'no jobs.json record lists it'); continue; }
          if (out.salvage === true && quiet(own, now, daysKept, () => open)) { row('salvage', `no jobs.json record lists it; ${out.reason}, saved to ${join(SALVAGE, job)} first`); continue; }
          keep = [out.reason ?? 'refused', ...(out.salvage === true ? [`salvaged ${daysKept} days after the last change in its worktree`] : typeof out.salvage === 'string' ? [out.salvage] : [])].join('; ');
        }
        const dependencies = own ? pruneUnlisted(job, own, root, () => jobsAt(roots), listed, (id) => provider(name, 'status', id, '--dry-run') as Status, () => open ?? [], false).removed : [];
        if (dependencies.length) row(...pruned(dependencies)); else row('keep', keep);
      } catch (e) { row('keep', keep ?? `not checked: ${message(e)}`); }
    }
  }
  for (const folder of unusedFolders(join(DIR, '..'))) {
    const row = (verdict: CleanRow['verdict'], reason: string, age: number) => rows.push({ job: basename(folder), repo: null, pr: null, age, bytes: size(folder), verdict, reason });
    try {
      const why = open ? unusedHeld(folder, { now, daysKept, held: open, taken: takenBy(roots, []) })?.why ?? null : 'the open files were not read';
      row(why === null ? 'salvage' : 'keep', why ?? `no part of CedarLoom uses ${folder}; cedarloom clean moves it to ${SALVAGE}, the daily cleanup leaves it`, Math.floor((now - walk(folder).newest) / day));
    } catch (e) { row('keep', `not checked: ${message(e)}`, 0); }
  }
  return rows;
}

// clean: asks the running watcher for its daily cleanup at its next poll, which it wakes.
export function cleanNow() {
  if (!lead(readJson<Watcher | null>(WATCHER, null))) throw new Error('the watcher is not running; it cleans up when it starts');
  writeFileSync(CLEAN_NOW, '', { mode: 0o600 });
  return { cleanup: 'requested', ...wakeNow() };
}
