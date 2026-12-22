// The subcommand clean: asks the running watcher for its cleanup, or lists what the cleanup would remove.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Kept as Refused, PROVIDERS, type Status } from '@cedarloom/contracts/session';
import { hookFreeGit } from '@cedarloom/shared/git';
import { finished, lsofPaths, pruneDependencies, retire, salvageDue, unlisted, UNLISTED_PROVIDERS, unlistedKept, walk } from '../cleanup.mts';
import { CLEAN_NOW, DIR, HOUR, lead, loader, message, readJobs, readJson, repositoryOf, SALVAGE, type Watcher, WATCHER } from '../common.mts';
import { provider } from '../starts.mts';
import { wakeNow } from './wake.mts';

// A row of clean --dry-run: one job folder the cleanup covers, its age in days (since its start; for a folder no jobs.json record
// lists, since its last change), the size of its worktree (of the job folder for an unlisted one; null when not read) and what the
// cleanup would do with it, why.
type CleanRow = { job: string; repo: string | null; pr: number | null; age: number; bytes: number | null; verdict: 'remove' | 'salvage' | 'prune dependencies' | 'keep'; reason: string };

// The cleanup's verdict on each job folder it covers (cleanup), changing nothing: each jobs.json job, then each job folder of
// UNLISTED_PROVIDERS that no record lists. A built-in provider answers through its cleanup's --dry-run; an extension session provider, whose
// cleanup may not know that flag, is not asked.
export function cleanPlan(): CleanRow[] {
  const now = Date.now(), day = 24 * HOUR;
  const size = (path: string | undefined) => { if (!path) return null; try { return walk(path).bytes; } catch { return null; } };
  const dry = (name: string, id: string) => provider(name, 'cleanup', id, '--dry-run') as Refused;
  const date = (time: number) => new Date(time).toISOString().slice(0, 10);
  let open: string[] | undefined;
  try { open = lsofPaths(); } catch { open = undefined; }
  const { jobs } = readJobs();
  const rows: CleanRow[] = [];
  for (const job of jobs.filter((j) => !j.continued)) {
    const row = (bytes: number | null, verdict: CleanRow['verdict'], reason: string) => rows.push({ job: job.job, repo: job.repo, pr: job.pr ?? null, age: Math.floor((now - Date.parse(job.started)) / day), bytes, verdict, reason });
    try {
      if (!PROVIDERS.includes(job.sessionProvider)) { row(null, 'keep', 'not checked: an extension session provider'); continue; }
      const { daysKept: days } = loader(['--repo', job.repo]);
      const s = provider(job.sessionProvider, 'status', job.job) as Status;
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
      const folders = `${dependencies.length} dependency folders, ${dependencies.reduce((sum, d) => sum + d.bytes, 0)} bytes`;
      if (dependencies.length) row(bytes, open ? 'prune dependencies' : 'keep', open ? folders : `${folders}, kept: no lsof to see the processes that hold them`);
      else row(bytes, 'keep', pr && !job.closed ? `its pull request is ${pr.state.toLowerCase()}` : finished(job, s.status) ? `ended; it goes ${days} days after its start` : `the worker is ${s.status}`);
    } catch (e) { row(null, 'keep', `not checked: ${message(e)}`); }
  }
  const { daysKept } = loader([]);
  const listed = new Set(jobs.map((j) => j.job));
  for (const name of UNLISTED_PROVIDERS) {
    for (const { job, dir, changed } of unlisted(join(DIR, '..', 'session', name), listed)) {
      let last = now;
      const row = (verdict: CleanRow['verdict'], reason: string) => rows.push({ job, repo: null, pr: null, age: Math.floor((now - last) / day), bytes: size(dir), verdict, reason });
      try {
        last = changed();
        if (now - last < unlistedKept(daysKept)) { row('keep', `no jobs.json record lists it; it goes ${daysKept} days after its last change`); continue; }
        const out = dry(name, job);
        row(out.wouldRemove ? 'remove' : 'keep', out.wouldRemove ? 'no jobs.json record lists it' : out.reason ?? 'refused');
      } catch (e) { row('keep', `not checked: ${message(e)}`); }
    }
  }
  return rows;
}

// clean: asks the running watcher for its daily cleanup at its next poll, which it wakes.
export function cleanNow() {
  if (!lead(readJson<Watcher | null>(WATCHER, null))) throw new Error('the watcher is not running; it cleans up when it starts');
  writeFileSync(CLEAN_NOW, '', { mode: 0o600 });
  return { cleanup: 'requested', ...wakeNow() };
}
