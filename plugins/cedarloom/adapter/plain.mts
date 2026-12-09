// The plain runtime adapter (docs/runtime-adapters.md): runs one headless worker per job (`claude -p`, `codex exec` or `agy -p`) in a
// detached git worktree, with no runtime app.
// The other adapters share its result file parser; the terminal and Paseo runtimes (terminal.mts, paseo.mts) also share its worktree
// setup, brief and cleanup, exported here; the Orca, Herdr and T3 Code runtimes share its container removal.
// Usage: node plain.mts start --repo <path> --branch <name> [--base <name>] --brief-file <path> --host <host> --permission-mode <mode> [--model <model>] [--effort <level>] [--worktrees-beside-clone] | status <job> | stop <job> | cleanup <job>
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hookFreeGit } from '../skills/coordinate/delete-branch.mjs';
import { repoOf } from '../skills/coordinate/policy.mjs';
import { args, PROGRAMS, refuseBranchHooks, workerOf, type Worker } from './hosts.mts';

type Job = { job: string; pid: number; started: string; repo: string; worktree: string; branch: string };
export type Result = { pr: string | null; summary: string | null; followUps: string[]; parked: string[]; question: string | null; reason: string | null };

export const RESULT = '.cedarloom/result.json';
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The XDG spec ignores a relative XDG_STATE_HOME.
const STATE = process.env['XDG_STATE_HOME'];
// A runtime's folder of job folders: plain-adapter, terminal-adapter.
export const stateDir = (name: string) => join(STATE && isAbsolute(STATE) ? STATE : join(homedir(), '.local', 'state'), 'cedarloom', name);
const jobsDir = () => stateDir('plain-adapter');

// A program from an absolute folder of PATH, never by its bare name (docs/agents/git-and-processes.md, Program lookup).
export const program = (name: string) => {
  const found = (process.env['PATH'] ?? '').split(delimiter).filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, process.platform === 'win32' ? `${name}.exe` : name))
    .find((path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};

// The caller's GIT_* variables would point the worker at another repository; inside a git hook its -c settings go too.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
export const workerEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};

// The worker's Compose project, <repo>-<first 8 characters of the job id>: devcontainer up names the project after the worktree's
// folder, the same for every worker, and would attach one worker to another's container. Compose takes [a-z0-9_-] only.
export const composeProject = (repo: string, job: string) => `${basename(repo).toLowerCase().replace(/[^a-z0-9_-]/g, '')}-${job.slice(0, 8)}`.replace(/^[-_]+/, '');

// A worker shares the repository's git config: no hook, fsmonitor, replace ref or lazy fetch it configured runs here.
export const git = (dir: string, ...args: string[]) => hookFreeGit(dir)(...args).trim();

// The start time of pid, or null when no such process runs: a pid the system gave to another process after a restart has another start time.
// Linux: ticks since boot from /proc, which a clock step does not move. Elsewhere: the time ps reports.
export const startTime = (pid: number) => {
  if (process.platform === 'linux') {
    try {
      return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.split(' ')[19] ?? null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
  try {
    return execFileSync(program('ps'), ['-o', 'lstart=', '-p', String(pid)], { env: { TZ: 'UTC', LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL' }).trim() || null;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return null;
    throw e;
  }
};
const running = (job: Job) => startTime(job.pid) === job.started;
// The worker leads its own process group (detached), so the group id is its pid. False when the group is gone.
const signalGroup = (pid: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw e;
  }
};
const groupAlive = (pid: number) => signalGroup(pid, 0);

// The job record in root/<job>/job.json.
export const readJob = <T,>(root: string, id: string): T => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(root, id, 'job.json'), 'utf8')) as T;
};
export const writeJob = <T extends { job: string },>(root: string, record: T) => {
  writeFileSync(join(root, record.job, 'job.json.tmp'), `${JSON.stringify(record, null, 2)}\n`);
  renameSync(join(root, record.job, 'job.json.tmp'), join(root, record.job, 'job.json'));
};

// The URL of a pull request of the repository origin names, from its number or its URL; a URL of another repository or path is refused.
// shortcut: origin is read at status time and a worker can rewrite it, so this holds for an honest worker only; record the
// repository at start once result.pr drives an action.
function prOf(pr: unknown, origin: () => string): string {
  const host = (process.env['GH_HOST'] || 'github.com').toLowerCase();
  let repo: string;
  try {
    repo = repoOf(origin().trim());
  } catch (e) {
    throw new Error(`${RESULT}: pr not checked: ${(e as Error).message}`);
  }
  const url = typeof pr === 'string' ? /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]*)$/.exec(pr) : null;
  const n = Number.isSafeInteger(pr) && (pr as number) > 0 ? pr : url?.[1]?.toLowerCase() === host && url[2]?.toLowerCase() === repo.toLowerCase() ? url[3] : undefined;
  if (n === undefined) throw new Error(`${RESULT}: pr is no pull request URL or number of ${repo}`);
  return `https://${host}/${repo}/pull/${n as number | string}`;
}

