// The watcher's daily cleanup (docs/watcher/scheduled.md#daily-cleanup), without gh or the session provider: which ended worker goes,
// when a worker of a closed pull request goes with its work salvaged, which local branch of a merged pull request goes, which agent
// worktree goes, which job folder no jobs.json record lists, which dependency folders of a kept worker, which worker containers and which
// old session scratch folders go, what goes early from one that stays, which run journals go, the compiled code of another plugin version,
// and when the next run is due. It deletes work that only this machine holds only through a salvage, except in a
// scratch folder, which goes whole after its 3 or 30 days.
import { closeSync, constants, copyFileSync, type Dirent, existsSync, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BRANCH } from '@cedarloom/config/policy';
import type { Containers, Status } from '@cedarloom/contracts/session';
import { foldRunToIndexes, listRuns, runDir, type RunState } from '@cedarloom/flow/journal';
import { workerTools } from '@cedarloom/providers/session/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { hookFreeGit, hookFreeGitBatch } from '@cedarloom/shared/git';
import { requireProgram } from '@cedarloom/shared/lock';
import { dropParts } from '@cedarloom/shared/log';
import { claudeProfiles } from '@cedarloom/shared/state';
import { edited, exec } from './common.mts';
import { keepPointRuns } from './point-runs.mts';
import { claimRun } from './run-journal.mts';
import { flowWorktree, isFlowRun } from './runs/facts.mts';
import { grouped, read, rows } from './tasks.mts';
const { hiddenFiles, operations, placed } = workerTools;

type Git = (...args: string[]) => string;
type Merged = { number: number; headRefOid: string };
type Removal = { path: string; bytes: number };
type Failure = { path: string; why: string };

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const stderr = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0];
const failure = (e: unknown) => `not checked: ${stderr(e)}`;
const DEPENDENCIES = new Set(['node_modules', '.venv', 'dist', 'build', '.turbo']);
// The dependency folders of a scratch folder: without a git that ignores it, a dist or build may be a result.
const SCRATCH_DEPENDENCIES = new Set(['node_modules', '.venv']);
// The job ids the providers give and Claude Code's session ids: a job or session folder's name.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// An ended worker whose end the watcher has dealt with: its question and count comment posted.
export const finished = (job: { handled?: boolean; count?: string }, status: string) => ['done', 'failed', 'stopped'].includes(status) && job.handled === true && job.count === undefined;
export const inside = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);
const reason = (e: unknown) => String((e as Error).message).split('\n')[0] ?? '';
// A folder's entries, none when it is gone, no folder or a link that leads to itself.
const names = (dir: string) => { try { return readdirSync(dir); } catch (e) { if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((e as NodeJS.ErrnoException).code ?? '')) return []; throw e; } };

// The paths in the output of `lsof -F n`, each also with its \xNN escapes decoded: lsof escapes the bytes its locale cannot print, and a
// path that matches neither form only keeps more.
export function heldPaths(output: string) {
  const paths = output.split('\n').filter((line) => line.startsWith('n')).map((line) => line.slice(1));
  return paths.flatMap((path) => [path, Buffer.concat(path.split(/\\x([0-9a-fA-F]{2})/).map((part, i) => i % 2 ? Buffer.from([parseInt(part, 16)]) : Buffer.from(part))).toString()]);
}

