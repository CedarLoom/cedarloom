// The daily cleanup: worktrees, branches, containers, logs and old records.
import { existsSync, readdirSync, realpathSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { accountsMap } from '@cedarloom/config/config';
import { readAccounts } from '@cedarloom/config/provider-reads';
import { pickAccountsProvider } from '@cedarloom/contracts/accounts';
import { PROVIDERS, type Status } from '@cedarloom/contracts/session';
import { HOSTS } from '@cedarloom/hosts/registry';
import { imageRepository } from '@cedarloom/providers/sandbox/registry';
import { workerHost, workerTools } from '@cedarloom/providers/session/registry';
import { hookFreeGit } from '@cedarloom/shared/git';
import { requireProgram } from '@cedarloom/shared/lock';
import { sameRepo } from '@cedarloom/shared/repository';
import { configDirs, profilesNamed } from '@cedarloom/shared/state';
import { DISK_FLOOR, readHost } from '../capacity.mts';
import { cleanAgentWorktrees, cleanBranches, cleanUnlisted, expiredRuns, finished, inside, jobsAt, lsofPaths, mayUnmount, mergedLookup, pruneDependencies, pruneUnlisted, retire, salvageDue, staleContainers, sweepCompileCache, sweepConversations, sweepRuns, sweepSessions, unlisted, UNLISTED_PROVIDERS } from '../cleanup.mts';
import { record } from '../disk-use.mts';
import { cleaned, type Cleaned, cloneDir, cloneOf, COMMIT, cwds, DIR, exec, HOUR, loader, log, message, MISHAP, missingJob, readJobs, removals, repoConfig, repositoryOf, SALVAGE, VERSION, writeJobs } from '../common.mts';
import { missing } from '../dequeue.mts';
import { dropPointRuns } from '../point-runs.mts';
import { serves } from '../service.mts';
import { provider } from '../starts.mts';
import { retireUnused, takenBy, unusedFolders, unusedHeld } from '../unused-folders.mts';
const { jobContainers, removeContainers, removeFolderImages } = workerTools;

const openPaths = (kept: string) => {
  try { return lsofPaths(); } catch (e) { log(`cleanup: open files not read, ${kept} kept: ${message(e)}`, 'warn'); return undefined; }
};
const MIB = 2 ** 20;
const logRemovals = (at: string, out: { removed: { path: string; bytes: number }[]; failed: { path: string; why: string }[] }) => {
  for (const r of out.removed) log(`${at}: removed ${r.path} (${(r.bytes / MIB).toFixed(1)} MiB on disk)`);
  for (const f of out.failed) log(`${at}: ${f.path} not removed: ${f.why}`, 'warn');
};
// Free disk in bytes at path, null when it cannot be read.
export const freeAt = (path: string) => { try { const disk = statfsSync(path); return disk.bavail * disk.bsize; } catch { return null; } };
const GIB = 2 ** 30;
// The folders Orca makes its workspaces in by default, one per repository.
const orcaRepositories = () => { const root = join(homedir(), 'orca', 'workspaces'); try { return readdirSync(root).map((name) => join(root, name)); } catch { return []; } };

// The sweep of Claude Code's scratch folders in root, once its accounts provider named the session profiles.
function claudeSweep(root: string) {
  const accounts = accountsMap(loader(undefined, '{}').accounts);
  const from = pickAccountsProvider('claude', accounts);
  // A reading names the session profiles. No start asked for one yet, as after an update; none runs while host.json turns them off.
  if (!profilesNamed(from) && readHost(DIR)?.usage) readAccounts(['claude'], accounts);
  return (open: string[]) => sweepSessions(root, configDirs(), from, open, Date.now(), cwds);
}

// The daily cleanup, on this machine only: removes ended workers through the provider (their containers, running ones stopped first, and images too), also for a
// repository whose config is refused, as daysKept is the machine's; makes git forget its own worktrees whose folder is gone,
// removes merged agent worktrees and deletes local branches of merged pull requests in the watched clones that exist; it makes no clone and deletes none. In a finished worker
// it keeps it removes the dependency folders, and it removes the agents' old session scratch folders, and early the pushed clones of a local
// folder in one, and every pushed clone and the dependency folders once its project folder is gone; without lsof all of these stay. Work only
// this machine holds stays, listed in the log, until a built-in provider salvages it daysKept days after its pull request merged or
// closed (salvageDue), or daysKept days after the last change in the worktree of a job jobs.json does not list (quiet), and so do stopped containers outside the providers' state folders and low disk. Containers a worker
// started in the worktree of a plain job that no longer runs, or in a plain slot no job holds, go, running ones stopped first, and
// other stopped ones whose folder is gone a day after they stopped, each with the images built for it, and on those engines and containerEngine the shared dev container
// images and package cache volumes of the repositories it no longer covers; the images built for a workspace folder that is gone, beside a
// worktree of a watched clone or in Orca's workspaces, go too. watched: what the last poll watched; the
// repositories of jobs.json that it no longer watches (archived, switched off, no longer pushable) get the cleanup too. A job folder of
// UNLISTED_PROVIDERS that no jobs.json record lists goes through the provider's cleanup daysKept days after its last change. While
// scripts (monitor.scripts) is on, the mishap detectors run last. due: low disk, the run a low disk asked for, which can come each hour, so it
// reads one page of merged pull requests a repository, and leaves out the detectors and the disk use; asked, the run of cedarloom clean,
// which alone moves the unused folders of the state folder to the salvage. What a run keeps for the same reason as the last gets no line.
// Only the watcher of the installed service (serves) cleans outside its state folder; any other leaves out the session scratch folders, the
// shared images and volumes, the images of workspace folders elsewhere, and the agent worktrees and branches of clones elsewhere.
// between: called between two of its steps, with what writes jobs.json as it is then; it ends the watcher where a stop is pending.
export async function cleanup(watched: [string, string | undefined][], daysKept: number, scripts: boolean, containerEngine: string | null, due: 'daily' | 'low disk' | 'asked', between: (save?: () => void) => void = () => {}) {
  const before = freeAt(DIR), lowDisk = due === 'low disk';
  const { stays, keeps, done } = record(lowDisk);
  // The worktrees of jobs, and by its id where each job lies, for the disk use.
  const worktrees: string[] = [], places = new Map<string, string[]>();
  log(`cleanup started${lowDisk ? ': low disk' : ''}`);
  const installed = serves(DIR);
  if (!installed) stays('outside the state folder', 'not the installed service', `cleanup: not the watcher of the installed service, so only what belongs to ${join(DIR, '..')} is cleaned; left out: session scratch folders, shared images and volumes, images of workspace folders elsewhere, agent worktrees and branches of clones elsewhere`);
  // Whether this watcher may clean at path; without the installed service, not at one that is gone.
  const mayClean = (path: string) => { try { return installed || inside(realpathSync(path), realpathSync(join(DIR, '..'))); } catch { return false; } };
  // The folders that hold workspaces, for the images of one that is gone.
  const workspaces = new Set(orcaRepositories());
  const open = openPaths('dependency folders');
  const { jobs } = readJobs();
  const repos = new Map(watched.map(([repo, path]) => [repo.toLowerCase(), [repo, path] as const]));
  for (const job of jobs) if (!repos.has(job.repo.toLowerCase())) repos.set(job.repo.toLowerCase(), [job.repo, undefined]);
  const clones: string[] = [];
  for (const [repo, path] of repos.values()) {
    const at = `cleanup ${repo}`;
    // The workers need only daysKept, which the project config may not set: they go also when the repository's config is refused.
    try {
      const { daysKept: days } = loader(repo);
      for (const job of jobs.filter((j) => sameRepo(j.repo, repo) && !j.continued)) {
        between(() => writeJobs(jobs));
        try {
          let s: Status;
          try {
            s = provider(job.sessionProvider, 'status', job.job) as Status;
          } catch (e) {
            // A job with a pull request stays until its pull request's closed event is written (retireClosed).
            if (job.handled && job.count === undefined && (job.pr === undefined || job.closed) && missingJob(e)) {
              jobs.splice(jobs.indexOf(job), 1);
              log(`${at}: worker ${job.job}: state gone, removed from jobs.json`);
              continue;
            }
            throw e;
          }
          // A job whose worker has not finished, or whose pull request has no closed event yet, stays, so its pull request is not read.
          const ends = finished(job, s.status) && (job.pr === undefined || job.closed);
          const pr = job.pr === undefined || !ends ? null : repositoryOf(repo).pullRequest(repo, job.pr);
          const why = ends ? retire(job, s.status, pr?.state ?? null, Date.now(), days) : null;
          if (why) {
            // The provider refuses a running worker, an unfinished git operation and a worktree with uncommitted, untracked or unpushed
            // work; a built-in one salvages that work daysKept days after its pull request closed, and removes it then.
            const salvage = PROVIDERS.includes(job.sessionProvider) && salvageDue(job, pr?.state ?? null, pr?.closedAt ?? null, Date.now(), days) ? ['--salvage', join(SALVAGE, job.job)] : [];
            const out = provider(job.sessionProvider, 'cleanup', job.job, ...salvage) as Cleaned;
            if (out.removed) { log(`${at}: worker ${job.job}: ${why}, ${cleaned(out)}`); jobs.splice(jobs.indexOf(job), 1); continue; }
            keeps('job folders', job.job, out.reason ?? 'refused', `${at}: worker ${job.job}: ${why}, ${cleaned(out)}`, salvage.length > 0);
          }
          if (s.worktree) { worktrees.push(s.worktree); places.set(job.job, [s.worktree]); }
          // A provider without a worktree yet reports none.
          if (open && s.worktree) logRemovals(`${at}: worker ${job.job}`, pruneDependencies(job, s.status, s.worktree, s.sandbox, s.repo, hookFreeGit(s.worktree), open));
        } catch (e) { stays(`${job.job} error`, message(e), `${at}: worker ${job.job}: ${message(e)}`, 'warn'); }
      }
      writeJobs(jobs);
    } catch (e) { log(`${at}: workers not checked: ${message(e)}`, 'error'); }
    between();
    try {
      const read = repoConfig(repo);
      if (!read) { log(`${at}: no commits yet, skipped`); continue; }
      const { base } = read;
      const clone = cloneOf(repo, path, false);
      if (clone === undefined) continue;
      clones.push(clone);
      const git = hookFreeGit(clone);
      // A worktree of CedarLoom's own, in its state folder or beside the clone, whose folder is gone holds nothing; git marks it prunable.
      // Any other may only be out of reach, as on a disk that is not mounted, and git must know it once it is back.
      const own = [realpathSync(join(DIR, '..')), ...(installed ? [`${git('rev-parse', '--show-toplevel').trim()}.worktrees`] : [])];
      const worktrees = git('worktree', 'list', '--porcelain', '-z').split('\0\0').map((record) => record.split('\0'));
      for (const [line = ''] of worktrees) if (line.startsWith('worktree ')) workspaces.add(dirname(line.slice('worktree '.length)));
      const prunable = worktrees.filter((lines) => lines.some((l) => l.startsWith('prunable'))).map((lines) => lines[0]!.slice('worktree '.length));
      for (const gone of prunable.filter((path) => own.some((folder) => inside(path, folder)))) {
        try { git('worktree', 'remove', '--force', gone); log(`${at}: forgot worktree ${gone}, whose folder is gone`); } catch (e) { stays(gone, message(e), `${at}: worktree ${gone} not forgotten: ${message(e)}`, 'warn'); }
      }
      if (!mayClean(clone)) continue;
      // shortcut: the newest 5000 merged pull requests (100 while the disk is low); a branch merged before them stays, so raise the limit if such branches pile up.
      const mergedOf = mergedLookup(() => repositoryOf(repo).pullRequests(repo, { state: 'merged', limit: lowDisk ? 100 : 5000 })
        .filter((pr) => !pr.isCrossRepository && COMMIT.test(pr.headRefOid)));
      try {
        const agents = cleanAgentWorktrees(hookFreeGit, clone, mergedOf, cwds);
        if (agents.removed.length) log(`${at}: removed agent worktrees ${agents.removed.join(', ')}`);
        for (const k of agents.kept) stays(k.worktree, k.why, `${at}: kept agent worktree ${k.worktree}: ${k.why}`);
      } catch (e) { log(`${at}: agent worktrees not checked: ${message(e)}`, 'warn'); }
      const { deleted, kept } = cleanBranches(git, base, mergedOf);
      if (deleted.length) log(`${at}: deleted branches ${deleted.join('; ')}`);
      for (const k of kept) stays(`${repo} ${k.branch}`, k.why, `${at}: kept branch ${k.branch}: ${k.why}`);
    } catch (e) { log(`${at}: ${message(e)}`, 'warn'); }
  }
  const listed = new Set(jobs.map((j) => j.job));
  const roots = PROVIDERS.map((name) => join(DIR, '..', 'session', name));
  for (const name of UNLISTED_PROVIDERS) {
    const root = join(DIR, '..', 'session', name);
    try {
      const { removed, kept } = cleanUnlisted(root, listed, Date.now(), daysKept, () => openPaths(`unsaved work of ${name} job folders`), (id, salvage) => {
        between();
        const out = provider(name, 'cleanup', id, ...(salvage ? ['--salvage', join(SALVAGE, id)] : [])) as Cleaned;
        if (out.removed && (out.salvaged || out.containers && (out.containers.removed.length || out.containers.kept.length))) log(`cleanup: ${name} job folder ${id}: ${cleaned(out)}`);
        return out;
      });
      if (removed.length) log(`cleanup: ${name} job folders no jobs.json record lists, removed: ${removed.join(', ')}`);
      for (const k of kept) keeps('job folders', k.job, k.why, `cleanup: ${name} job folder ${k.job}, which no jobs.json record lists, kept: ${k.why}`, k.person);
      for (const { job, dir, made } of unlisted(root, listed)) {
        between();
        places.set(job, [dir]);
        let own: ReturnType<typeof made>;
        try { own = made(); } catch { continue; /* cleanUnlisted names it */ }
        if (own) { worktrees.push(own.worktree); if (!own.worktree.startsWith(dir)) places.set(job, [dir, own.worktree]); }
        try {
          if (own) logRemovals(`cleanup: ${name} job folder ${job}`, pruneUnlisted(job, own, root, () => jobsAt(roots), listed, (id) => provider(name, 'status', id) as Status, () => openPaths(`dependency folders of ${job}`)));
        } catch (e) { log(`cleanup: ${name} job folder ${job}: dependency folders kept: ${message(e)}`, 'warn'); }
      }
    } catch (e) { log(`cleanup: ${name} job folders not read: ${message(e)}`, 'warn'); }
  }
  between();
  try {
    const expired = expiredRuns(jobs, Date.now(), daysKept * HOUR * 24, ({ runId, repo: of, pr, branch }) => {
      const repo = of ?? '';
      try {
        return (pr !== null && repositoryOf(repo).pullRequest(repo, pr).state === 'OPEN')
          || (branch !== null && repositoryOf(repo).pullRequests(repo, { state: 'open', head: branch }).some((p) => p.headRefName === branch && !p.isCrossRepository));
      } catch (e) {
        try { if (missing(repo)) return false; } catch { /* Not known: the journal stays. */ }
        stays(`run ${runId}`, message(e), `cleanup: the pull request of ${repo} flow run ${runId} not read, its journal kept: ${message(e)}`, 'warn');
        return true;
      }
    });
    for (const u of expired.unreadable) stays(`run ${u.runId}`, u.error, `cleanup: run journal ${u.runId} unreadable, kept: ${u.error}`, 'warn');
    const { removed, kept } = sweepRuns(expired.runs);
    if (removed.length) log(`cleanup: run journals removed: ${removed.join(', ')}`);
    for (const k of kept) stays(`run ${k.run}`, k.why, `cleanup: run journal ${k.run} kept: ${k.why}`, 'warn');
  } catch (e) { log(`cleanup: run journals not read: ${message(e)}`, 'warn'); }
  try { dropPointRuns(loader().kaizen.unusedFenceDays, Date.now()); } catch (e) { log(`cleanup: old merge.before verdicts not deleted: ${message(e)}`, 'warn'); }
  between();
  // The containers a worker started in the worktree of a plain job that no longer runs, in a plain slot no job holds, or in another
  // folder that is gone, which no job's cleanup reaches (staleContainers), and the images built for them; then the shared images and
  // volumes of the repositories this cleanup does not cover, named from each clone it covers as devcontainer.mts names them from a
  // worker's worktree. A clone that exists but cannot be
  // named stops this step, so no image or volume of a watched repository goes for it; one not cloned yet has none.
  try {
    const plain = join(DIR, '..', 'session', 'plain');
    const covered = new Set([...repos.values()].map(([repo, path]) => cloneDir(repo, path)).filter((dir) => existsSync(dir)).map((dir) => imageRepository(dir)));
    const jobs = jobsAt(roots);
    const lines = removals(removeContainers(staleContainers(jobContainers(roots, undefined, (folder) => { const held = jobs.jobsOf(folder); return held.length === 1 ? held[0]?.id : undefined; }), Date.now(), plain, jobs, (id) => workerHost('plain').alive(id) === true), installed ? { watched: covered, engines: containerEngine === null ? [] : [containerEngine] } : undefined, installed ? undefined : new Set()));
    if (lines.length) log(`cleanup: worker containers: ${lines.join('; ')}`);
  } catch (e) { log(`cleanup: worker containers: ${message(e)}`, 'warn'); }
  const { images, kept } = removeFolderImages([...workspaces].filter((folder) => !mayUnmount(folder) && mayClean(folder)), ['podman', 'docker'], Date.now());
  if (images.length) log(`cleanup: ${images.length} images of workspace folders that are gone, removed: ${images.join(', ')}`);
  for (const line of kept) log(`cleanup: ${line}`, 'warn');
  // On macOS a removed image frees space in the Podman machine's disk alone, until the machine gives its free blocks back.
  if (process.platform === 'darwin' && images.some((image) => image.startsWith('podman '))) {
    try {
      const podman = requireProgram('podman');
      // The default machine's name ends in *.
      const machine = exec(podman, ['machine', 'list', '--format', '{{.Name}}\t{{.Running}}']).split('\n').find((line) => line.endsWith('\ttrue'))?.split('\t')[0]?.replace(/\*$/, '');
      if (machine) exec(podman, ['machine', 'ssh', machine, 'sudo fstrim /']);
    } catch (e) { log(`cleanup: the Podman machine's free space not given back: ${message(e)}`, 'warn'); }
  }
  for (const engine of ['podman', 'docker']) {
    let path: string;
    try { path = requireProgram(engine); } catch { continue; }
    try {
      const names = exec(path, ['ps', '-a', '--filter', 'status=exited', '--format', '{{.Names}}']).split('\n').filter(Boolean);
      if (names.length) stays(`${engine} containers`, names.join(', '), `cleanup: ${names.length} stopped ${engine} containers, not removed: ${names.join(', ')}`);
    } catch (e) { log(`cleanup: ${engine} containers not read: ${message(e)}`, 'warn'); }
  }
  if (installed && process.getuid) for (const { name, scratch } of Object.values(HOSTS)) if (scratch) try {
    between();
    const root = scratch.root(process.env), { folder } = scratch;
    const sweep = folder === null ? claudeSweep(root) : (open: string[]) => sweepConversations(root, folder, open, Date.now(), cwds);
    // Read again for each: the work above can take minutes.
    const openNow = openPaths(`${name} scratch folders`);
    if (openNow) {
      const swept = sweep(openNow);
      logRemovals('cleanup: session scratch', swept);
      for (const k of swept.kept) keeps('scratch', k.path, k.why, `cleanup: session scratch: kept clone ${k.path}: ${k.why}`);
    }
  } catch (e) { log(`cleanup: ${name} session scratch: ${message(e)}`, 'warn'); }
  try {
    for (const path of unusedFolders(join(DIR, '..'))) {
      between();
      const held = openPaths(path);
      if (!held) break;
      const kept = ({ why, person }: { why: string; person: boolean }) => keeps('unused folders', path, why, `cleanup: kept ${path}: ${why}`, person);
      try {
        const reads = { now: Date.now(), daysKept, held, taken: takenBy(roots, worktrees) };
        if (due !== 'asked') { kept(unusedHeld(path, reads) ?? { why: 'no part of CedarLoom uses it; cedarloom clean moves it to the salvage', person: true }); continue; }
        const out = retireUnused(path, SALVAGE, reads);
        for (const { id, out: job } of out.jobs) log(`cleanup: job ${id} of ${path}, which no part of CedarLoom uses: ${cleaned(job)}`);
        if ('moved' in out) log(`cleanup: ${path}, which no part of CedarLoom uses, moved to ${out.moved}`);
        else kept(out);
      } catch (e) { kept({ why: `not checked: ${message(e)}`, person: true }); }
    }
  } catch (e) { log(`cleanup: unused folders of the state folder: ${message(e)}`, 'warn'); }
  for (const path of new Set([DIR, ...clones])) {
    const free = freeAt(path);
    if (free === null) log(`cleanup: free disk at ${path} not read`, 'warn');
    else if (free < DISK_FLOOR) log(`cleanup: low disk: ${(free / GIB).toFixed(1)} GiB free at ${path}, under ${DISK_FLOOR / GIB}`, 'warn');
  }
  try {
    if (sweepCompileCache(join(DIR, '..', 'compile-cache'), VERSION)) log(`cleanup: compile cache emptied for plugin version ${VERSION}`);
  } catch (e) { log(`cleanup: compile cache: ${message(e)}`, 'warn'); }
  between();
  // The mishap detectors print a line per cause they recorded.
  if (scripts && !lowDisk) try { for (const line of exec(process.execPath, [MISHAP, 'detect']).split('\n').filter(Boolean)) log(`cleanup: mishap ${line}`); } catch (e) { log(`cleanup: mishaps not detected: ${message(e)}`, 'warn'); }
  const after = freeAt(DIR);
  let left = '';
  try {
    // All above runs before this call returns to its caller; the measuring goes on beside it.
    const { sizes } = await done(worktrees, places);
    left = `; left on disk: ${Object.entries(sizes).map(([kind, bytes]) => `${kind} ${bytes === null ? 'not read' : `${(bytes / GIB).toFixed(1)} GiB`}`).join(', ')}`;
  } catch (e) { log(`cleanup: disk use not measured: ${message(e)}`, 'warn'); }
  // Other programs write meanwhile, so this is what the machine gained, not the sum of what went.
  log(`cleanup done${before === null || after === null ? '' : `: freed ${(Math.max(0, after - before) / GIB).toFixed(1)} GiB, ${(after / GIB).toFixed(1)} GiB free`}${left}`);
}