// The worker writes the result file: a link or a FIFO in its place must not make this read follow it or wait. origin reads the
// URL of the job's origin, only for a pr.
export function readResult(worktree: string, origin: () => string): Result | null {
  let fd: number;
  try {
    fd = openSync(join(worktree, RESULT), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`${RESULT} unreadable: ${(e as Error).message}`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${RESULT} is no regular file`);
    const raw: unknown = JSON.parse(readFileSync(fd, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${RESULT} is no JSON object`);
    const r = raw as Record<string, unknown>;
    const text = (key: string) => {
      const v = r[key] ?? null;
      if (v !== null && typeof v !== 'string') throw new Error(`${RESULT}: ${key} is no string`);
      return v;
    };
    const followUps = r['followUps'] ?? [];
    if (!Array.isArray(followUps) || followUps.some((f) => typeof f !== 'string')) throw new Error(`${RESULT}: followUps is no list of strings`);
    const parked = r['parked'] ?? [];
    if (!Array.isArray(parked) || parked.some((f) => typeof f !== 'string')) throw new Error(`${RESULT}: parked is no list of strings`);
    const pr = r['pr'] ?? null;
    return { pr: pr === null ? null : prOf(pr, origin), summary: text('summary'), followUps: followUps as string[], parked: parked as string[], question: text('question'), reason: text('reason') };
  } finally {
    closeSync(fd);
  }
}

// The brief every worker reads from its worktree, where each host reads without asking; its prompt names it.
export const BRIEF = '.cedarloom/brief.md';
export const PROMPT = `Read ${BRIEF} in this folder and do what it says.`;
// Copies the open brief to BRIEF in the worktree. The worktree is the repository's: a tracked link at .cedarloom or at the brief must
// not send this write elsewhere.
export function writeBrief(worktree: string, brief: number) {
  const folder = join(worktree, '.cedarloom');
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error('.cedarloom in the worktree is no folder');
  writeFileSync(join(worktree, BRIEF), readFileSync(brief), { flag: 'wx' });
}

// What a runtime's launch gets: the job, its folder and worktree, the checked arguments, the worker they name, the other options
// and the brief, open for reading.
export type Started = { job: string; dir: string; worktree: string; repo: string; branch: string; worker: Worker; brief: number; values: Record<string, string | undefined> };