// The newest change below path, path included (mtime or ctime, as an extract keeps old mtimes), the newest one of a file alone, which
// a removed dependency folder does not move, its disk use and whether a .git is inside. Of a file in a git object folder the mtime alone
// counts: clones of a local folder share these files as hard links, and each clone made or removed moves their ctime. It never follows a link.
// An entry another process removes meanwhile is skipped; its removal counts as a change of the folder that held it.
export function walk(path: string): { newest: number; newestFile: number; bytes: number; git: boolean } {
  const st = lstatSync(path);
  const newest = !st.isDirectory() && path.includes('/.git/objects/') ? st.mtimeMs : Math.max(st.mtimeMs, st.ctimeMs);
  const out = { newest, newestFile: 0, bytes: st.blocks * 512, git: false };
  if (!st.isDirectory()) return { ...out, newestFile: newest };
  for (const name of readdirSync(path)) {
    let inner;
    try { inner = walk(join(path, name)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      out.newest = Math.max(out.newest, lstatSync(path).mtimeMs);
      continue;
    }
    out.newest = Math.max(out.newest, inner.newest);
    out.newestFile = Math.max(out.newestFile, inner.newestFile);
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

// Whether the cleanup salvages the work of a job's worker that its provider keeps: only of a pull request merged or closed (state, at
// closedAt) daysKept days or more before now.
export function salvageDue(job: { pr?: number }, state: string | null, closedAt: string | null, now: number, daysKept: number): boolean {
  const closed = Date.parse(closedAt ?? '');
  return job.pr !== undefined && (state === 'MERGED' || state === 'CLOSED') && !Number.isNaN(closed) && now - closed >= daysKept * DAY;
}

// The mergedOf of one repository: list, the read of its merged pull requests, runs once, when the first branch is asked for. A branch
// the read does not cover has none, so it is kept, and a failed read throws for every branch, with no second try.
export function mergedLookup(list: () => (Merged & { headRefName: string })[]) {
  let read: { prs: ReturnType<typeof list> } | { error: unknown } | undefined;
  return (branch: string): Merged[] => {
    if (!read) try { read = { prs: list() }; } catch (error) { read = { error }; }
    if ('error' in read) throw read.error;
    return read.prs.filter((pr) => pr.headRefName === branch);
  };
}

// Deletes each local branch other than base whose tip is in the head of a merged pull request of this repository (mergedOf), unless a
// worktree has it checked out. GitHub keeps that head after the branch is deleted, so the branch holds nothing only this clone has.
// A branch with commits past that head (a long-lived branch merged once, a reused name) stays. Returns what went and what stayed, why.
export function cleanBranches(git: Git, base: string, mergedOf: (branch: string) => Merged[]) {
  const held = new Set(git('worktree', 'list', '--porcelain', '-z').split('\0').filter((l) => l.startsWith('branch refs/heads/')).map((l) => l.slice('branch refs/heads/'.length)));
  const deleted: string[] = [], kept: { branch: string; why: string }[] = [];
  const branches = git('for-each-ref', '--format=%(refname:lstrip=2)%00%(objectname)%00%(symref)', 'refs/heads').split('\n').filter(Boolean)
    .map((line) => line.split('\0') as [string, string, string]).filter(([branch, , symref]) => branch !== base && !symref && BRANCH.test(branch));
  // A held branch cannot go, so a clone with no other one asks for no pull request.
  if (branches.every(([branch]) => held.has(branch))) return { deleted, kept };
  for (const [branch, oid] of branches) {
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
      kept.push({ branch, why: failure(e) });
    }
  }
  return { deleted, kept };
}

// What a checkout holds beyond its commits. ref: refs/heads/<branch>, or HEAD when detached. rebuilt: the names of its dependency folders.
function checkoutState(dir: string, at: Git, rebuilt = DEPENDENCIES) {
  const [head = '', ref = ''] = at('rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD').split('\n');
  // Ignored files too: a removal deletes them, and one may be a local .env or settings file found nowhere else. Only an
  // ignored dependency folder, which an install rebuilds, may go. matching lists such a folder itself, never a parent folder that
  // holds only ignored paths; it ends in a slash, unlike a link or a quoted path.
  const entries = at('status', '--porcelain', '--untracked-files=normal', '--ignored=matching').split('\n').filter(Boolean);
  const dependency = (line: string) => line.startsWith('!! ') && line.endsWith('/') && rebuilt.has(basename(line.slice(3, -1)));
  const changed = entries.filter((line) => !dependency(line)).join('\n');
  const dependencies = entries.filter(dependency).map((line) => line.slice(3, -1));
  return { head, ref, changed, dependencies, hidden: hiddenFiles(at), operations: operations(dir, at) };
}
// Why a checkout in this state holds work that no commit has, or null.
function uncommitted({ changed, hidden, operations }: ReturnType<typeof checkoutState>): string | null {
  if (changed) return `changed, untracked or ignored files in ${changed.split('\n').length} paths`;
  if (hidden) return `${hidden} tracked files marked assume-unchanged or skip-worktree, whose edits git status hides`;
  return operations.length ? `an unfinished operation: ${operations.join(', ')}` : null;
}
// lsof escapes a backslash and, without a UTF-8 locale, each non-ASCII byte: such a path could miss a process working in it.
const checkable = (path: string) => /^[\x20-\x5b\x5d-\x7e]+$/.test(path);

// Removes each worktree under <clone>/.claude/worktrees/ (Claude Code's agent worktrees) that has no changed or untracked file, no
// ignored file outside a dependency folder (DEPENDENCIES) that holds no .git, no tracked file whose edits git status hides and no
// unfinished operation, whose HEAD is in the head of a merged pull request of its branch (mergedOf) or, detached, in an origin
// branch, and that no process works in (cwds: the working folders of this machine's processes, read right before each removal). Its
// state is read again after the process check: a commit, an edit or an ignored file made during the checks keeps it, and only one
// made in the moment before the remove can go. Worktrees elsewhere stay. Run it before cleanBranches, which then takes the branch of
// each removed worktree. gitAt: a git runner in a folder. Returns what went and what stayed, why.
export function cleanAgentWorktrees(gitAt: (dir: string) => Git, clone: string, mergedOf: (branch: string) => Merged[], cwds: () => string[]) {
  const git = gitAt(clone);
  // native: the case on disk, as lsof and /proc report it, where the case-insensitive file systems of macOS take any case.
  const agents = join(realpathSync.native(clone), '.claude', 'worktrees') + sep;
  const removed: string[] = [], kept: { worktree: string; why: string }[] = [];
  for (const lines of git('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0'))) {
    // git lists the path the worktree's gitdir file holds: it can differ in case, and anyone who can write the git folder can make it
    // name another folder through `..`. A folder gone was pruned before this.
    let worktree: string;
    try { worktree = realpathSync.native(lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length) ?? ''); } catch { continue; }
    if (!worktree.startsWith(agents)) continue;
    const keep = (why: string) => kept.push({ worktree, why });
    try {
      if (!checkable(worktree)) { keep('its path holds a character the process check cannot match'); continue; }
      const at = gitAt(worktree);
      const checked = checkoutState(worktree, at);
      const { head, ref } = checked;
      const work = uncommitted(checked);
      if (work !== null) { keep(work); continue; }
      if (ref.startsWith('refs/heads/')) {
        const branch = ref.slice('refs/heads/'.length);
        if (!BRANCH.test(branch)) { keep(`its branch name ${branch} is not checked`); continue; }
        // is-ancestor fails for a head this clone does not have, which keeps the worktree too.
        if (!mergedOf(branch).some((pr) => { try { git('merge-base', '--is-ancestor', head, pr.headRefOid); return true; } catch { return false; } })) { keep(`its branch ${branch} is in the head of no merged pull request`); continue; }
      } else if (ref === 'HEAD') {
        const unpushed = git('rev-list', '--count', head, '--not', '--remotes=origin').trim();
        if (unpushed !== '0') { keep(`detached with ${unpushed} commits that no origin branch holds`); continue; }
      } else { keep('neither on a branch nor detached'); continue; }
      if (cwds().some((dir) => dir === worktree || dir.startsWith(worktree + sep))) { keep('a process works in it'); continue; }
      // After the process check: git status does not look inside an ignored folder, so the state read misses a new .git there.
      if (checked.dependencies.some((path) => walk(join(worktree, path)).git)) { keep('a dependency folder holds a .git'); continue; }
      if (JSON.stringify(checkoutState(worktree, at)) !== JSON.stringify(checked)) { keep('it changed during the check'); continue; }
      // Without --force, git refuses a worktree that is locked, holds a submodule or has changed or untracked files.
      // git deletes the files, then the worktree's record even when a file could not go: what stays is in a folder no later run lists.
      try { git('worktree', 'remove', worktree); } catch (e) { keep(`its removal failed (a refusal deletes nothing, a partial delete leaves files without a worktree record): ${stderr(e)}`); continue; }
      removed.push(worktree);
    } catch (e) { keep(failure(e)); }
  }
  return { removed, kept };
}

