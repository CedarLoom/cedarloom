// The watcher's daily cleanup (docs/watcher.md#daily-cleanup), without gh or the adapter: which ended worker goes, which local branch
// of a merged pull request goes, which job folder no jobs.json record lists, which dependency folders of a kept worker and which old
// session scratch folders go, and when the next run is due. It never deletes work that only this machine holds.
import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, sep } from 'node:path';

type Git = (...args: string[]) => string;
type Merged = { number: number; headRefOid: string };
type Removal = { path: string; bytes: number };
type Failure = { path: string; why: string };

const DAY = 86_400_000;
const HOUR = 3_600_000;
const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;
const DEPENDENCIES = new Set(['node_modules', '.venv', 'dist', 'build', '.turbo']);
// The job ids the adapters give and Claude Code's session ids: a job or session folder's name.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// An ended worker whose end the watcher has dealt with: its question and count comment posted.
const finished = (job: { handled?: boolean; count?: string }, status: string) => ['done', 'failed', 'stopped'].includes(status) && job.handled === true && job.count === undefined;
const inside = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);
const reason = (e: unknown) => String((e as Error).message).split('\n')[0] ?? '';

// The newest change below path, path included (mtime or ctime, as an extract keeps old mtimes), its disk use and whether a .git is
// inside. It never follows a link.
export function walk(path: string): { newest: number; bytes: number; git: boolean } {
  const st = lstatSync(path);
  const out = { newest: Math.max(st.mtimeMs, st.ctimeMs), bytes: st.blocks * 512, git: false };
  if (!st.isDirectory()) return out;
  for (const name of readdirSync(path)) {
    const inner = walk(join(path, name));
    out.newest = Math.max(out.newest, inner.newest);
    out.bytes += inner.bytes;
    out.git ||= name === '.git' || inner.git;
  }
  return out;
}

// Why the worker of job goes now, or null to keep it. Only a finished worker goes: once its pull request is merged or closed, or
// daysKept days after it started. state: its pull request's state, null without one.
export function retire(job: { started: string; handled?: boolean; count?: string }, status: string, state: string | null, now: number, daysKept: number): string | null {
  if (!finished(job, status)) return null;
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

// Removes the dependency folders (DEPENDENCIES) of a finished worker the cleanup keeps, once nothing in its worktree changed for 24
// hours and no process holds a path in it (held). Only a folder git ignores, reached through no link, that holds no .git, goes.
// worktree: the one its runtime's status names, which must be a linked worktree whose top it is, never the user's own clone; git
// runs in it.
export function pruneDependencies(job: { handled?: boolean; count?: string }, status: string, worktree: string, git: Git, held: string[], now: number) {
  const removed: Removal[] = [], failed: Failure[] = [];
  if (!finished(job, status)) return { removed, failed };
  if (!isAbsolute(worktree)) throw new Error(`${worktree} is no absolute path`);
  if (!existsSync(worktree)) return { removed, failed };
  if (!lstatSync(worktree).isDirectory()) throw new Error(`${worktree} is no folder`);
  const top = realpathSync(worktree);
  if (git('rev-parse', '--show-toplevel').trim() !== top || git('rev-parse', '--absolute-git-dir') === git('rev-parse', '--path-format=absolute', '--git-common-dir')) throw new Error(`${worktree} is no linked worktree's top`);
  if (held.some((path) => inside(path, top)) || now - walk(top).newest < DAY) return { removed, failed };
  // Ignored folders whole, each with a trailing slash; a folder that holds a tracked file is not one, a link has no slash.
  for (const entry of git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory').split('\0')) {
    if (!entry.endsWith('/') || !DEPENDENCIES.has(basename(entry))) continue;
    const path = join(top, entry.slice(0, -1));
    try {
      if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) continue;
      // --directory also lists a folder that only holds ignored files.
      try { git('check-ignore', '-q', '--', entry); } catch { continue; }
      const { bytes, git: repository } = walk(path);
      if (repository) continue;
      rmSync(path, { recursive: true });
      removed.push({ path, bytes });
    } catch (e) { failed.push({ path, why: reason(e) }); }
  }
  return { removed, failed };
}

