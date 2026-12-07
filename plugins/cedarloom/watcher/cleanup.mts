// The watcher's daily cleanup (docs/watcher.md#daily-cleanup), without gh or the adapter: which ended worker goes, which local branch
// of a merged pull request goes, and when the next run is due. It never deletes work that only this machine holds.
type Git = (...args: string[]) => string;
type Merged = { number: number; headRefOid: string };

const DAY = 86_400_000;
const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;

// Why the worker of job goes now, or null to keep it. Only an ended worker whose end the watcher has dealt with (its question and
// count comment posted) goes: once its pull request is merged or closed, or daysKept days after it started. state: its pull
// request's state, null without one.
export function retire(job: { started: string; handled?: boolean; count?: string }, status: string, state: string | null, now: number, daysKept: number): string | null {
  if (!['done', 'failed', 'stopped'].includes(status) || !job.handled || job.count !== undefined) return null;
  if (state === 'MERGED' || state === 'CLOSED') return `its pull request is ${state.toLowerCase()}`;
  const age = now - Date.parse(job.started);
  return age >= daysKept * DAY ? `ended, started ${Math.floor(age / DAY)} days ago` : null;
}

// Deletes each local branch other than base whose tip is in the head of a merged pull request of this repository (mergedOf), unless a
// worktree has it checked out. GitHub keeps that head after the branch is deleted, so the branch holds nothing only this clone has.
// A branch with commits past that head (a long-lived branch merged once, a reused name) stays. Returns what went and what stayed, why.
export function cleanBranches(git: Git, base: string, mergedOf: (branch: string) => Merged[]) {
  const held = new Set(git('worktree', 'list', '--porcelain', '-z').split('\0').filter((l) => l.startsWith('branch refs/heads/')).map((l) => l.slice('branch refs/heads/'.length)));
  const deleted: string[] = [], kept: { branch: string; why: string }[] = [];
  for (const line of git('for-each-ref', '--format=%(refname:lstrip=2)%00%(objectname)%00%(symref)', 'refs/heads').split('\n').filter(Boolean)) {
    const [branch = '', oid = '', symref = ''] = line.split('\0');
    if (branch === base || symref || !BRANCH.test(branch)) continue;
    try {
      const prs = mergedOf(branch);
      if (!prs.length) continue;
      if (held.has(branch)) { kept.push({ branch, why: 'a worktree has it checked out' }); continue; }
      // is-ancestor fails for a head this clone does not have, which keeps the branch too.
      const contained = prs.some((pr) => { try { git('merge-base', '--is-ancestor', oid, pr.headRefOid); return true; } catch { return false; } });
      if (!contained) { kept.push({ branch, why: 'it holds commits that its merged pull request\'s head does not, or this clone lacks that head' }); continue; }
      // branch -D refuses a branch a worktree, rebase or bisect uses; -D, as a squash merge leaves it unmerged for git.
      const out = git('branch', '-D', '--', branch);
      // git ends its line with the commit it removed, `(was <abbreviated commit>).`: a commit made since the check is named to restore.
      const was = /(\S+)\)\.?$/m.exec(out)?.[1] ?? '';
      deleted.push(/^[0-9a-f]{4,}$/.test(was) && oid.startsWith(was) ? branch : `${branch}, which held ${was} when deleted, not the checked ${oid}: restore it with git branch ${branch} ${was}`);
    } catch (e) {
      kept.push({ branch, why: `not checked: ${String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0]}` });
    }
  }
  return { deleted, kept };
}

// The first time of day time (HH:MM, local) after last (ms).
export function nextCleanup(last: number, time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const next = new Date(last);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= last) next.setDate(next.getDate() + 1);
  return next.getTime();
}