// Removes the dependency folders (DEPENDENCIES) of a finished worker the cleanup keeps, while no process holds a path in its worktree
// (held). Only a folder git ignores, reached through no link, that holds no .git, goes. worktree, sandbox and repo: what its provider's
// status names, repo the clone the job started from. worktree must be a linked worktree whose top it is, or a sandboxed job's own clone
// (packages/providers/src/session/worktree.mts prepareJob): sandbox is not none, its git folder is the real folder <top>/.git, and its top neither holds repo nor lies in
// it. The user's own clone never passes. git runs in it. apply false: a dry run, which lists the folders that would go and removes none.
export function pruneDependencies(job: { handled?: boolean; count?: string }, status: string, worktree: string, sandbox: string | undefined, repo: string | undefined, git: Git, held: string[], apply = true) {
  const removed: Removal[] = [], failed: Failure[] = [];
  if (!finished(job, status)) return { removed, failed };
  if (!isAbsolute(worktree)) throw new Error(`${worktree} is no absolute path`);
  // Without a trailing slash, which makes lstat follow a link.
  const dir = resolve(worktree);
  if (!existsSync(dir)) return { removed, failed };
  if (!lstatSync(dir).isDirectory()) throw new Error(`${worktree} is no folder`);
  const top = realpathSync(dir);
  // git prints both relative to top or absolute; a main checkout's git folder is its common one.
  const [gitDir = '', commonDir = ''] = git('rev-parse', '--git-dir', '--git-common-dir').split('\n');
  const linked = resolve(top, gitDir) !== resolve(top, commonDir);
  const real = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };
  const from = repo === undefined ? undefined : real(repo);
  const ownClone = !linked && sandbox !== undefined && sandbox !== 'none' && from !== undefined && !inside(from, top) && !inside(top, from) && resolve(top, gitDir) === join(top, '.git') && lstatSync(join(top, '.git')).isDirectory();
  if (git('rev-parse', '--show-toplevel').trim() !== top || !(linked || ownClone)) throw new Error(`${worktree} is no linked worktree's top, nor a job's own clone`);
  if (held.some((path) => inside(path, top))) return { removed, failed };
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
      if (apply) rmSync(path, { recursive: true });
      removed.push({ path, bytes });
    } catch (e) { failed.push({ path, why: reason(e) }); }
  }
  return { removed, failed };
}