// Removes each Claude Code session scratch folder root/<project>/<session>/ once nothing in it changed for 3 days, no process holds
// a path in it (held), no live session of configDirs names it and its transcript <configDir>/projects/*/<session>.jsonl did not
// change for 3 days; a transcript Claude Code already deleted counts as unchanged. root must be this user's own folder.
export function sweepSessions(root: string, configDirs: string[], held: string[], now: number) {
  const removed: Removal[] = [], failed: Failure[] = [];
  if (!existsSync(root)) return { removed, failed };
  const st = lstatSync(root);
  if (!st.isDirectory() || st.uid !== process.getuid?.()) throw new Error(`${root} is no folder of this user`);
  const top = realpathSync(root);
  const listed = (dir: string) => { try { return readdirSync(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; } };
  const projects = configDirs.flatMap((dir) => listed(join(dir, 'projects')).map((name) => join(dir, 'projects', name)));
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
  // Claude Code's <configDir>/sessions/<pid>.json of each open session; a pid taken over by another process only keeps more.
  const live = new Set(configDirs.flatMap((dir) => listed(join(dir, 'sessions')).filter((name) => name.endsWith('.json')).map((name) => {
    const record = JSON.parse(readFileSync(join(dir, 'sessions', name), 'utf8')) as { pid?: unknown; sessionId?: unknown };
    return typeof record.pid === 'number' && typeof record.sessionId === 'string' && alive(record.pid) ? record.sessionId : '';
  })));
  const changed = (file: string) => { try { const s = statSync(file); return Math.max(s.mtimeMs, s.ctimeMs); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0; throw e; } };
  // A directory entry of a link is no directory.
  for (const project of readdirSync(top, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const session of listed(join(top, project.name)).filter((name) => ID.test(name))) {
      const path = join(top, project.name, session);
      try {
        if (!lstatSync(path).isDirectory() || live.has(session) || held.some((p) => inside(p, path))) continue;
        const { newest, bytes } = walk(path);
        if (now - newest < 3 * DAY || projects.some((dir) => now - changed(join(dir, `${session}.jsonl`)) < 3 * DAY)) continue;
        rmSync(path, { recursive: true });
        removed.push({ path, bytes });
      } catch (e) { failed.push({ path, why: reason(e) }); }
    }
  }
  return { removed, failed };
}

// Hands each job folder in root that no jobs.json record lists to remove, the adapter's cleanup, which refuses a running worker and
// work only this machine holds. A folder goes daysKept days, and at least an hour, after its last change (the newest mtime of the
// folder and its entries: job.json, a log the worker writes, the worktree's top level), so a job another process still starts stays;
// a link or another name stays untouched. Returns what went and what stayed, why.
export function cleanUnlisted(root: string, listed: Set<string>, now: number, daysKept: number, remove: (id: string) => { removed: boolean; reason?: string }) {
  let entries: Dirent[];
  try { entries = readdirSync(root, { withFileTypes: true }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { removed: [], kept: [] };
    throw e;
  }
  const removed: string[] = [], kept: { job: string; why: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID.test(entry.name) || listed.has(entry.name)) continue;
    try {
      const dir = join(root, entry.name);
      const changed = Math.max(lstatSync(dir).mtimeMs, ...readdirSync(dir).map((name) => lstatSync(join(dir, name)).mtimeMs));
      if (now - changed < Math.max(daysKept * DAY, HOUR)) continue;
      const out = remove(entry.name);
      if (out.removed) removed.push(entry.name);
      else kept.push({ job: entry.name, why: out.reason ?? 'refused' });
    } catch (e) {
      kept.push({ job: entry.name, why: String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '' });
    }
  }
  return { removed, kept };
}

// The first time of day time (HH:MM, local) after last (ms).
export function nextCleanup(last: number, time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const next = new Date(last);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= last) next.setDate(next.getDate() + 1);
  return next.getTime();
}