// A runtime's start: checks the arguments, fetches the branch or its base, adds the job's detached worktree in a new folder under
// root, or with --worktrees-beside-clone at <repo>.worktrees/<job> beside a new job folder under root, adds excluded (paths in the
// worktree) to the repository's info/exclude, refuses a Codex worker that could run hooks unreviewed, then runs launch, which starts
// the worker and writes job.json. A launch that throws takes the worktree and the job folder with it, unless its error sets keepJob.
// options: the runtime's own string options.
export function startJob(argv: string[], root: string, excluded: string[], launch: (s: Started) => void, options: string[] = []) {
  const strings = Object.fromEntries(['repo', 'branch', 'base', 'brief-file', 'host', 'permission-mode', 'model', 'effort', ...options].map((o) => [o, { type: 'string' as const }]));
  const { values: parsed } = parseArgs({ args: argv, options: { ...strings, 'worktrees-beside-clone': { type: 'boolean' } }, strict: true });
  const { 'worktrees-beside-clone': beside, ...rest } = parsed;
  const values = rest as Record<string, string | undefined>;
  const { repo, branch, base, 'brief-file': briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  if (values['permission-mode'] === undefined) throw new Error('usage: --permission-mode is required');
  const worker = workerOf(values);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  // Opened before git, so a missing file leaves no worktree.
  const brief = openSync(briefFile, 'r');
  // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
  git(repo, 'fetch', '--quiet', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);

  const job = randomUUID();
  const dir = join(root, job);
  // Beside the checkout's top folder as git resolves it, never inside a checkout --repo names a subfolder of; git makes the folders up to the worktree.
  const worktree = beside ? join(`${git(repo, 'rev-parse', '--show-toplevel')}.worktrees`, job) : join(dir, 'worktree');
  git(repo, 'worktree', 'add', '--quiet', '--detach', worktree, `refs/remotes/origin/${from}`);
  try {
    mkdirSync(dir, { recursive: true });
    // Keeps the runtime's files out of the worker's commits; info/exclude is shared by every worktree of the repository.
    const exclude = resolve(worktree, git(worktree, 'rev-parse', '--git-path', 'info/exclude'));
    let text = '';
    try {
      text = readFileSync(exclude, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const lines = text.split(/\r?\n/);
    const missing = excluded.map((path) => `/${path}`).filter((line) => !lines.includes(line));
    if (missing.length) {
      mkdirSync(dirname(exclude), { recursive: true });
      // No link in its place is followed: the worker shares this git directory.
      const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0));
      try {
        appendFileSync(fd, `${text && !text.endsWith('\n') ? '\n' : ''}${missing.map((line) => `${line}\n`).join('')}`);
      } finally {
        closeSync(fd);
      }
    }
    refuseBranchHooks(worker, worktree, dirname(git(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
    launch({ job, dir, worktree, repo, branch, worker, brief, values });
  } catch (e) {
    // A launch whose runtime may still run the worker throws with keepJob set: its job.json stays, for stop and cleanup.
    if ((e as { keepJob?: unknown }).keepJob) throw e;
    // No job.json means no later call can reach this job: undo it here.
    git(repo, 'worktree', 'remove', '--force', worktree);
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  closeSync(brief);
  return { job, worktree, branch };
}

function start(argv: string[]) {
  return startJob(argv, jobsDir(), [RESULT, BRIEF], ({ job, dir, worktree, repo, branch, worker, brief }) => {
    const cli = program(PROGRAMS[worker.host]);
    writeBrief(worktree, brief);
    // Detached: the worker outlives this call in its own process group.
    const log = openSync(join(dir, 'worker.log'), 'a');
    const child = spawn(cli, args(worker, 'print', PROMPT), { cwd: worktree, env: { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job) }, detached: true, stdio: ['ignore', log, log], windowsHide: true });
    // A spawn that fails emits 'error' later; the missing pid below reports it now.
    child.on('error', () => {});
    closeSync(log);
    if (child.pid === undefined) throw new Error(`${PROGRAMS[worker.host]} did not start`);
    const pid = child.pid;
    child.unref();
    try {
      // A worker that already ended has no start time and reads as ended, which status reports.
      writeJob(jobsDir(), { job, pid, started: startTime(pid) ?? '', repo, worktree, branch } satisfies Job);
    } catch (e) {
      signalGroup(pid, 'SIGKILL');
      throw e;
    }
  });
}

function status(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (running(job)) return { job: id, status: 'running', worktree: job.worktree, branch: job.branch, result: null };
  // A worker that ended without a result (a crash, a stop, a restart) failed.
  let result: Result | null;
  try {
    result = readResult(job.worktree, () => git(job.repo, 'remote', 'get-url', 'origin'));
  } catch (e) {
    return { job: id, status: 'failed', worktree: job.worktree, branch: job.branch, result: null, reason: (e as Error).message };
  }
  if (!result) return { job: id, status: 'failed', worktree: job.worktree, branch: job.branch, result: null, reason: `the worker ended without ${RESULT}` };
  return { job: id, status: result.reason === null ? 'done' : 'failed', worktree: job.worktree, branch: job.branch, result };
}

function stop(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!running(job)) return { job: id, stopped: false, reason: 'the worker is not running' };
  signalGroup(job.pid, 'SIGTERM');
  // Ten seconds for the worker and every process it started in its group, then SIGKILL for what ignores SIGTERM.
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && groupAlive(job.pid); i++) Atomics.wait(wait, 0, 0, 500);
  signalGroup(job.pid, 'SIGKILL');
  return { job: id, stopped: true };
}

// The Dev Container CLI labels each container with the folder it was started from.
const LOCAL_FOLDER = 'devcontainer.local_folder';
const CONTAINER_ID = /^[0-9a-f]{12,64}$/;
// Engine text goes into the cleanup output and the watcher's log: control and bidirectional characters go.
const shown = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');
type Inspected = { Id?: unknown; Name?: unknown; Config?: { Labels?: Record<string, unknown> | null } | null };
// The containers of `<engine> container inspect` output whose label is exactly one of folders. Docker prefixes names with "/".
export const containersOf = (inspected: Inspected[], folders: string[]) => inspected
  .filter((c): c is Inspected & { Id: string } => typeof c.Id === 'string' && CONTAINER_ID.test(c.Id) && folders.includes(c.Config?.Labels?.[LOCAL_FOLDER] as string))
  .map((c) => ({ id: c.Id, name: shown((typeof c.Name === 'string' ? c.Name.replace(/^\//, '') : '') || c.Id) }));

// The line of an engine's error that says what failed: a podman-docker shim prints a banner first.
const engineError = (e: unknown) => {
  const lines = String((e as { stderr?: string }).stderr || (e as Error).message).split('\n').map((l) => l.trim()).filter(Boolean);
  return shown(lines.find((l) => l.startsWith('Error')) ?? lines.at(-1) ?? '');
};

// Removes the containers a worker started from its worktree, running or not, with their anonymous volumes, then runs remove, which
// removes the worktree: they hold no work, and a stopped one can keep gigabytes of crash dumps. Called only once the worktree may go, so
// a kept worktree keeps the containers a person may open it in. freed names each removed container. unread is set, and nothing is
// removed, when an engine on PATH cannot be read (no daemon, a stopped machine): the caller keeps the job, so a later cleanup still finds
// the containers. A worktree without a dev container configuration skips the engines. A failure names the containers removed before it.
export function removeWithContainers(worktree: string, remove: () => void): { freed: { containers?: string[] }; unread?: string } {
  if (!isAbsolute(worktree)) throw new Error(`the worktree path ${worktree} is not absolute`);
  const configured = !existsSync(worktree) || existsSync(join(worktree, '.devcontainer.json')) || existsSync(join(worktree, '.devcontainer', 'devcontainer.json'))
    || (() => { try { return readdirSync(join(worktree, '.devcontainer')).some((d) => existsSync(join(worktree, '.devcontainer', d, 'devcontainer.json'))); } catch { return false; } })();
  // The worker's cwd is the real path, which the label then holds. Only the folders above the worktree are resolved, so a link in the
  // worktree's place leads nowhere, and the path resolves after the worktree is gone.
  const folders = [worktree];
  try { folders.push(join(realpathSync(dirname(worktree)), basename(worktree))); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const found: { engine: string; run: (...args: string[]) => string; id: string; name: string }[] = [];
  const unread: string[] = [];
  for (const engine of configured ? ['podman', 'docker'] : []) {
    let path: string;
    try { path = program(engine); } catch { continue; }
    // Two engines with two lookups and an inspect each stay inside the watcher's two minutes for an adapter call.
    const run = (...args: string[]) => execFileSync(path, args, { encoding: 'utf8', env: workerEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
    try {
      // The filter takes the exact value; containersOf checks it again on what inspect reports.
      const ids = [...new Set([...new Set(folders)].flatMap((folder) => run('ps', '-a', '-q', '--no-trunc', '--filter', `label=${LOCAL_FOLDER}=${folder}`).split('\n').map((l) => l.trim())))].filter((id) => CONTAINER_ID.test(id));
      if (ids.length) found.push(...containersOf(JSON.parse(run('container', 'inspect', ...ids)) as Inspected[], folders).map((c) => ({ engine, run, ...c })));
    } catch (e) {
      unread.push(`${engine}: ${engineError(e)}`);
    }
  }
  if (unread.length) return { freed: {}, unread: `containers not read, start the engine or take it off PATH: ${unread.join('; ')}` };
  const containers: string[] = [];
  try {
    for (const { engine, run, id, name } of found) {
      try {
        run('rm', '--force', '--volumes', id);
      } catch (e) {
        throw new Error(`${engine} rm ${name}: ${engineError(e)}`);
      }
      containers.push(`${engine} ${name}`);
    }
    remove();
  } catch (e) {
    if (containers.length) (e as Error).message += `; removed containers: ${containers.join(', ')}`;
    throw e;
  }
  return { freed: containers.length ? { containers } : {} };
}

// Removes the worktree, its containers and the folder of a job whose worker no longer runs, or refuses a worktree with uncommitted
// changes, untracked files or commits no origin branch holds.
export function removeJob(root: string, id: string, job: { repo: string; worktree: string }) {
  const refuse = (reason: string) => ({ job: id, removed: false, reason });
  if (existsSync(job.worktree)) {
    const changed = git(job.worktree, 'status', '--porcelain', '--untracked-files=all');
    if (changed) return refuse(`uncommitted changes in ${changed.split('\n').length} paths`);
    // Commits that no origin branch holds, as this clone last saw origin: a push updates that view.
    const unpushed = Number(git(job.worktree, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'));
    if (unpushed) return refuse(`${unpushed} commits that no origin branch holds`);
  }
  const { freed, unread } = removeWithContainers(job.worktree, () => {
    if (existsSync(job.worktree)) git(job.repo, 'worktree', 'remove', job.worktree);
    else git(job.repo, 'worktree', 'prune');
  });
  if (unread) return refuse(unread);
  rmSync(join(root, id), { recursive: true, force: true });
  return { job: id, removed: true, ...freed };
}

function cleanup(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (running(job)) return { job: id, removed: false, reason: 'the worker is running; stop it first' };
  return removeJob(jobsDir(), id, job);
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    const out = command === 'start' ? start(rest)
      : command === 'status' ? status(rest[0] ?? '')
      : command === 'stop' ? stop(rest[0] ?? '')
      : command === 'cleanup' ? cleanup(rest[0] ?? '')
      : (() => { throw new Error('usage: plain.mts start|status|stop|cleanup'); })();
    console.log(JSON.stringify(out));
    if ('removed' in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    // Text from git or the worker could steer the terminal: control characters go.
    console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = 2;
  }
}

// The watcher and the other adapters import from here; only the command line runs main.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) main();