// Removes each Claude Code session scratch folder root/<project>/<session>/ once nothing in it changed for 3 days, no process holds a
// path in it (held), no live session of configDirs (configs and each session profile an accounts provider named) names it and its
// transcript <configDir>/projects/*/<session>.jsonl did not change for 3 days. Without a transcript in configDirs (Claude Code deleted
// it, or the session uses another config folder) the folder waits 30 days, Claude Code's default transcript retention. One that stays
// loses early its clones of a folder on this machine, when its transcript is known, and, while its project folder is gone (projectGone),
// its dependency folders and every other clone too (sweepQuiet). root must be this user's own folder. Returns what went, what could not go and each clone kept,
// why. cwds: the working folders of this machine's processes, read right before each clone's removal.
export function sweepSessions(root: string, configs: string[], provider: string, held: string[], now: number, cwds: () => string[]) {
  const top = ownFolder(root);
  if (top === null) return { removed: [], failed: [], kept: [] };
  const configDirs = [...configs, ...claudeProfiles(provider)];
  // A profile's name can hold an address, so an error names the folder it lies in.
  const reading = <T,>(config: string, read: () => T): T => {
    try { return read(); } catch (e) { throw new Error(`the sessions of a config folder in ${dirname(config)} not read: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`); }
  };
  const changed = (file: string) => { try { const s = statSync(file); return Math.max(s.mtimeMs, s.ctimeMs); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0; throw e; } };
  // Each session's newest transcript change.
  const transcripts = new Map<string, number>();
  // Session profiles share one projects folder through links, which is read once.
  const histories = new Set<string>();
  for (const config of configDirs) reading(config, () => {
    const projects = names(join(config, 'projects'));
    const history = projects.length ? realpathSync(join(config, 'projects')) : '';
    if (!history || histories.has(history)) return;
    histories.add(history);
    for (const project of projects) for (const name of names(join(history, project))) {
      const id = name.slice(0, -'.jsonl'.length);
      if (name.endsWith('.jsonl') && ID.test(id)) transcripts.set(id, Math.max(transcripts.get(id) ?? 0, changed(join(history, project, name))));
    }
  });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
  // Claude Code's <configDir>/sessions/<pid>.json of each open session; a pid taken over by another process only keeps more. A record
  // gone since the listing is a session that ended, and so is a damaged one whose process is gone; another that cannot be read or parsed
  // stops the sweep.
  const live = new Set(configDirs.flatMap((config) => reading(config, () => names(join(config, 'sessions')).filter((name) => name.endsWith('.json')).map((name) => {
    let text: string;
    try { text = readFileSync(join(config, 'sessions', name), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw e; }
    let record: { pid?: unknown; sessionId?: unknown };
    try { record = Object(JSON.parse(text)); } catch {
      if (/^[1-9]\d*\.json$/.test(name) && !alive(Number.parseInt(name))) return '';
      throw new Error(`${name} is no JSON`);
    }
    return Number.isInteger(record.pid) && (record.pid as number) > 0 && typeof record.sessionId === 'string' && alive(record.pid as number) ? record.sessionId : '';
  }))));
  // A directory entry of a link is no directory.
  return sweepScratch(top, readdirSync(top, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((project) => {
    let gone: boolean | undefined;
    return names(join(top, project.name)).filter((name) => ID.test(name) && !live.has(name)).map((session) => ({ path: join(top, project.name, session), whole: true, transcript: () => transcripts.get(session), gone: () => gone ??= projectGone(project.name) }));
  }), held, now, cwds);
}

// Empties the scratch folder root/<session>/<folder> of each conversation by the rule of Claude Code's (sweepSessions): the newest change
// of the conversation's other files is that of its transcript, and one is open while a process holds a path that names its session, as
// Antigravity holds the conversation's database and lock. Nothing tells its project, so none counts as gone. The conversation stays.
export function sweepConversations(root: string, folder: string, held: string[], now: number, cwds: () => string[]) {
  const top = ownFolder(root);
  if (top === null) return { removed: [], failed: [], kept: [] };
  // A directory entry of a link is no directory: the conversation behind one is elsewhere, and lsof names it there.
  return sweepScratch(top, readdirSync(top, { withFileTypes: true }).filter((d) => d.isDirectory() && ID.test(d.name) && !held.some((path) => path.includes(d.name))).map(({ name: session }) => ({
    path: join(top, session, folder), whole: false, gone: () => false,
    transcript: () => { const others = names(join(top, session)).filter((name) => name !== folder); return others.length ? Math.max(...others.map((name) => walk(join(top, session, name)).newest)) : undefined; },
  })), held, now, cwds);
}

// The real path of root, this user's own folder, as the disk spells it, which is how lsof names the files in use; null when it is not there.
function ownFolder(root: string): string | null {
  const st = lstatSync(root, { throwIfNoEntry: false });
  if (!st) return null;
  if (!st.isDirectory() || st.uid !== process.getuid?.()) throw new Error(`${root} is no folder of this user`);
  return realpathSync.native(root);
}

// The scratch folders below top of sessions that are not open, by the rule sweepSessions names. transcript: its last change, undefined
// without one. gone: whether its project folder is gone. whole: the folder itself goes too, not only what is in it.
function sweepScratch(top: string, sessions: { path: string; whole: boolean; transcript: () => number | undefined; gone: () => boolean }[], held: string[], now: number, cwds: () => string[]) {
  const removed: Removal[] = [], failed: Failure[] = [], kept: Failure[] = [];
  // shortcut: no clone is checked with its remote after 5 minutes, as no poll runs meanwhile; a later cleanup goes on. Remember the clones checked
  // if ones kept after that check hold back those behind them.
  const end = Date.now() + 5 * 60_000;
  // Read once, for the first clone in which nothing changed for a day, as it lists every folder below root. A read that failed keeps them all.
  let lenders: string[] | Error | undefined;
  const lent = (clone: string) => {
    if (lenders === undefined) try { lenders = borrowed(top); } catch (e) { lenders = e as Error; }
    if (lenders instanceof Error) throw lenders;
    return lenders.some((objects) => inside(objects, clone));
  };
  for (const { path, whole, transcript: read, gone } of sessions) {
    try {
      if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() || (!whole && !names(path).length) || held.some((p) => inside(p, path))) continue;
      const transcript = read();
      if (transcript === undefined || now - transcript >= 3 * DAY) {
        const { newest, bytes } = walk(path);
        if (now - newest >= (transcript === undefined ? 30 : 3) * DAY) {
          for (const at of whole ? [path] : readdirSync(path).map((name) => join(path, name))) rmSync(at, { recursive: true });
          removed.push({ path, bytes });
          continue;
        }
      }
      const quiet = now - (transcript ?? 0);
      if (quiet < 12 * HOUR) continue;
      // A session without a transcript may be open in a config folder not known here.
      if (!gone() && (transcript === undefined || quiet < DAY)) continue;
      const out = sweepQuiet(path, gone(), now, quiet >= DAY ? end : 0, cwds, lent);
      removed.push(...out.removed);
      failed.push(...out.failed);
      kept.push(...out.kept);
    } catch (e) { failed.push({ path, why: reason(e) }); }
  }
  return { removed, failed, kept };
}

// Whether path, as itself or as a project's folder name, is on a volume that may not be mounted now, so that a folder missing there may not be gone.
export const mayUnmount = (path: string) => /^[-/](?:Volumes|Network|net|mnt|media|run[-/]media)[-/]/i.test(path);

// Whether no path on this machine gives name, a project's folder name in Claude Code's scratch root: the project's path with each
// character but ASCII letters and digits as a dash. Several paths can give one name, so each folder that could lead to one is read.
// Not gone: a name Claude Code may have cut (200 characters), one on a volume that may not be mounted now, and one a folder that
// cannot be read could hold.
export function projectGone(name: string): boolean {
  if (!/^-./.test(name) || name.length >= 200 || mayUnmount(name)) return false;
  const found = (dir: string, rest: string): boolean => {
    let entries: string[];
    try { entries = readdirSync(dir); } catch (e) { return !['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? ''); }
    // Case aside, and in both Unicode forms: a path as typed can differ from the disk's.
    return entries.some((entry) => [...new Set([entry, entry.normalize('NFC'), entry.normalize('NFD')])].some((form) => {
      const key = form.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
      return rest === key || (rest.startsWith(`${key}-`) && found(join(dir, entry), rest.slice(key.length + 1)));
    }));
  };
  return !found(sep, name.slice(1).toLowerCase());
}

// The text of the file at path, '' without one. It follows no link and waits on no FIFO, but throws, as path may be a session's work.
function textOf(path: string): string {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) { if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return ''; throw e; }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${path} is no regular file`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

// The object and git folders that the repositories below dir borrow from (git clone --shared or --reference, or a link in their place),
// outside dependency folders. It enters no link; a folder it cannot read throws, as it may hold such a repository.
function borrowed(dir: string): string[] {
  const real = (path: string) => (existsSync(path) ? [realpathSync.native(path)] : []);
  let entries: Dirent[];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
  return entries.flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink() && ['.git', 'objects'].includes(entry.name)) return real(path);
    if (!entry.isDirectory() || SCRATCH_DEPENDENCIES.has(entry.name)) return [];
    const lines = entry.name === 'objects' ? textOf(join(path, 'info', 'alternates')).split('\n').filter(Boolean) : [];
    return [...lines.flatMap((line) => real(resolve(path, line))), ...borrowed(path)];
  });
}

// Takes from session, a scratch folder, what a tool or a remote gives back: until the time end, each clone in which no file changed for a
// day, cloneHolds finds nothing and from which no other one borrows (lent), only one of a folder on this machine (ofFolder) unless its
// project folder is gone, and, where that is gone, each node_modules and .venv in which nothing changed for 12 hours, that holds no .git and no file git tracks and beside or below
// which no process works. It follows no link; everything else stays.
function sweepQuiet(session: string, gone: boolean, now: number, end: number, cwds: () => string[], lent: (clone: string) => boolean) {
  const removed: Removal[] = [], failed: Failure[] = [], kept: Failure[] = [];
  const take = (path: string, bytes: number) => { rmSync(path, { recursive: true }); removed.push({ path, bytes }); };
  // The processes' folders, read once for the dependency folders: a session can hold hundreds.
  let working: string[] | undefined;
  // checkout: the checkout dir lies in, if any.
  const visit = (dir: string, checkout: string | null) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '.git') continue;
      const path = join(dir, entry.name);
      try {
        if (SCRATCH_DEPENDENCIES.has(entry.name)) {
          if (!gone) continue;
          const { newest, bytes, git } = walk(path);
          if (now - newest < 12 * HOUR || git) continue;
          // A folder's name can hold what a pathspec reads as a pattern.
          if (checkout !== null && hookFreeGit(checkout)('--literal-pathspecs', 'ls-files', '-z', '--', relative(checkout, path))) continue;
          if ((working ??= cwds()).some((at) => inside(at, checkout ?? dirname(path)))) continue;
          take(path, bytes);
          continue;
        }
        const git = lstatSync(join(path, '.git'), { throwIfNoEntry: false });
        if (Date.now() < end && git?.isDirectory() && (gone || ofFolder(path))) {
          const { newestFile, bytes } = walk(path);
          if (now - newestFile >= DAY) {
            let why: string | null;
            // A git that cannot read it proves nothing.
            try { why = lent(path) ? 'another clone borrows its objects' : cloneHolds(path, cwds); } catch (e) { why = failure(e); }
            if (why === null) { take(path, bytes); continue; }
            kept.push({ path, why });
          }
        }
        visit(path, git ? path : checkout);
      } catch (e) { failed.push({ path, why: stderr(e) ?? '' }); }
    }
  };
  visit(session, lstatSync(join(session, '.git'), { throwIfNoEntry: false }) ? session : null);
  return { removed, failed, kept };
}

// Whether url reaches another machine over HTTPS or SSH, so that what it serves is a copy elsewhere, from the host it names.
// shortcut: a name that only ssh's or the system's own config maps to this machine counts as another; ask `ssh -G` if that misleads.
const elsewhere = (url: string) => {
  const host = /^(?:https|ssh):\/\/(?:[^/@]*@)?(\[[^\]]*\]|\w[^/:]*)/i.exec(url)?.[1] ?? /^(?:[\w.-]+@)?(\w[\w.-]+):(?!\/\/|:)/.exec(url)?.[1];
  const name = (text: string) => text.toLowerCase().replace(/\.$/, '').replace(/\.local$/, '');
  return host !== undefined && !name(host).endsWith('localhost') && name(host) !== name(hostname()) && !/^(?:127\..*|0\.0\.0\.0|\[::1?\])$/.test(host);
};

// The folder on this machine that url names, as git clone writes it for a path, or null.
const folderOf = (url: string) => { try { return isAbsolute(url) ? url : url.startsWith('file:///') ? decodeURIComponent(url.slice('file://'.length)) : null; } catch { return null; } };
// The URLs that the git config of the repository at dir gives its remotes.
const remoteUrls = (dir: string) => hookFreeGit(dir)('config', '--local', '-z', '--list').split('\0').flatMap((entry) => /^remote\..+\.url\n(.+)$/s.exec(entry)?.[1] ?? []);
// The same of a folder that a remote names: none where no repository is there, as git would find one above it, or git cannot read it.
const folderRemotes = (folder: string) => { try { return ['.git', 'HEAD'].some((name) => existsSync(join(folder, name))) ? remoteUrls(folder) : []; } catch { return []; } };
// Whether every remote of clone is a folder on this machine; false where git cannot read it.
const ofFolder = (clone: string) => { try { const urls = remoteUrls(clone); return urls.length > 0 && urls.every((url) => folderOf(url) !== null); } catch { return false; } };

// What git itself writes at the top of .git and a push or a fetch gives back; hooks is read on its own.
const GITS_OWN = new Set(['HEAD', 'ORIG_HEAD', 'FETCH_HEAD', 'COMMIT_EDITMSG', 'branches', 'config', 'description', 'gc.log', 'hooks', 'index', 'info', 'logs', 'objects', 'packed-refs', 'refs', 'shallow']);

// How many of tips, commits of clone, and of tags, its tag objects, the remotes on another machine do not serve now; null when none of
// remotes, the URLs clone names, is on one. A remote that is a folder on this machine stands for the remotes of the repository there, as
// what that folder alone holds is no copy elsewhere. clone's own refs/remotes prove nothing: they stay as they are when a remote's URL
// changes or its branch goes. So this asks each remote for its refs and fetches its branches into a new repository that borrows clone's
// objects and goes afterwards; clone does not change. A shallow clone lends its boundary too. Without an answer it throws.
function unserved(clone: string, remotes: string[], tips: string[], tags: string[]): number | null {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-remote-'));
  try {
    const git = hookFreeGit(dir, undefined, 60_000);
    git('init', '-q', '--bare', '--template=', dir);
    // Judged as the user's git config rewrites it (url.<base>.insteadOf), and here, where git contacts it: in clone, a URL can be another remote's name.
    const real = (url: string) => git('ls-remote', '--get-url', '--', url).trim();
    const urls = [...new Set(remotes.flatMap((url) => { const folder = folderOf(url); return folder === null ? [url] : folderRemotes(folder); }))].filter((url) => elsewhere(real(url)));
    if (!urls.length) return null;
    writeFileSync(join(dir, 'objects', 'info', 'alternates'), `${join(clone, '.git', 'objects')}\n`);
    if (existsSync(join(clone, '.git', 'shallow'))) copyFileSync(join(clone, '.git', 'shallow'), join(dir, 'shallow'));
    const served = new Set<string>();
    for (const url of urls) {
      for (const line of git('ls-remote', '--', url).split('\n').filter(Boolean)) served.add(line.split('\t')[0] ?? '');
    }
    // Nothing to fetch, and no download, when the remotes name each commit themselves.
    if (!tips.every((oid) => served.has(oid))) for (const [i, url] of urls.entries()) {
      git('fetch', '-q', '--no-tags', '--no-auto-maintenance', '--', url, `+refs/heads/*:refs/remote-${i}/*`);
    }
    // A served object clone lacks, as another branch's, says nothing about its commits.
    const known = hookFreeGitBatch(dir)(['cat-file', '--batch-check'], [...served].map((oid) => `${oid}\n`).join('')).toString()
      .split('\n').filter((line) => /^[0-9a-f]+ (?:commit|tag) /.test(line)).map((line) => `^${line.split(' ')[0]}`);
    const commits = hookFreeGitBatch(dir)(['rev-list', '--count', '--stdin', '--not', '--all'], [...tips, ...known].map((line) => `${line}\n`).join('')).toString().trim();
    if (!/^\d+$/.test(commits)) throw new Error('git rev-list gave no count');
    return Number(commits) + tags.filter((oid) => !served.has(oid)).length;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Why clone, a folder with a .git folder of its own, holds something its remotes on other machines do not, or null: a change, an
// untracked or an ignored file outside a dependency folder (checkoutState), a commit or tag of any ref, reflog or FETCH_HEAD that they do not serve
// now (unserved), a hook, a file in .git that is not git's own (such as Git LFS's), another repository or a linked worktree, or a process
// works in it. Read again after these checks, so a change made meanwhile keeps it. A read that fails throws. Its other settings in .git
// (config, info/exclude) go with it.
// shortcut: a clone outside the scratch root, or in a dependency folder there, made with --shared or --reference from this one loses the
// objects it borrowed (borrowed finds the others), and so does a folder whose .git file names this one's; git keeps no list of them.
function cloneHolds(clone: string, cwds: () => string[]): string | null {
  if (!checkable(clone)) return 'its path holds a character the process check cannot match';
  // git quotes a line it cannot read here, which behind a link would be another file's.
  textOf(join(clone, '.git', 'shallow'));
  const git = hookFreeGit(clone);
  if (git('rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir').trim() !== [clone, join(clone, '.git'), join(clone, '.git')].join('\n')) return 'its git folder or work tree is another folder';
  const read = () => {
    // A commit or tag fetched from a folder can be named here alone. git reads a line that is no object id as an option.
    const fetched = textOf(join(clone, '.git', 'FETCH_HEAD')).split('\n').filter(Boolean).map((line) => line.split('\t')[0] ?? '');
    if (!fetched.every((oid) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid))) throw new Error('its FETCH_HEAD holds a line that names no object');
    const types = fetched.length ? hookFreeGitBatch(clone)(['cat-file', '--batch-check=%(objecttype) %(objectname)'], fetched.map((oid) => `${oid}\n`).join('')).toString() : '';
    const parts = readdirSync(clone).map((name) => ({ name, ...walk(join(clone, name)) }));
    return {
      newest: Math.max(...parts.map((p) => p.newest)),
      nested: parts.some((p) => p.name !== '.git' && p.git) || existsSync(join(clone, '.git', 'modules')),
      hooks: names(join(clone, '.git', 'hooks')).filter((name) => !name.endsWith('.sample')).length,
      foreign: names(join(clone, '.git')).find((name) => !GITS_OWN.has(name)),
      worktrees: git('worktree', 'list', '--porcelain', '-z').split('\0').filter((l) => l.startsWith('worktree ')).length,
      urls: remoteUrls(clone),
      tips: git('rev-list', '--no-walk', '--all', '--reflog', 'HEAD', ...(existsSync(join(clone, '.git', 'ORIG_HEAD')) ? ['ORIG_HEAD'] : []), ...fetched).split('\n').filter(Boolean),
      tags: `${git('for-each-ref', '--format=%(objecttype) %(objectname)')}${types}`.split('\n').filter((line) => line && !line.startsWith('commit ')).map((line) => line.split(' ')[1] ?? ''),
      state: checkoutState(clone, git, SCRATCH_DEPENDENCIES),
    };
  };
  const checked = read();
  if (checked.nested) return 'it holds another repository';
  if (checked.worktrees !== 1) return 'it has linked worktrees';
  if (checked.hooks) return 'it has git hooks of its own';
  const work = uncommitted(checked.state);
  if (work !== null) return work;
  if (checked.foreign !== undefined) return `its .git folder holds ${checked.foreign}, which is not git's own`;
  const missing = unserved(clone, [...new Set(checked.urls)], checked.tips, checked.tags);
  if (missing === null) return 'no remote on another machine is known, neither of it nor of a folder it was cloned from';
  if (missing) return `${missing} commits or tags, of a branch, tag, stash, reflog or FETCH_HEAD, that no remote serves`;
  if (cwds().some((dir) => inside(dir, clone))) return 'a process works in it';
  return JSON.stringify(read()) === JSON.stringify(checked) ? null : 'it changed during the check';
}

// How long after its last change a job folder that no jobs.json record lists stays (cleanUnlisted).
export const unlistedKept = (daysKept: number) => Math.max(daysKept * DAY, HOUR);

// The job folders in root that no jobs.json record lists, with the time of their last change (the newest mtime of the folder and its
// entries), read when asked; a link or another name is none.
export function unlisted(root: string, listed: Set<string>) {
  let entries: Dirent[];
  try { entries = readdirSync(root, { withFileTypes: true }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  return entries.filter((entry) => entry.isDirectory() && ID.test(entry.name) && !listed.has(entry.name)).map((entry) => {
    const dir = join(root, entry.name);
    return {
      job: entry.name, dir,
      changed: () => Math.max(lstatSync(dir).mtimeMs, ...readdirSync(dir).map((name) => lstatSync(join(dir, name)).mtimeMs)),
      // What job.json says of the worktree the job made, while it exists: null for one its caller made (given), which the cleanup leaves as it is.
      made: (): Made | null => {
        const { worktree, gitDir, sandbox, repo, given } = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8')) as Record<string, unknown>;
        if (typeof worktree !== 'string' || !isAbsolute(worktree) || given !== undefined || !existsSync(worktree)) return null;
        return { worktree, ...(typeof gitDir === 'string' ? { gitDir } : {}), ...(typeof sandbox === 'string' ? { sandbox } : {}), ...(typeof repo === 'string' ? { repo } : {}) };
      },
    };
  });
}
export type Made = { worktree: string; gitDir?: string; sandbox?: string; repo?: string };

// Whether the cleanup salvages the work in the worktree of a job no jobs.json record lists: once nothing in it and no commit, checkout or
// staged change changed for daysKept days (unlistedKept), and no process holds a path in it (held, asked last; undefined: not read).
export function quiet(made: Made | null, now: number, daysKept: number, held: () => string[] | undefined): boolean {
  if (!made) return false;
  const top = realpathSync(made.worktree);
  // Without a recorded git folder, the one the worktree names: it only tells a time here.
  let gitDir = made.gitDir;
  if (gitDir === undefined) try { gitDir = resolve(top, /^gitdir: (.+)$/m.exec(readFileSync(join(top, '.git'), 'utf8'))?.[1] ?? '.git'); } catch { gitDir = join(top, '.git'); }
  const changed = ['HEAD', 'index'].map((name) => lstatSync(join(gitDir, name), { throwIfNoEntry: false })?.mtimeMs ?? 0);
  // The time of the last commit or checkout as its entry says it: a gc of the clone rewrites the file.
  try { changed.push(Number(/> (\d+) [+-]\d{4}(?:\t[^\n]*)?\n?$/.exec(readFileSync(join(gitDir, 'logs', 'HEAD'), 'utf8'))?.[1] ?? 0) * 1000); } catch { /* no reflog */ }
  return now - Math.max(walk(top).newest, ...changed) >= unlistedKept(daysKept) && held()?.some((path) => inside(path, top)) === false;
}

// Removes the dependency folders of job, a job folder no jobs.json record lists, once its worker ended (pruneDependencies). A worktree
// where no start makes one (placed) keeps them, as it may be the user's own. Another job
// on its worktree (at), as a slot is reused, keeps them when jobs.json lists it, it is of another provider or its worker did not end, and
// so does a job folder of the last hour without a job.json, whose start may have made the worktree. status is the provider's and held
// reads the open paths, undefined when they were not read: both are asked only where a folder would go, right before it does.
export function pruneUnlisted(job: string, made: Made, root: string, at: () => JobsAt, listed: Set<string>, status: (id: string) => Status, held: () => string[] | undefined, apply = true) {
  const ended = { handled: true }, none = { removed: [], failed: [] };
  const prune = (now: string, open: string[], go: boolean) => pruneDependencies(ended, now, made.worktree, made.sandbox, made.repo, hookFreeGit(made.worktree), open, go);
  if (!prune('done', [], false).removed.length || made.repo === undefined || !placed(root, job, { repo: made.repo, worktree: made.worktree })) return none;
  const { jobsOf, unread } = at();
  if (unread.some((dir) => Date.now() - (lstatSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0) < HOUR)) return none;
  if (jobsOf(made.worktree).some((h) => h.id !== job && (h.root !== root || listed.has(h.id) || !finished(ended, status(h.id).status)))) return none;
  const now = status(job).status, open = held();
  return open ? prune(now, open, apply) : none;
}

// Hands each job folder in root that no jobs.json record lists to remove, the provider's cleanup, which refuses a running worker, and
// work only this machine holds unless salvage says that nothing changed there for that long too (quiet, with held). A folder goes
// daysKept days, and at least an hour, after its last change (the newest mtime of the folder and its entries: job.json and the logs
// the worker writes), so a job another process still starts stays; a link or another name stays untouched. Returns what went and what
// stayed, why.
export function cleanUnlisted(root: string, listed: Set<string>, now: number, daysKept: number, held: () => string[] | undefined, remove: (id: string, salvage: boolean) => { removed: boolean; reason?: string }) {
  const removed: string[] = [], kept: { job: string; why: string; person: boolean }[] = [];
  for (const { job, changed, made } of unlisted(root, listed)) {
    try {
      if (now - changed() < unlistedKept(daysKept)) continue;
      const own = made(), salvage = quiet(own, now, daysKept, held);
      const out = remove(job, salvage);
      if (out.removed) removed.push(job);
      // Refused with its salvage due, or with no worktree to wait for: no later cleanup gets further.
      else kept.push({ job, why: out.reason ?? 'refused', person: salvage || own === null });
    } catch (e) {
      kept.push({ job, why: String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '', person: true });
    }
  }
  return { removed, kept };
}

// The jobs of the job folders under roots (each a provider's job folder root), by the worktree each job.json names: jobsOf gives the
// jobs whose worktree holds a folder, by its path or its real path (two when a leftover job.json names a reused slot); unread lists the
// job folders whose job.json was not read.
export type JobsAt = { jobsOf: (folder: string) => { root: string; id: string }[]; unread: string[] };
export function jobsAt(roots: string[]): JobsAt {
  const real = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };
  const held: { worktree: string; root: string; id: string }[] = [], unread: string[] = [];
  for (const root of roots) {
    let ids: string[];
    try { ids = readdirSync(root).filter((name) => ID.test(name)); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; throw e; }
    for (const id of ids) {
      try {
        const { worktree } = JSON.parse(readFileSync(join(root, id, 'job.json'), 'utf8')) as { worktree?: unknown };
        if (typeof worktree === 'string' && isAbsolute(worktree)) for (const path of new Set([resolve(worktree), real(worktree)])) held.push({ worktree: path, root, id });
      } catch { unread.push(join(root, id)); }
    }
  }
  return {
    jobsOf: (folder) => {
      const paths = [resolve(folder), real(folder)];
      const found = held.filter((h) => paths.some((path) => path === h.worktree || path.startsWith(h.worktree + sep)));
      return found.filter((h, i) => found.findIndex((o) => o.root === h.root && o.id === h.id) === i);
    },
    unread,
  };
}

// The containers of found that the daily cleanup removes; the others become kept lines. One in the worktree of plain jobs only (plain,
// the plain provider's job folder root; jobs.jobsOf) goes when none of their workers runs (runs(id)), running ones too, as a job that
// ended while the watcher was down never ran its own cleanup; so does one in a plain slot (plain/slots) that no job holds, unless a
// plain job.json was not read. One in the worktree of another provider's job stays: that job's own cleanup removes it. Elsewhere only
// a stopped container goes, once its label folder is gone and it was created and last stopped more than a day before now.
export function staleContainers(found: Containers, now: number, plain: string, jobs: JobsAt, runs: (id: string) => boolean): Containers {
  // A label names the folder as the worker saw it: through a link, or by its real path.
  const real = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };
  const slots = [...new Set([resolve(plain, 'slots'), join(real(plain), 'slots')])];
  const unread = jobs.unread.filter((dir) => real(join(dir, '..')) === real(plain));
  const why = (c: Containers['containers'][number]) => {
    const held = jobs.jobsOf(c.folder);
    const other = held.find((job) => real(job.root) !== real(plain));
    if (other) return `its job ${other.id} holds its folder`;
    for (const job of held) {
      try { if (runs(job.id)) return `its job ${job.id} runs`; } catch (e) { return `its job ${job.id} not read: ${reason(e)}`; }
    }
    if (held.length) return '';
    if ([resolve(c.folder), real(c.folder)].some((path) => slots.some((root) => path.startsWith(root + sep)))) {
      return unread.length ? `its slot's job is unknown: ${unread.join(', ')} not read` : '';
    }
    if (c.running) return 'runs';
    if (existsSync(c.folder)) return `its folder ${c.folder} still exists`;
    if (Number.isNaN(c.ended)) return 'stopped at an unknown time';
    return now - c.ended > DAY ? '' : 'stopped less than a day ago';
  };
  // Judged once: a job's state read twice could put a container in both lists.
  const judged = found.containers.map((c) => ({ c, why: why(c) }));
  return { containers: judged.filter((j) => !j.why).map((j) => j.c), kept: [...found.kept, ...judged.filter((j) => j.why).map((j) => `${j.c.name} ${j.why}, kept`)] };
}

// Empties folder, the compiled code of the hooks and the watcher (packages/shared/src/compile-cache.mts), once version is not the plugin version of the last call: its file
// names tell no version, and their next start fills it again. It follows no link, and what another process holds or replaces stays.
export function sweepCompileCache(folder: string, version: string): boolean {
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return false;
  const marker = join(folder, 'plugin-version');
  let last: string | undefined;
  // One open, so nothing can swap a link or a pipe in after a check.
  try {
    const fd = openSync(marker, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try { last = readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
  } catch { /* none yet: the folder's version is unknown */ }
  if (last === version) return false;
  for (const name of readdirSync(folder)) try { rmSync(join(folder, name), { recursive: true, force: true }); } catch { /* it stays */ }
  writeFileAtomic(marker, version);
  return true;
}

// Which cleanup is due at now, the last one at last (undefined: none since the watcher's start): the daily one, or the one of a low
// disk, at most once an hour, while diskFree (null: not read) is at or below floor, or none.
export function cleanupDue(last: number | undefined, time: string, now: number, diskFree: number | null, floor: number): 'daily' | 'low disk' | null {
  if (last === undefined || now >= nextCleanup(last, time)) return 'daily';
  return diskFree !== null && diskFree <= floor && now - last >= HOUR ? 'low disk' : null;
}

// The first time of day time (HH:MM, local) after last (ms).
function nextCleanup(last: number, time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const next = new Date(last);
  next.setHours(hours, minutes, 0, 0);
  if (next.getTime() <= last) next.setDate(next.getDate() + 1);
  return next.getTime();
}

// The watcher's records past watch.logDays (cutoff, an ISO time) go: the log parts moved before it, the lines of sessions.jsonl in
// state written before it, the events of each task in dir's tasks.jsonl whose newest event is older, the recorded actions (actions.jsonl) and choices (choices.jsonl) before it, the lines of kaizen-auto.jsonl in state before it, each action log of dir
// (packages/guard/src/action-log.mts) of a day before it, each salvage folder in state's salvage folder last changed before it and each
// inventory in state no session started with since, unless a task event or a line of bench.jsonl names it. A line without a time stays. Each file is written whole through a rename. Returns what went, by file, for the log.
export function retain(dir: string, state: string, cutoff: string): string[] {
  const done: string[] = [];
  const parts = dropParts(dir, cutoff);
  if (parts.length) done.push(`${parts.length} log parts`);
  const old = (at: unknown) => typeof at === 'string' && Date.parse(at) < Date.parse(cutoff);
  // Under the lock each writer of the file takes, so no line written meanwhile is lost.
  const drop = <T,>(file: string, what: string, lines: (file: string) => T[], stale: (lines: T[]) => ReadonlySet<T>) => existsSync(file) && edited(file, () => {
    const all = lines(file), gone = stale(all);
    if (!gone.size) return;
    writeFileAtomic(file, all.filter((l) => !gone.has(l)).map((l) => `${JSON.stringify(l)}\n`).join(''));
    done.push(`${gone.size} ${what}`);
  });
  const tasks = join(dir, 'tasks.jsonl');
  drop(tasks, 'task events', read, (events) => new Set(grouped(events.toSorted((x, y) => Date.parse(x.at) - Date.parse(y.at))).filter((es) => old(es.at(-1)?.at)).flat()));
  for (const [file, what] of [[join(state, 'sessions.jsonl'), 'session lines'], [join(dir, 'actions.jsonl'), 'recorded actions'], [join(dir, 'choices.jsonl'), 'choices'], [join(state, 'kaizen-auto.jsonl'), 'Kaizen cost lines']] as const) drop(file, what, rows<{ at: string }>, (lines) => new Set(lines.filter((l) => old(l.at))));
  const actions = names(dir).filter((name) => (/^actions-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1] ?? '\uffff') < cutoff.slice(0, 10));
  for (const name of actions) rmSync(join(dir, name), { force: true });
  if (actions.length) done.push(`${actions.length} action logs`);
  const setups = join(state, 'inventories');
  const inUse = new Set([...rows<{ inventory: string }>(tasks), ...rows<{ inventory: string }>(join(state, 'bench.jsonl'))].map((l) => `${l.inventory}.json`));
  // Only what keep writes (packages/monitor/src/inventory.mts), and nothing through a link.
  const written = lstatSync(setups, { throwIfNoEntry: false })?.isDirectory() ? names(setups).filter((name) => /^[0-9a-f]{12}\.json(?:\..+\.tmp)?$/.test(name)) : [];
  const unused = written.filter((name) => !inUse.has(name) && lstatSync(join(setups, name)).mtimeMs < Date.parse(cutoff));
  for (const name of unused) rmSync(join(setups, name), { force: true });
  if (unused.length) done.push(`${unused.length} inventories`);
  const salvaged = join(state, 'salvage');
  const gone = names(salvaged).filter((name) => lstatSync(join(salvaged, name)).mtimeMs < Date.parse(cutoff));
  for (const name of gone) rmSync(join(salvaged, name), { recursive: true, force: true });
  if (gone.length) done.push(`${gone.length} salvaged jobs`);
  return done;
}

// The runs (packages/flow/src/journal.mts) whose folders go, keptMs after: an ended run's end, but for one whose job jobs.json still holds, as the merge of its open pull request reads its verdicts (review-gate.mts), and a flow run with an open pull request (pullOpen), its recorded one or another of its branch, whose merge reads its journal, or with its worktree left, whose commits a poll still keeps by it (clearEndedRuns); a take's run (claimRun) with no active claim, once
// jobs.json no longer holds its job, after its release; any other open run without a claim, once
// jobs.json no longer holds its job (its end never written), after its start. A run with an active claim stays, and so does an unreadable one, for the owner to read: unreadable
// names each with its error.
export function expiredRuns(jobs: { job: string }[], now: number, keptMs: number, pullOpen: (run: RunState) => boolean): { runs: string[]; unreadable: { runId: string; error: string }[] } {
  const listed = new Set(jobs.flatMap((j) => [j.job, claimRun(j.job)]));
  const { runs, unreadable } = listRuns();
  return {
    runs: runs.filter((r) => {
      // An open flow run waits for its next step, a gate's decision too, however long: it holds its worktree and its issue's claim.
      const since = r.status === 'ended' ? (listed.has(r.runId) ? null : r.endedAt) : r.claim.active || listed.has(r.runId) || isFlowRun(r.runId) ? null : r.runId.endsWith('.take') ? r.claim.releasedAt : r.startedAt;
      return since !== null && now - Date.parse(since) >= keptMs && !(isFlowRun(r.runId) && (existsSync(flowWorktree(r.runId)) || (r.repo !== null && pullOpen(r))));
    }).map((r) => r.runId),
    unreadable,
  };
}

// Removes the folders of runs, each folded first, so tasks.jsonl, scores.jsonl and proposals.jsonl keep its history, and
// point-runs.jsonl its merge.before verdicts. Returns the runs removed and why each other one stayed.
export function sweepRuns(runs: string[]): { removed: string[]; kept: { run: string; why: string }[] } {
  const removed: string[] = [], kept: { run: string; why: string }[] = [];
  for (const run of runs) {
    try { foldRunToIndexes(run); keepPointRuns(run); rmSync(runDir(run), { recursive: true, force: true }); removed.push(run); } catch (e) { kept.push({ run, why: (e as Error).message }); }
  }
  return { removed, kept };
}
// The providers whose job folders lie in <state>/cedarloom/session/<provider>/.
export const UNLISTED_PROVIDERS = ['plain', 'terminal'];

// The paths every process of this user holds open, working folders included, from one lsof run; openPaths: none, logged, when lsof
// fails.
export const lsofPaths = () => heldPaths(exec(requireProgram('lsof'), ['-n', '-P', '-w', '-F', 'n']));
