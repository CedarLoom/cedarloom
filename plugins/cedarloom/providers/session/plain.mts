// The plain session provider (docs/providers/session.md#the-plain-provider): runs one headless worker per job (`claude -p`, `codex exec` or `agy -p`) in a
// detached git worktree, with no app of its own.
// The other providers share its result file parser; the terminal provider (terminal.mts) also shares its worktree setup, brief and
// cleanup, exported here.
// Usage: node plain.mts capabilities --agent <agent> | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] [--worktree <path>] --brief-file <path> --agent <agent> --permission-mode <mode> [--model <model>] [--effort <level>] [--plugins <JSON list>] [--account <n>] --sandbox none|srt|podman|docker [--worktrees-beside-clone] [--read <folder>]... | regenerate --repo <path> --branch <name> --merge <commit> --spec-file <path> [--worktrees-beside-clone] | status <job> | stop <job> | pause <job> | resume <job> | cleanup <job> [--dry-run | --salvage <folder>]
// | continue <job> --agent <agent> --permission-mode <mode> [--model <model>] [--effort <level>] [--plugins <JSON list>] [--account <n>] --sandbox none|srt|podman|docker [--brief-file <path>]
// (run <output file> <cli> <worker> <sandbox> <sandbox job> [<account>]: the job's own process, which start launches)
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { executable, hookFreeGit } from '../../core/git.mts';
import { startTime } from '../../core/lock.mts';
import { claudeDependencyPluginDirs } from '../../core/skills.mts';
import { parseQuestion, type Question } from '../../core/question.mts';
import { checkFiled } from '../../core/journal.mts';
import { stateFolder, userFolder } from '../../core/state.mts';
import { PROVIDER_ENV } from '../../watcher/policy.mts';
import { links, originMatch } from '../../core/registry.mts';
import { configHome, containerLine, resolveConfig } from '../../core/config.mts';
import { MAX_STEPS } from '../../core/flow.mts';
import { accountsProvider } from '../accounts/contract.mts';
import { CSWAP_ACCOUNT, cswapAccount } from '../accounts/cswap.mts';
import { agent, workerOf, type Worker, type Agent, type WorkerProvider } from '../agent/contract.mts';
import { DEV_CONFIGS, ENGINE_VARS } from '../sandbox/container.mts';
import { CONTAINER_SANDBOXES, sandbox, type SandboxJob, type SandboxProvider, type Tokens } from '../sandbox/contract.mts';
import { proxyThread, startProxy } from '../sandbox/proxy.mts';
import { removeAppToken, writeAppToken } from '../sandbox/srt.mts';
import { apiBase, appSync, mintInChild, normalizeHost } from '../repository/github-app.mts';
import { cleanupMode, decide, type Mode } from './salvage.mts';
import type { Capabilities, SessionLink } from './run.mts';
import { VERDICTS } from '../../core/verdict.mts';
import { GATE_LOG, POINT_FILES } from '../../core/point-step.mts';

// A worker's job names its agent, the sandbox it runs in and the cswap account slot when isolated; a regenerate job runs regenerate.mts and no agent (script).
// app: the owner/repo a GitHub App's token was minted for at the start, which a continue mints for alone.
// given: the worktree is its caller's (start --worktree), which cleanup keeps: when the job took it (ISO), as the containers its worker
// started there are those created since.
// reads: the folders of earlier flow steps' outputs its worker reads (start --read), which continue gives it again.
type Job = { job: string; pid: number; started: string; repo: string; worktree: string; gitDir: string; branch: string; given?: string } & ({ agent: Agent; sandbox: string; account?: string; app?: string; reads?: string[] } | { script: true });
// rerun: why a red fix's build worker found no cause in the code, asking the watcher to rerun the failed runs; drafts: the watcher's weekly
// analysis's issue drafts (watcher/analyze.mts checks each) or the plan items of a scheduled maintain run or a builtin/maintain flow
// run's step (schedules.mts fileRunPlan), only where the file holds them.
export type Result = { pr: string | null; summary: string | null; followUps: string[]; question: Question | null; default: string | null; done: string | null; reason: string | null; rerun: string | null; drafts?: unknown[]; selectedIndex?: number; filed?: number[] };

export const RESULT = '.cedarloom/result.json';
// The title and fields of a flow run's pull request, which its build or fix step's worker writes (watcher/flow-runner.mts).
export const PR_FIELDS = '.cedarloom/pull-request.json';
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// An OpenCode session id as a shell word may hold it.
const OPENCODE_SESSION = /^ses_[A-Za-z0-9]{1,64}$/;
const STATE = stateFolder();
// A provider's folder of job folders: session/plain, session/terminal, session/orca.
export const stateDir = (name: string) => join(STATE, name);
const jobsDir = () => stateDir('session/plain');
// A job's temporary folder, the worker's TMPDIR: the usage scan finds the sessions of the external reviewers it starts there.
const tempOf = (id: string) => join(jobsDir(), id, 'tmp');

// A program from an absolute folder of PATH, never by its bare name (docs/agents/git-and-processes.md, Program lookup).
export const program = (name: string) => {
  const found = executable(name);
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};

// The repository name every shared dev container image (devcontainer.mts) starts with, after the engine's localhost/ (Podman).
export const IMAGE_PREFIX = 'cedarloom-';
// The package cache volume of a shared image repository (devcontainer.mts imageRepository), or the one its container sandbox's jobs
// share apart from it (SANDBOX_PACKAGES).
const PACKAGES_SUFFIX = '-packages';
const SANDBOX_PACKAGES = '-sandbox';
export const packagesVolume = (repository: string, sandbox = false) => `${repository}${sandbox ? SANDBOX_PACKAGES : ''}${PACKAGES_SUFFIX}`;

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

// A full commit id, as --merge takes it.
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Checks a start's --merge value: none, or a full commit id.
export function mergeArg(commit: string | undefined) {
  if (commit !== undefined && !COMMIT.test(commit)) throw new Error('usage: --merge must be a full commit id');
}

// Merges commit, which the repository holds, into the worktree and stops before the merge commit: the worktree is mid-merge, with
// the conflicts left for the worker. A merge that fails other than at its conflicts throws, and so does one that leaves no merge in
// progress, as for a head that already holds commit.
export function mergeInto(worktree: string, commit: string) {
  const merging = () => { try { return git(worktree, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD') === commit; } catch { return false; } };
  try { git(worktree, 'merge', '--quiet', '--no-commit', '--no-ff', commit); } catch (e) {
    // Exit 1 with MERGE_HEAD written: the merge stopped at its conflicts.
    if ((e as { status?: number }).status === 1 && merging()) return;
    throw e;
  }
  if (!merging()) throw new Error(`merging ${commit} left no merge in progress: the head already holds it`);
}

const psBin = () => { try { return program('ps'); } catch (e) { if (existsSync('/bin/ps')) return '/bin/ps'; throw e; } };
export { startTime };
// A leader that exited is no longer running while it waits to be reaped, which nothing does in a container without an init.
export const running = (job: { pid: number; started: string }) => startTime(job.pid, { excludeExited: true }) === job.started;
// The worker leads its own process group (detached), so the group id is its pid. False when the group is gone: macOS answers EPERM for a
// group of zombies only.
export const signalGroup = (pid: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ESRCH' || (code === 'EPERM' && !othersInGroup(pid))) return false;
    throw e;
  }
};
export const groupAlive = (pid: number) => signalGroup(pid, 0);
// Whether a live process other than this one is in process group pgid; a zombie counts as gone. Linux: /proc, which a container
// image without ps has. Elsewhere: ps.
const othersInGroup = (pgid: number) => {
  if (process.platform === 'linux') {
    return readdirSync('/proc').some((pid) => {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false;
      let fields: string[] | undefined;
      try { fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.split(' '); } catch { return false; /* ended since the listing */ }
      return fields?.[2] === String(pgid) && fields[0] !== 'Z' && fields[0] !== 'X';
    });
  }
  // ps runs in this group too: its own line is left out.
  const ps = spawnSync(psBin(), ['-A', '-o', 'pid=', '-o', 'pgid=', '-o', 'state='], { env: { LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  if (ps.error) throw ps.error;
  if (ps.status !== 0) throw new Error(`ps exited with ${ps.signal ?? ps.status}`);
  return ps.stdout.split('\n').some((line) => {
    const [pid, group, state] = line.trim().split(/\s+/);
    return Number(pid) !== process.pid && Number(pid) !== ps.pid && group === String(pgid) && !state?.startsWith('Z');
  });
};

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
  let matched: ReturnType<typeof originMatch>;
  try {
    matched = originMatch(origin().trim());
  } catch (e) {
    throw new Error(`${RESULT}: pr not checked: ${(e as Error).message}`);
  }
  if (matched === undefined) throw new Error(`${RESULT}: pr not checked: origin's URL names no repository on a configured host`);
  const { repo, links } = matched;
  const link = typeof pr === 'string' ? links.parseWebUrl(pr) : undefined;
  const n = Number.isSafeInteger(pr) && (pr as number) > 0 ? pr as number : link?.kind === 'pullRequest' && link.repo.toLowerCase() === repo.toLowerCase() ? link.number : undefined;
  if (n === undefined) throw new Error(`${RESULT}: pr is no pull request URL or number of ${repo}`);
  return links.webUrl(repo, { kind: 'pullRequest', number: n });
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
    const drafts = r['drafts'];
    if (drafts !== undefined && !Array.isArray(drafts)) throw new Error(`${RESULT}: drafts is no list`);
    const pr = r['pr'] ?? null;
    const selectedIndex = r['selectedIndex'] ?? null;
    if (selectedIndex !== null && !(Number.isSafeInteger(selectedIndex) && (selectedIndex as number) >= 0)) throw new Error(`${RESULT}: selectedIndex is no whole number from 0`);
    // The issues a flow step's worker filed, which a chain's next run starts on once the watcher checked each.
    const filed = r['filed'];
    if (filed !== undefined) try { checkFiled(filed); } catch (e) { throw new Error(`${RESULT}: ${(e as Error).message}`); }
    const rawQuestion = r['question'];
    let question: Question | null = null;
    if (rawQuestion !== undefined && rawQuestion !== null) {
      try { question = parseQuestion(rawQuestion); } catch (e) { throw new Error(`${RESULT}: ${(e as Error).message}`); }
    }
    return { pr: pr === null ? null : prOf(pr, origin), summary: text('summary'), followUps: followUps as string[], question, default: text('default'), done: text('done'), reason: text('reason'), rerun: text('rerun'), ...(drafts === undefined ? {} : { drafts }), ...(selectedIndex === null ? {} : { selectedIndex: selectedIndex as number }), ...(filed === undefined ? {} : { filed: filed as number[] }) };
  } finally {
    closeSync(fd);
  }
}

// The brief every worker reads from its worktree, where each agent reads without asking; its prompt names it.
export const BRIEF = '.cedarloom/brief.md';
export const PROMPT = `Read ${BRIEF} in this folder and do what it says.`;
// The worktree files of a job, which each start puts in the git folder's info/exclude, so commits and cleanup's count leave them out;
// with the local folders the maintain and backlog skills keep, which they then add no line for.
export const EXCLUDED = [RESULT, BRIEF, VERDICTS, POINT_FILES, GATE_LOG, PR_FIELDS, '.cedarloom/knowledge/', '.cedarloom/backlog/'];
// The text of the brief file at path; a blank one starts no worker, which would idle on it. Every provider reads its brief here.
export function readBrief(path: string) {
  const text = readFileSync(path, 'utf8');
  if (!text.trim()) throw new Error(`brief-empty: the brief file ${path} holds no text`);
  return text;
}

// Writes the brief's text to BRIEF in the worktree. The worktree is the repository's: a tracked link at .cedarloom or at the brief
// must not send this write elsewhere.
export function writeBrief(worktree: string, brief: string) {
  const folder = join(worktree, '.cedarloom');
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error('.cedarloom in the worktree is no folder');
  writeFileSync(join(worktree, BRIEF), brief, { flag: 'wx' });
}

// The plugin folder paths of a --plugins value, a JSON list of absolute folder paths; none when it is not given.
export function pluginsOf(given: string | undefined): string[] {
  if (given === undefined) return [];
  let list: unknown;
  try { list = JSON.parse(given); } catch { list = null; }
  if (
    !Array.isArray(list)
    || list.some((p) =>
      typeof p !== 'string'
      || !isAbsolute(p)
      || p.endsWith('/')
      || p.endsWith('\\')
      || resolve(p) === sep
      || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(p)
      || p.split(/[\\/]/).some((part) => part === '.' || part === '..'))
  ) {
    throw new Error('usage: --plugins must be a JSON list of absolute plugin folder paths');
  }
  return list as string[];
}

// Verifies each folder path from --plugins is an existing non-symlink directory (not filesystem root) and resolves its real path.
export function pluginDirs(plugins: string[], boxName?: string): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  for (const p of plugins) {
    let realPath: string | null = null;
    try {
      const normalized = isAbsolute(p) ? resolve(p) : '';
      if (normalized && normalized !== sep) {
        const st = lstatSync(normalized);
        if (st.isDirectory()) {
          const resolved = realpathSync(normalized);
          if (resolved !== sep) realPath = resolved;
        }
      }
    } catch { /* missing or unreadable: refused below */ }
    if (!realPath) {
      if (boxName) throw refusal(`refused start: ${boxName}: plugin folder ${p} is not an existing directory`);
      throw new Error(`--plugins folder ${p} is not an existing directory`);
    }
    if (!seen.has(realPath)) {
      seen.add(realPath);
      dirs.push(realPath);
    }
  }
  return dirs;
}

// Commands no worker runs, each reaching past its own job: git stash and git gc act on the git folder every worktree of the clone
// shares, gh pr merge is the owner's merge, and podman system reset removes every container and image of the machine.
const DENY = ['git stash', 'git gc', 'gh pr merge', 'podman system reset'].map((command) => `Bash(${command}:*)`);
// The plugin every worker loads.
export const CEDARLOOM = 'cedarloom@cedarloom';

// Drops CLAUDE_CONFIG_DIR when launching through cswap run so cswap does not warn about a preset value it overrides anyway.
const withoutClaudeConfigDir = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'CLAUDE_CONFIG_DIR'));

// Checks an optional --account option: valid for Claude Code under sandbox none only, a positive cswap slot number, with cswap on PATH.
export function accountOf(worker: Worker, value: string | undefined, boxName = 'none'): string | undefined {
  if (value === undefined) return undefined;
  if (worker.agent !== 'claude') throw new Error('usage: --account is for claude only');
  if (boxName !== 'none') throw new Error(`usage: --account requires --sandbox none, not ${boxName}`);
  const id = cswapAccount(value);
  program('cswap');
  return id;
}

// A Claude Code worker's settings, passed with --settings, which outranks the user's, project's and local settings key by key: DENY,
// and each plugin claude plugin list knows in worktree switched off but CedarLoom (and any extraEnabled ids bench passes).
// Extension agent plugins load via --plugin-dir. When account is set, lists plugins inside that cswap session profile (never
// leaking cswap stderr/emails on failure) and switches every non-builtin profile plugin off, because CedarLoom and extension
// agent plugins load via --plugin-dir. Claude Code's own plugins (@builtin) stay as they are. A listing that fails fails the start.
// reads: the folders of earlier flow steps' outputs (start --read): a Read allow rule and an Edit deny rule of each, and no working folder.
export function workerSettings(worktree: string, extraEnabled: string[] = [], ms = 60_000, account?: string, reads: string[] = []) {
  let raw: string;
  if (account !== undefined) {
    const cmd = accountsProvider('cswap').wrap!(account, ['plugin', 'list', '--json']);
    try {
      raw = execFileSync(cmd.file, cmd.args, { cwd: worktree, env: withoutClaudeConfigDir(workerEnv()), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
    } catch (e) {
      const err = e as { code?: unknown; status?: number | null; signal?: string | null; killed?: boolean };
      if (err.code === 'ETIMEDOUT' || err.killed) throw new Error(`cswap run ${account} --require-session plugin list ran past ${Math.ceil(ms / 1000)} s`);
      if (typeof err.status === 'number') throw new Error(`cswap run ${account} --require-session failed with exit status ${err.status}`);
      if (err.signal) throw new Error(`cswap run ${account} --require-session ended with ${err.signal}`);
      throw new Error(`cswap run ${account} --require-session failed`);
    }
  } else {
    raw = execFileSync(program('claude'), ['plugin', 'list', '--json'], { cwd: worktree, env: workerEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  }
  let listed: unknown;
  try { listed = JSON.parse(raw); } catch {
    throw new Error(account !== undefined ? `cswap run ${account} --require-session plugin list --json printed no JSON` : 'claude plugin list --json printed no JSON');
  }
  if (!Array.isArray(listed) || listed.some((p) => typeof (p as { id?: unknown } | null)?.id !== 'string')) throw new Error('claude plugin list --json printed no list of plugins with ids');
  const off = (listed as { id: string }[]).map((p) => p.id).filter((id) => !id.endsWith('@builtin'));
  const on = account !== undefined ? [] : [CEDARLOOM, ...extraEnabled];
  return { permissions: { deny: [...DENY, ...reads.map((folder) => `Edit(/${folder}/**)`)], ...(reads.length ? { allow: reads.map((folder) => `Read(/${folder}/**)`) } : {}) }, enabledPlugins: Object.fromEntries([...off.map((id) => [id, false]), ...on.map((id) => [id, true])]) };
}

// Refuses a start --read folder that is no absolute path of a folder, or a link, or that holds or lies in the session providers' job
// folders or the user's CedarLoom config folder: a worker reads each.
export function checkReads(reads: readonly string[]) {
  // Each by its real path and as given, as a folder not made yet has no real path to compare.
  const closed = [join(STATE, 'session'), userFolder()].flatMap((p) => [realOr(p), resolve(p)]);
  for (const folder of reads) {
    if (!isAbsolute(folder) || !lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`usage: --read ${folder}: must be the absolute path of a folder, no link`);
    if ([realOr(folder), resolve(folder)].some((found) => closed.some((c) => inside(found, c) || inside(c, found)))) throw new Error(`usage: --read ${folder}: holds or lies in the session providers' job folders or the CedarLoom config folder`);
  }
}

// What a provider's launch gets: the job, its folder and worktree, the checked arguments, the worker they name, the other options
// and the brief's text.
// reads: the folders start --read names, each a real folder: the outputs of earlier flow steps, which the worker reads and never writes.
export type Started = { job: string; dir: string; worktree: string; gitDir: string; repo: string; branch: string; worker: Worker; brief: string; values: Record<string, string | undefined>; given: string | undefined; reads: string[] };

// A provider's start: checks the arguments, refuses a Codex worker that could run hooks unreviewed, and prepares the job (prepareJob,
// or adoptJob for a worktree its caller made, --worktree) with launch, which starts the worker and writes job.json.
// options: the provider's own string options. refuse: the provider's own refusals of the worker and options, before any git work; it
// answers whether the job gets a clone of its own ({ clone: true, provider }) or a linked worktree (false).
export function startJob(argv: string[], root: string, excluded: string[], launch: (s: Started) => void, options: string[] = [], refuse: (worker: Worker, values: Record<string, string | undefined>) => false | { clone: true; provider: string } = () => false) {
  const strings = Object.fromEntries(['repo', 'branch', 'base', 'merge', 'worktree', 'brief-file', 'agent', 'permission-mode', 'model', 'effort', ...options].map((o) => [o, { type: 'string' as const }]));
  const { values: parsed } = parseArgs({ args: argv, options: { ...strings, 'worktrees-beside-clone': { type: 'boolean' }, read: { type: 'string', multiple: true } }, strict: true });
  const { 'worktrees-beside-clone': beside, read: reads = [], ...rest } = parsed;
  checkReads(reads);
  const values = rest as Record<string, string | undefined>;
  const { repo, branch, base, merge, worktree: given, 'brief-file': briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  if (values['permission-mode'] === undefined) throw new Error('usage: --permission-mode is required');
  if (given !== undefined && (!isAbsolute(given) || base !== undefined || merge !== undefined || beside)) throw new Error('usage: --worktree takes an absolute path, without --base, --merge or --worktrees-beside-clone');
  mergeArg(merge);
  const worker = workerOf(values);
  refuseHooksOff(worker);
  const clone = refuse(worker, values);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  // Read before git, so a missing or blank file leaves no worktree.
  const brief = readBrief(briefFile);
  const started = (job: string, dir: string, worktree: string, gitDir: string) => {
    agent(worker.agent).refuseBranchHooks(worktree, mainCheckout(repo));
    launch({ job, dir, worktree, gitDir, repo, branch, worker, brief, values, given: given === undefined ? undefined : new Date().toISOString(), reads });
  };
  const { job, worktree } = given === undefined ? prepareJob({ repo, from, merge, beside, root, excluded, clone }, started) : adoptJob({ repo, worktree: given, root, excluded, clone }, started);
  return { job, worktree, branch };
}

// The main checkout of the clone repo names, from the clone and never from a worker's worktree.
const mainCheckout = (repo: string) => dirname(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'));

// A sandboxed job's worktree is a clone of its own (prepareJob); every other job's is a linked worktree of the clone.
const cloned = (job: { sandbox?: string }) => job.sandbox !== undefined && job.sandbox !== 'none';

// Removes a job's worktree after its checks: a clone of its own as a folder, a linked worktree through git with --force (salvage.mts
// decide), or git's record of one that is gone.
function dropWorktree(repo: string, worktree: string, clone: boolean) {
  if (clone) rmSync(worktree, { recursive: true, force: true });
  else if (existsSync(worktree)) git(repo, 'worktree', 'remove', '--force', worktree);
  else git(repo, 'worktree', 'prune');
}

// Why the git of a job's own clone at worktree points elsewhere, or null: the worktree is no real folder, its .git is a link, a file or
// missing, its objects are a link, hold one or borrow another repository's, or git's top, git folder or common git folder is not the
// worktree's own.
function foreignGit(worktree: string) {
  // A slot that is a link would send the checks, the salvage and the removal to the folder it names.
  if (!lstatSync(worktree).isDirectory()) return 'its worktree is no folder: a link or a file points elsewhere';
  const top = realpathSync(worktree);
  let folder = false;
  try { folder = lstatSync(join(worktree, '.git')).isDirectory(); } catch { /* none: git would find a repository above it */ }
  if (!folder) return 'its .git is no folder: a link, a file or its absence points git elsewhere';
  // The salvage's git add writes loose objects: a link in the object folder would send them elsewhere.
  const objects = join(worktree, '.git', 'objects');
  const link = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
  let entries: string[] = [];
  try { entries = readdirSync(objects); } catch { /* checked below */ }
  if ([objects, ...entries.map((name) => join(objects, name))].some(link)) return 'its .git/objects holds a link, which would send git\'s writes elsewhere';
  // prepareJob writes no alternates file: one, a broken link too, reads objects another repository's gc can delete.
  let alternates = false;
  try { lstatSync(join(objects, 'info', 'alternates')); alternates = true; } catch { /* none */ }
  if (alternates) return 'its .git/objects/info/alternates borrows objects from another repository, which a job clone never does: salvage or remove it by hand';
  let real = '';
  try { real = realpathSync(objects); } catch { /* none: refused below */ }
  if (dirname(real) !== join(top, '.git')) return 'its .git/objects is not its own folder';
  if (git(worktree, 'rev-parse', '--show-toplevel') !== top || git(worktree, 'rev-parse', '--absolute-git-dir') !== join(top, '.git')) return 'its git config moves its work tree or git folder elsewhere (core.worktree)';
  // A commondir file makes git read and write the objects, refs and config of the folder it names.
  if (git(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir') !== join(top, '.git')) return 'its .git/commondir sends git\'s objects, refs and config elsewhere';
  return null;
}

// Whether an origin URL carries a credential: an http(s) URL with any user part, or a URL with a password. An SSH user name, as git@,
// carries none.
const credentialed = (url: string) => /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(url) && (/^https?:/i.test(url) || /^[a-z][a-z0-9+.-]*:\/\/[^/?#@]*:[^/?#]*@/i.test(url));

// The lowest free slot of parent: the folder slot(n) names that this call makes, so two starts never take one. A slot frees when its
// worktree is removed (dropWorktree), so a later job gets the same path and the compile caches keyed by it hit.
function claimSlot(parent: string, slot: (n: number) => string) {
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  for (let n = 1; ; n++) {
    try {
      mkdirSync(join(parent, slot(n)), { mode: 0o700 });
      return join(parent, slot(n));
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
}

// A job's agent-free part: fetches from, adds the job's detached worktree at it in the lowest free slot of the clone, slots/<clone>/<n>
// under root (the clone's folder name and a hash of its path), or with beside <repo>.worktrees/slot-<n>, beside a new job folder under
// root, with merge merges that commit in (mergeInto), adds excluded (paths in the worktree) to its info/exclude, then runs launch. With
// clone the worktree is a repository of its own, with origin's URL and a fetch of the clone's remote-tracking refs alone. It holds
// every object those refs reach, so no gc in the clone breaks it. What the worker writes, objects and refs included, stays in its own git
// folder, and the clone is never written. Otherwise it is a linked worktree, which shares the clone's git folder. launch gets the
// worktree's git folder, read before anything runs in it, for job.json's gitDir (salvage.mts Checkout). A launch that throws takes
// the worktree and the job folder with it, unless its error sets keepJob.
function prepareJob({ repo, from, merge, beside, root, excluded, clone }: { repo: string; from: string; merge: string | undefined; beside: boolean | undefined; root: string; excluded: string[]; clone: false | { clone: true; provider: string } }, launch: (job: string, dir: string, worktree: string, gitDir: string) => void) {
  // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
  git(repo, 'fetch', '--quiet', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);

  const job = randomUUID();
  const dir = join(root, job);
  // The job's own clone takes origin's URL into its config, which its worker reads: one that carries a credential is refused, and a
  // GitHub SSH origin whose ssh -G target matches the gh host is rewritten to its HTTPS clone URL so the job token pushes.
  const rawOrigin = clone ? git(repo, 'remote', 'get-url', 'origin') : '';
  if (credentialed(rawOrigin)) throw refusal('refused start: the origin URL of the clone carries a user name or password, which the sandboxed worker would read: remove it from the URL');
  const origin = clone ? sandboxOrigin(repo, rawOrigin, clone.provider) : rawOrigin;
  if (clone) refuseOtherOrigin(origin, clone.provider);
  // The checkout's top folder as git resolves it, never a subfolder --repo may name.
  const top = git(repo, 'rev-parse', '--show-toplevel');
  // The job folder first, private, before git makes anything in it; then the slot, which git takes as the empty folder it is.
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let worktree: string;
  try {
    worktree = beside ? claimSlot(`${top}.worktrees`, (n) => `slot-${n}`) : claimSlot(join(root, 'slots', `${basename(top)}-${createHash('sha256').update(top).digest('hex').slice(0, 12)}`), String);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  try {
    if (!clone) git(repo, 'worktree', 'add', '--quiet', '--detach', worktree, `refs/remotes/origin/${from}`);
    if (clone) {
      const head = git(repo, 'rev-parse', '--verify', `refs/remotes/origin/${from}^{commit}`);
      git(repo, 'init', '--quiet', worktree);
      git(worktree, 'remote', 'add', 'origin', origin);
      // Only the clone's remote-tracking refs and the objects they reach, from its top, as git fetch takes no subfolder of a checkout.
      // No local branch, tag or alternates file of the clone comes along.
      git(worktree, 'fetch', '--quiet', '--no-tags', top, '+refs/remotes/origin/*:refs/remotes/origin/*');
      git(worktree, 'update-ref', `refs/remotes/origin/${from}`, head);
      // The clone's own origin/HEAD where the job has its ref, else the base, which salvage needs.
      let originHead = `refs/remotes/origin/${from}`;
      try {
        const own = git(repo, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
        if (own.startsWith('refs/remotes/origin/')) {
          git(worktree, 'rev-parse', '--verify', '--quiet', `${own}^{commit}`);
          originHead = own;
        }
      } catch { /* no origin/HEAD in the clone, or none the job has: the base */ }
      git(worktree, 'symbolic-ref', 'refs/remotes/origin/HEAD', originHead);
      git(worktree, 'checkout', '--quiet', '--detach', head);
    }
    const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
    if (merge !== undefined) mergeInto(worktree, merge);
    excludeIn(worktree, excluded);
    launch(job, dir, worktree, gitDir);
  } catch (e) {
    // A launch whose provider may still run the worker throws with keepJob set: its job.json stays, for stop and cleanup.
    if ((e as { keepJob?: unknown }).keepJob) throw e;
    // No job.json means no later call can reach this job: undo it here. Nothing ran in the worktree yet, and the slot may be an empty
    // folder git never took: it goes as a folder, and git forgets a linked worktree it added.
    try {
      rmSync(worktree, { recursive: true, force: true });
      if (!clone) git(repo, 'worktree', 'prune');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    throw e;
  }
  return { job, worktree };
}

// Keeps the provider's files (excluded, paths in the worktree) out of the worker's commits through the worktree's info/exclude, which a
// linked worktree shares with every worktree of the repository.
export function excludeIn(worktree: string, excluded: string[]) {
  const exclude = resolve(worktree, git(worktree, 'rev-parse', '--git-path', 'info/exclude'));
  let text = '';
  try {
    text = readFileSync(exclude, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const lines = text.split(/\r?\n/);
  const missing = excluded.map((path) => `/${path}`).filter((line) => !lines.includes(line));
  if (!missing.length) return;
  mkdirSync(dirname(exclude), { recursive: true });
  // No link in its place is followed: the worker shares this git directory.
  const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0));
  try {
    appendFileSync(fd, `${text && !text.endsWith('\n') ? '\n' : ''}${missing.map((line) => `${line}\n`).join('')}`);
  } finally {
    closeSync(fd);
  }
}

// The brief and result files an earlier job left in worktree, which writeBrief would refuse and status would read as the next job's: they
// go only inside a real .cedarloom folder, so a link there sends no removal elsewhere.
export function clearRun(worktree: string) {
  let folder = false;
  try { folder = lstatSync(join(worktree, '.cedarloom')).isDirectory(); } catch { /* none: writeBrief makes it */ }
  if (folder) for (const file of [BRIEF, RESULT]) rmSync(join(worktree, file), { force: true });
}

// A job in worktree, a worktree its caller made (start --worktree), which the job never removes: no fetch, no slot and no git work but
// the exclude lines and, under a sandbox, the origin URL. worktree must be the top folder of a git worktree, no link, outside the
// session providers' own folders (every built-in provider's job folders and slots, and the slots beside the clone, whose git folders a
// sandboxed worker may have written), and no other job of the provider may hold it, ended or not, until its cleanup. With clone (a sandbox) it must be a repository of its own (foreignGit) that is not repo's clone and has no
// linked worktree, as the sandboxed worker writes its git folder, hooks and config included, and git outside the sandbox must never
// read them; its origin URL carries no credential, and a GitHub SSH origin becomes its HTTPS URL as prepareJob gives a job clone, back
// as it was when the launch fails. Otherwise it may be a linked worktree of repo's clone too. A repository of its own has repo's origin,
// which the tokens and the result's pull request are for. The brief and result an earlier job left go (clearRun). A launch that throws
// takes the job folder alone.
function adoptJob({ repo, worktree, root, excluded, clone }: { repo: string; worktree: string; root: string; excluded: string[]; clone: false | { clone: true; provider: string } }, launch: (job: string, dir: string, worktree: string, gitDir: string) => void) {
  let top = '';
  try { if (lstatSync(worktree).isDirectory()) top = realpathSync(git(worktree, 'rev-parse', '--show-toplevel')); } catch { /* refused below */ }
  if (top !== realOr(worktree)) throw new Error(`--worktree ${worktree} is no top folder of a git worktree`);
  // The session providers' folders hold every built-in provider's job folders and slots.
  if ([dirname(root), `${mainCheckout(repo)}.worktrees`].some((own) => inside(top, realOr(own)))) throw new Error(`--worktree ${worktree} lies in the session providers' own folders`);
  const foreign = foreignGit(worktree);
  const common = (path: string) => git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (clone && foreign) throw new Error(`--worktree ${worktree}: a sandboxed worker needs a repository of its own, and ${foreign}`);
  if (clone) {
    let linked: string[] = [];
    try { linked = readdirSync(join(top, '.git', 'worktrees')); } catch { /* none */ }
    if (common(worktree) === common(repo) || linked.length) throw new Error(`--worktree ${worktree}: a sandboxed worker needs a repository of its own, and this one is ${linked.length ? 'shared by linked worktrees' : `${repo}'s clone`}, whose git folder git outside the sandbox reads`);
  }
  if (!clone && foreign && common(worktree) !== common(repo)) throw new Error(`--worktree ${worktree} is no worktree of ${repo} and no repository of its own`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  // A job that ended still reads its result there until its cleanup.
  const holder = otherHolder(root, '', top);
  if (holder) throw new Error(`--worktree ${worktree}: job ${holder} holds it; clean it up first`);
  const raw = git(worktree, 'remote', 'get-url', 'origin');
  const https = (url: string) => (clone ? sandboxOrigin(repo, url, clone.provider) : url);
  const origin = https(raw);
  if (!foreign && origin !== https(git(repo, 'remote', 'get-url', 'origin'))) throw new Error(`--worktree ${worktree}: its origin is not ${repo}'s`);
  if (clone && credentialed(raw)) throw refusal('refused start: the origin URL of the worktree carries a user name or password, which the sandboxed worker would read: remove it from the URL');
  if (clone) refuseOtherOrigin(origin, clone.provider);
  if (origin !== raw) git(worktree, 'remote', 'set-url', 'origin', origin);
  const job = randomUUID();
  const dir = join(root, job);
  try {
    const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
    excludeIn(worktree, excluded);
    clearRun(worktree);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    launch(job, dir, worktree, gitDir);
  } catch (e) {
    if (!(e as { keepJob?: unknown }).keepJob) {
      rmSync(dir, { recursive: true, force: true });
      if (origin !== raw) git(worktree, 'remote', 'set-url', 'origin', raw);
    }
    throw e;
  }
  return { job, worktree };
}

// One entry per Claude Code run in output (the job's output.jsonl), from its result object: its session id (null when it names none or
// no UUID),
// and whether the run ended its turn while a subagent still ran, which the session then stopped (subagent_stats).
type ResultObject = { type?: unknown; session_id?: unknown; subagent_stats?: { killed?: { system?: unknown } } } | null;
const runsOf = (output: string) => output.split('\n').flatMap((line) => {
  let v: ResultObject;
  try { v = JSON.parse(line) as ResultObject; } catch { return []; }
  if (v?.type !== 'result') return [];
  // Only a session id of Claude Code's form reaches --resume: the worker's output names it.
  return [{ session: typeof v.session_id === 'string' && JOB_ID.test(v.session_id) ? v.session_id : null, stopped: Number(v.subagent_stats?.killed?.system) > 0 }];
});
const RESUME = `Your turn ended while a subagent you started still ran, and the headless session stopped it. Run it again in the foreground, wait for it in this turn, and go on with ${BRIEF}.`;
// The one nudge a worker whose turn ended without the result file gets, here and in the Orca provider (orca.mts).
export const NUDGE = `Your turn ended without ${RESULT}. Go on with ${BRIEF} until its work is done, then write ${RESULT} as it says; if you cannot go on, write the file with your question or your reason.`;

// Whether output holds an Antigravity result object with a denied file read: its mode let the worker read no file, as agy's default
// mode does in a headless run.
const deniedReads = (output: string) => output.split('\n').some((line) => {
  let v: { denied_actions?: unknown } | null;
  try { v = JSON.parse(line) as { denied_actions?: unknown } | null; } catch { return false; }
  return Array.isArray(v?.denied_actions) && v.denied_actions.some((a) => (a as { action?: unknown } | null)?.action === 'read_file');
});

// A start the agent refuses for the worker's mode, its CLI's version or its CedarLoom hooks turned off; main exits 3 with it, so the
// watcher starts no other worker on that agent.
export const refusal = (reason: string) => Object.assign(new Error(reason), { refused: true });

// A worker its agent would run without the CedarLoom hooks, the guard among them, is refused.
function refuseHooksOff(worker: Worker) {
  try { agent(worker.agent).refuseHooksOff?.(); } catch (e) { throw refusal(`refused start: ${(e as Error).message}, then restart the watcher`); }
}

// This plugin's folder, which a sandboxed or cswap-isolated worker's CLI loads with --plugin-dir.
export const PLUGIN = fileURLToPath(new URL('../../', import.meta.url));

// A sandboxed worker's credentials: its tokens and signing key, held in memory only, and gh with the owner's git identity. Read with
// them from the user config: the hosts its sandboxDomains adds, the network its sandboxNetwork names, and the real folders a worker
// writes (workerFolders). app: what run renews a GitHub App's token with, for a workers.tokens.github of the app form.
type Credentials = { tokens: Tokens; key: Buffer; git: NonNullable<SandboxJob['git']>; domains: string[]; network: string | null; writable: string[]; app?: App };
// A GitHub App's client ID and private key (PEM), the REST API base it mints at, the owner/repo its tokens are limited to, when the
// current token expires (ms since the epoch), and the proxy variables of start, which run's own environment (runEnv) leaves out and its
// renewal mints with. Only start's and run's memory holds it: run gets it on its stdin.
type App = { client: string; key: string; api: string; repo: string; expires: number; proxy: Record<string, string> };
const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'NODE_USE_ENV_PROXY'];
// The permissions an App's token asks for, those a fine-grained token gets (docs/providers/sandbox.md): no Workflows, so a worker changes
// no workflow file.
const APP_PERMISSIONS = { contents: 'write', pull_requests: 'write' } as const;
// The time left before a token's expiry at which run renews it, and how often it looks; and the time one renewal's mint may take, its
// two API calls and the child's start.
const RENEW_MS = 15 * 60_000;
const RENEW_CALL_MS = 40_000;
const RENEW_TICK_MS = 60_000;
// The user config key of an agent's token and the variable its CLI reads it from (WorkerProvider token).
type AgentToken = NonNullable<WorkerProvider['token']>;
// The most bytes a secret's file or command gives.
const SECRET_MAX = 64 << 10;
// A token as a worker gets it: printable ASCII without spaces, which no environment or error text mangles.
const TOKEN = /^[\x21-\x7e]+$/;

// Whether path, a real path, is root or inside it.
export const inside = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
export const realOr = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };

// A secret file's bytes, at most 64 KiB: a regular file of this user that no one else may read, opened once without following a link or
// waiting on a FIFO, then checked and read on its descriptor. No error holds what it read.
function secretFile(path: string) {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(code === 'ELOOP' ? `${path} is a link: name the file it points to` : `${path} cannot be read: ${code ?? 'no error code'}`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path} is no regular file`);
    if (stat.uid !== process.getuid?.()) throw new Error(`${path} belongs to another user`);
    if (stat.mode & 0o077) throw new Error(`${path} has mode ${(stat.mode & 0o777).toString(8).padStart(4, '0')}, which lets others read it: chmod 600 it`);
    // One byte past the limit tells a longer file.
    const bytes = Buffer.alloc(SECRET_MAX + 1);
    let size = 0;
    for (let n = -1; n !== 0 && size < bytes.length; size += n) n = readSync(fd, bytes, size, bytes.length - size, size);
    if (size > SECRET_MAX) throw new Error(`${path} holds more than 64 KiB`);
    return bytes.subarray(0, size);
  } finally { closeSync(fd); }
}

// The time one secret command may take, and the time the commands and a GitHub App's mint may take together: the watcher gives a start
// 120 seconds (watcher/common.mts exec), and its fetch and launch need the rest.
const COMMAND_MS = 10_000;
const COMMANDS_MS = 20_000;

// What a secret command prints: program, the checked real file of the configured one, run with args, no shell, no input and its stderr
// dropped, in the home folder with PATH, HOME, USER and LANG alone, for ms at most. No error holds its output.
function secretCommand(file: string, program: string, args: string[], ms: number) {
  let out: Buffer;
  const env = Object.fromEntries(['PATH', 'HOME', 'USER', 'LANG'].flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));
  if (ms <= 0) throw new Error(`the command ${file} did not run: the secret commands used up their ${COMMANDS_MS / 1000} seconds`);
  try {
    out = execFileSync(program, args, { cwd: homedir(), env, stdio: ['ignore', 'pipe', 'ignore'], timeout: ms, killSignal: 'SIGKILL', maxBuffer: SECRET_MAX, windowsHide: true });
  } catch (e) {
    const { status, signal, code } = e as { status?: number | null; signal?: string | null; code?: string };
    throw new Error(`the command ${file} ${code === 'ETIMEDOUT' ? `ran past ${Math.ceil(ms / 1000)} seconds` : code === 'ENOBUFS' ? 'printed more than 64 KiB' : typeof status === 'number' ? `exited with code ${status}` : signal ? `ended with ${signal}` : `did not run: ${code ?? 'no error code'}`}`);
  }
  if (!out.length) throw new Error(`the command ${file} printed nothing`);
  return out;
}

// Whether key, the bytes the job gets, is an SSH private key without a passphrase, by ssh-keygen. OpenSSH refuses a key on a pipe, which
// macOS gives mode 0660: it reads the key from a 0600 file of this user, unlinked before the key is written to it.
function unlockedKey(key: Buffer) {
  const path = join(tmpdir(), `cedarloom-key-${randomUUID()}`);
  const fd = openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    unlinkSync(path);
    // At positions, so the descriptor ssh-keygen reads from stays at the start; a short write goes on where it stopped.
    for (let at = 0; at < key.length;) at += writeSync(fd, key, at, key.length - at, at);
    const checked = spawnSync('/usr/bin/ssh-keygen', ['-y', '-P', '', '-f', '/dev/stdin'], { stdio: [fd, 'ignore', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL' });
    if (checked.error && (checked.error as NodeJS.ErrnoException).code !== 'ETIMEDOUT') throw new Error(`/usr/bin/ssh-keygen did not run: ${(checked.error as NodeJS.ErrnoException).code ?? 'no error code'}`);
    return checked.status === 0;
  } finally { closeSync(fd); }
}

// The credentials of a worker in box, read again at each start and continue: its agent's token, the token of each repository and issue
// provider of repo, or one a GitHub App mints for it, and the signing key, which the user config's workers names, and only the user config with its repos section, which
// no worker writes; gh, which git asks for the token; and the identity of the clone repo, which only the owner's own git writes. Any of them missing or failing refuses, naming the key and never a value, and so does any other
// error on the way. programs: the worker's CLI and the folders it reads besides (plugins).
// bound: the owner/repo a continued job's App token was minted for, which its new one must be for too.
function credentialsOf(box: SandboxProvider, own: AgentToken, repo: string, programs: string[], folders: string[], bound: string | undefined): Credentials {
  const refuse = (why: string) => refusal(`refused start: ${box.name}: ${why}`);
  try { return readCredentials(box, own, repo, programs, folders, bound, refuse); } catch (e) { throw (e as { refused?: unknown }).refused ? e : refuse((e as Error).message); }
}

// The folders a sandboxed worker reads (readable) and those it or another worker writes (writable), real paths: a secret's file in either,
// or its command's program in one it writes, would be the worker's to read or swap. watch: the resolved config's, for the watched
// clones, and repo's, where there is one.
function workerFolders(box: SandboxProvider, repo: string | null, programs: string[], folders: string[], watch: ReturnType<typeof resolveConfig>['watch']) {
  const clones = [...(repo === null ? [] : [git(repo, 'rev-parse', '--show-toplevel')]), ...Object.values(watch.repos).map((r) => r.path), ...Object.values(watch.owners).flatMap((o) => Object.values(o.repos ?? {}).map((r) => r.path))].filter((path): path is string => typeof path === 'string');
  const writable = [STATE, ...clones.flatMap((clone) => [clone, `${clone}.worktrees`]), join(configHome(process.env), 'cedarloom')].map(realOr);
  const readable = [...(box.reach?.(process.env, programs, configHome(process.env)) ?? []), PLUGIN, ...folders, process.execPath].map(realOr);
  return { readable, writable };
}

// A secret source of the user config's workers, which no worker writes.
type Source = ReturnType<typeof resolveConfig>['workers']['tokens'][string] | null | undefined;
// A credential by its key under workers, as workers.claudeToken or workers.tokens.github.app.key, read in the time left before deadline:
// a file in no folder a worker reads or writes, or a command whose program and configured path lie in none it writes (workerFolders).
function readSecret(key: string, source: Source, { readable, writable }: { readable: string[]; writable: string[] }, deadline: number, refuse: (why: string) => Error): Buffer {
  if (!source) throw refuse(`workers.${key} is not set in the user config, and a sandboxed worker reaches no other credential`);
  if ('app' in source) throw refuse(`workers.${key} is a GitHub App credential, which only workers.tokens.github may be: use a { file } or { command } source`);
  const [path = '', ...args] = 'file' in source ? [source.file] : source.command;
  const where = (root: string) => refuse(`workers.${key}: ${path} lies in ${root}, which a sandboxed worker can ${'file' in source ? 'read or ' : ''}write: keep it elsewhere, as in ~/.local/share/cedarloom-secrets`);
  if ('file' in source) {
    // A file is no link, which secretFile refuses.
    const real = join(realOr(dirname(path)), basename(path));
    const root = [...writable, ...readable].find((r) => inside(real, r));
    if (root !== undefined) throw where(root);
  }
  let program = '';
  if (!('file' in source)) {
    // The program runs as its real file, resolved once here; neither it nor the configured path may lie in a folder a worker writes.
    try { program = realpathSync(path); } catch (e) { throw refuse(`workers.${key}: the command ${path} cannot be found: ${(e as NodeJS.ErrnoException).code ?? 'no error code'}`); }
    const root = writable.find((r) => inside(resolve(path), r) || inside(program, r));
    if (root !== undefined) throw where(root);
  }
  try { return 'file' in source ? secretFile(path) : secretCommand(path, program, args, Math.min(COMMAND_MS, deadline - Date.now())); } catch (e) { throw refuse(`workers.${key}: ${(e as Error).message}`); }
}

// The GitHub App of the user config's workers.tokens.github, or null for none or a token. Only the user config, which no worker writes,
// names it.
export function configuredApp() {
  const source = resolveConfig({ project: null, skipProject: true, env: process.env }).workers.tokens['github'];
  return source && 'app' in source ? source.app : null;
}

// The bot login of app, <slug>[bot], from GitHub's GET /app on the host gh asks, with the App's key read as a sandboxed worker's start
// reads it (readSecret). An error names no secret.
export function appBotLogin(app: NonNullable<ReturnType<typeof configuredApp>>): string {
  const resolved = resolveConfig({ project: null, skipProject: true, env: process.env });
  const gh = executable('gh');
  const deadline = Date.now() + COMMANDS_MS;
  const pem = readSecret('tokens.github.app.key', app.key, workerFolders(sandbox(resolved.sandbox), null, gh ? [gh] : [], [], resolved.watch), deadline, (why) => new Error(why)).toString('utf8');
  return appSync('login', { client: app.client, privateKeyPem: pem, api: apiBase(process.env['GH_HOST'] || 'github.com') }, deadline - Date.now());
}

function readCredentials(box: SandboxProvider, own: AgentToken, repo: string, programs: string[], folders: string[], bound: string | undefined, refuse: (why: string) => Error): Credentials {
  let resolved: ReturnType<typeof resolveConfig>;
  // The repository's providers come from its entry in the user config's repos section, by origin's owner/repo; never from its project config.
  try { resolved = resolveConfig({ project: repo, skipProject: true, env: process.env }); } catch (e) { throw refuse(`the user config: ${(e as Error).message}`); }
  const gh = executable('gh');
  if (!gh) throw refuse('gh is in no absolute folder of PATH, and a sandboxed worker runs it');
  const { readable, writable } = workerFolders(box, repo, [...programs, gh], folders, resolved.watch);
  const deadline = Date.now() + COMMANDS_MS;
  const secret = (key: string, source: Source) => readSecret(key, source, { readable, writable }, deadline, refuse);
  const token = (key: string, source: Source) => {
    const value = secret(key, source).toString('utf8').trim();
    if (!TOKEN.test(value)) throw refuse(`workers.${key} gives no token: it is empty, or holds a space or a character no token has`);
    return value;
  };
  const value = token(own.key, resolved.workers[own.key]);
  // The signing key before the provider tokens: a slow App mint, on the same deadline, is then not blamed on workers.signingKey.
  const key = secret('signingKey', resolved.workers.signingKey);
  if (!unlockedKey(key)) throw refuse('workers.signingKey gives no SSH private key without a passphrase: make one with ssh-keygen -N \'\'');
  let app: App | undefined;
  // A provider's token from its source, or one a GitHub App mints for origin's repository alone, in this start's time for secrets.
  const providerToken = (name: string) => {
    const source = resolved.workers.tokens[name];
    if (!source || !('app' in source)) return token(`tokens.${name}`, source);
    const pem = secret(`tokens.${name}.app.key`, source.app.key).toString('utf8');
    const repository = appRepository(repo, resolved.providers.repository, deadline, (why) => refuse(`workers.tokens.${name}: ${why}`));
    if (bound !== undefined && repository.toLowerCase() !== bound.toLowerCase()) throw refuse(`workers.tokens.${name}: origin now names ${repository}, and this job started on ${bound}: start a new worker`);
    try {
      const api = apiBase(process.env['GH_HOST'] || 'github.com');
      const minted = appSync('mint', { client: source.app.client, privateKeyPem: pem, api, ownerRepo: repository, permissions: APP_PERMISSIONS }, deadline - Date.now());
      app = { client: source.app.client, key: pem, api, repo: repository, expires: minted.expiresAt, proxy: Object.fromEntries(PROXY_VARS.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))) };
      return minted.token;
    } catch (e) { throw refuse(`workers.tokens.${name}: ${(e as Error).message}`); }
  };
  const providers = Object.fromEntries([...new Set(Object.values(resolved.providers))].map((name) => [name, providerToken(name)]));
  const tokens: Tokens = { agent: { env: own.env, value }, providers, ...(app ? { app: true as const } : {}) };
  // Through the owner's git config alone: no GIT_CONFIG_* variable this process inherited adds to it or replaces a file of it.
  const ownConfig = Object.fromEntries(Object.keys(process.env).filter((k) => k.startsWith('GIT_CONFIG')).map((k) => [k, undefined]));
  const config = (name: string) => {
    try { return hookFreeGit(repo, undefined, undefined, ownConfig)(...['config', name]).trim(); } catch (e) { if ((e as { status?: number }).status === 1) return ''; throw e; }
  };
  const [name, email] = [config('user.name'), config('user.email')];
  if (!name || !email) throw refuse(`git config user.name and user.email must be set for ${repo}: a sandboxed worker commits as that identity`);
  known = [tokens.agent.value, ...Object.values(tokens.providers)];
  return { tokens, key, git: { gh, name, email, provider: resolved.providers.repository, origin: links(resolved.providers.repository).origin() }, domains: resolved.sandboxDomains, network: resolved.sandboxNetwork, writable, ...(app ? { app } : {}) };
}

type SshDestination = { dest: string; user: string; port?: string; path: string };

// Extracts the [user@]host destination, optional port and repository path from an ssh://, git+ssh:// or scp-style remote URL.
function sshDestination(url: string): SshDestination | null {
  if (/^(?:ssh|git\+ssh):\/\//i.test(url)) {
    const m = /^(?:ssh|git\+ssh):\/\/(([^@/:?#\\\s]*@)?[^@/:?#\\\s]+)(?::(\d*))?\/(.*)$/i.exec(url);
    if (!m) return null;
    return { dest: m[1]!, user: m[2] ?? '', ...(m[3] ? { port: m[3] } : {}), path: m[4]! };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url)) return null;
  const scp = /^(([^@/:\s]+@)?[^@/:\s]+):(.*)$/.exec(url);
  if (!scp) return null;
  return { dest: scp[1]!, user: scp[2] ?? '', path: scp[3]! };
}

// Resolves an SSH destination's target hostname via `ssh -G` (connecting nowhere) within deadline.
function resolveSshHost(sshDest: { dest: string; port?: string }, deadline: number, refuse: (why: string) => Error): string {
  const ssh = executable('ssh');
  if (!ssh) throw refuse(`ssh is in no absolute folder of PATH, and origin's ssh destination ${sshDest.dest} is ssh's to resolve`);
  const left = deadline - Date.now();
  if (left <= 0) throw refuse(`no time was left to resolve origin's ssh destination ${sshDest.dest}`);
  try {
    return /^hostname (\S+)$/m.exec(
      execFileSync(ssh, ['-G', ...(sshDest.port ? ['-p', sshDest.port] : []), '--', sshDest.dest], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: left,
        killSignal: 'SIGKILL',
        windowsHide: true,
      }),
    )?.[1]?.toLowerCase() ?? '';
  } catch (e) {
    throw refuse(`ssh -G could not resolve origin's ssh destination ${sshDest.dest}: ${(e as Error).message.split('\n')[0] ?? ''}`);
  }
}

// A sandboxed worker on another host than GitHub pushes over https to its provider's origin alone (srt.mts gitEnv), so a clone whose
// origin is no https URL there is refused at its start, not at its push.
function refuseOtherOrigin(url: string, provider: string) {
  if (provider === 'github') return;
  const want = links(provider).origin();
  let at = '';
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') at = parsed.origin; } catch { /* no URL: refused below */ }
  if (!want.startsWith('https:')) throw refusal(`refused start: a sandboxed worker pushes over https alone, and ${provider}'s host is ${want}: name an https host in its host variable`);
  if (at !== want) throw refusal(`refused start: a sandboxed worker pushes over https to ${want} alone, and the origin of the clone is ${url}: set an https origin on that host`);
}

// The origin URL a sandboxed worker's repository of its own takes for url, the origin of repo's clone under the repository provider:
// a GitHub SSH origin becomes its HTTPS clone URL (cloneOriginUrl), unless repo's git config sets core.sshCommand.
export function sandboxOrigin(repo: string, url: string, provider: string): string {
  return provider === 'github' && sshDestination(url) !== null && !ownerSshCommand(repo) ? cloneOriginUrl(url, provider) : url;
}

// Whether the owner's git config sets core.sshCommand (which can override ssh -G's default config).
// Returns false only when git exits 1 (key unset); other errors fail closed so the rewrite is skipped.
function ownerSshCommand(repo: string): boolean {
  try { return git(repo, 'config', 'core.sshCommand').length > 0; } catch (e) {
    return (e as { status?: number }).status !== 1;
  }
}

// Rewrites a GitHub SSH origin (including ~/.ssh/config host aliases such as github-work:owner/repo) to GitHub's HTTPS clone URL
// once ssh -G confirms the destination resolves to the gh host, so a sandboxed job clone pushes with its job token.
export function cloneOriginUrl(url: string, provider: string): string {
  if (provider !== 'github' || process.env['GIT_SSH_COMMAND'] || process.env['GIT_SSH']) return url;
  const sshDest = sshDestination(url);
  if (!sshDest) return url;
  let want = '';
  let goes = '';
  try {
    want = normalizeHost(process.env['GH_HOST'] || 'github.com').replace(/:\d+$/, '');
    goes = resolveSshHost(sshDest, Date.now() + COMMAND_MS, (why) => new Error(why));
  } catch {
    return url;
  }
  if (!goes || (goes !== want && !(want === 'github.com' && goes === 'ssh.github.com'))) return url;
  const gh = links('github');
  const repo = gh.parseRepository(`${sshDest.user}gh-alias:${sshDest.path}`);
  if (!repo) return url;
  try {
    const httpsUrl = gh.cloneUrl(repo);
    const parsed = new URL(httpsUrl);
    return parsed.protocol === 'https:' && !credentialed(httpsUrl) ? httpsUrl : url;
  } catch {
    return url;
  }
}

// The owner/repo of repo's origin that a GitHub App's token may be minted for: only a GitHub repository (provider, the repository
// provider of its repos entry) on the host gh asks. A repository of another host by the same owner/repo, or one behind an SSH alias
// of another forge, would get a token for GitHub's namesake. git exits 2 without an origin and 128 outside a repository.
function appRepository(repo: string, provider: string, deadline: number, refuse: (why: string) => Error): string {
  let url = '';
  try { url = git(repo, 'remote', 'get-url', 'origin'); } catch (e) {
    const { status, stderr } = e as { status?: number; stderr?: string | Buffer };
    if (status !== 2 && status !== 128) throw refuse(`git could not read origin's URL: ${(String(stderr ?? '').trim() || (e as Error).message).split('\n')[0] ?? ''}`);
  }
  if (provider !== 'github' || !url) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
  // An ssh origin, scp-form or ssh://, counts only where ssh sends it, by ssh -G with git's user, host and port, which connects nowhere:
  // an alias, or a Match block, may name another forge.
  const sshDest = sshDestination(url);
  if (!sshDest && /^(?:ssh|git\+ssh):\/\//i.test(url)) throw refuse('origin\'s ssh URL holds a user, host or port ssh -G cannot be given');
  if (sshDest !== null) {
    let want = '';
    try { want = normalizeHost(process.env['GH_HOST'] || 'github.com').replace(/:\d+$/, ''); } catch (e) { throw refuse((e as Error).message); }
    const goes = resolveSshHost(sshDest, deadline, refuse);
    if (goes !== want && !(want === 'github.com' && goes === 'ssh.github.com')) throw refuse(`origin's ssh destination ${sshDest.dest} goes to ${goes || 'no host'}, not to ${want}, the host gh asks`);
    const parsed = links('github').parseRepository(`${sshDest.user}gh-alias:${sshDest.path}`);
    if (!parsed) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
    return parsed;
  }
  const origin = originMatch(url);
  if (!origin || origin.links !== links('github')) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
  return origin.repo;
}

// The tokens this process resolved, which no error it prints holds (main).
let known: string[] = [];
// text with each of tokens replaced.
const scrubbed = (text: string, tokens: string[]) => tokens.reduce((t, token) => t.replaceAll(token, '[token]'), text);

// The sandbox a start or continue names, which it must name, with the worker's credentials, the install folder of each of its other
// Claude Code plugins and the sandbox's own program, refused before any worktree is made or moved: srt runs Claude Code workers only
// (Codex and Antigravity start a sandbox of their own, which srt cannot nest, and OpenCode's worker is untested inside one), a container
// sandbox each agent with a token of its own; either on the credentials the user config names (credentialsOf), as it reaches no other,
// each plugin needs its install folder, and the sandbox must pass its check here, out of every worker's reach. The none sandbox refuses
// nothing and reads no credential.
export function sandboxOf(worker: Worker, name: string | undefined, plugins: string[], repo: string, bound?: string): { box: SandboxProvider; dirs: string[]; credentials: Credentials | null; program?: string } {
  if (name === undefined) throw new Error('usage: --sandbox is required');
  const box = sandbox(name);
  if (box.name === 'none') return { box, dirs: worker.agent === 'claude' ? pluginDirs(plugins) : [], credentials: null };
  if (!box.engine && worker.agent !== 'claude') throw refusal(`refused start: ${box.name}: runs Claude Code workers only, and ${worker.agent === 'opencode' ? 'an OpenCode worker is untested inside it' : `${worker.agent} starts a sandbox of its own, which ${box.name} cannot nest`}`);
  const dirs = worker.agent === 'claude' ? [...new Set([...pluginDirs(plugins, box.name), ...claudeDependencyPluginDirs()])] : [];
  const cli = executable(agent(worker.agent).program);
  // A container runs the pinned CLI the host's names.
  if (box.engine && !cli) throw refusal(`refused start: ${box.name}: ${agent(worker.agent).program} is in no absolute folder of PATH, and it names the CLI the container runs`);
  // An agent without a token of its own runs in no sandbox but none, refused before any credential is read.
  const own = agent(worker.agent).token;
  if (!own) throw refusal(`refused start: ${box.name}: runs no ${worker.agent} worker`);
  const credentials = credentialsOf(box, own, repo, cli ? [cli] : [], dirs, bound);
  const checked = box.check(credentials.writable);
  if ('refused' in checked) throw refusal(`refused start: ${box.name}: ${checked.refused}`);
  return { box, dirs, credentials, ...(checked.program ? { program: checked.program } : {}) };
}

// The signing key, written once before run starts to signing/key in the job folder: outside the folders the sandbox writes, read-only,
// in a new folder and a new file, never through a link.
export function stageKey(dir: string, key: Buffer) {
  mkdirSync(join(dir, 'signing'), { mode: 0o700 });
  const fd = openSync(join(dir, 'signing', 'key'), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o400);
  try { writeFileSync(fd, key); } finally { closeSync(fd); }
}

// The watcher kills a start or continue at 120 s (watcher/common.mts exec). The timed calls of a sandboxed one: the credentials, 20 s
// together (COMMANDS_MS); ssh -G for an SSH origin rewrite, 10 s (COMMAND_MS); srt's version, 10 s; claude --version, VERSION_MS; claude plugin list, PLUGINS_MS; and the probe, 15 s twice,
// so 100 s at most. The probe also stops at START_MS from this process's start, so its rollback runs before the kill, with git's own
// calls in the rest. Under none, which runs none of the others, both Claude calls keep their own timeouts.
const VERSION_MS = 10_000;
export const PLUGINS_MS = 20_000;
const BEGUN = Date.now();
const START_MS = 100_000;
const PROBE_MS = 15_000;
// A sandbox's run of /usr/bin/true for job, with run's environment and the worker's folder, before the worker starts: srt's exit code
// tells none of its own failures from the worker's. A container sandbox (engine) runs none, as its image may take minutes to build. A proxied job's probe gets a proxy of its own for that time, in a thread that
// serves while spawnSync blocks. One retry, as srt may abort once at startup. A wrap that throws or a run that does not exit 0 throws
// a refusal with srt's output, each token replaced. The caller's catch rolls the worktree back: prepareJob removes it with the job
// folder, and continueJob puts the old run's brief and result back. First the CLI itself is wrapped, so a CLI whose real file no rule
// may open (one in the home folder) refuses here, before a job id is out.
export function probe(box: SandboxProvider, boxJob: SandboxJob, cli: string, tokens: Tokens, env: NodeJS.ProcessEnv) {
  let proxy: ReturnType<typeof proxyThread> | null = null;
  try { proxy = box.proxied?.(boxJob) ? proxyThread() : null; } catch (e) { throw refusal(`refused start: ${box.name}: ${(e as Error).message}`); }
  try {
    const job = proxy ? { ...boxJob, port: proxy.port } : boxJob;
    try { box.wrap({ file: cli, args: [], env }, job, tokens); } catch (e) { throw refusal(`refused start: ${box.name}: ${(e as Error).message}`); }
    if (!box.engine) probeWith(box, job, tokens, env);
  } finally { proxy?.close(); }
}
function probeWith(box: SandboxProvider, job: SandboxJob, tokens: Tokens, env: NodeJS.ProcessEnv) {
  const hidden = [tokens.agent.value, ...Object.values(tokens.providers)];
  let why = '';
  for (let tries = 0; tries < 2; tries++) {
    const left = BEGUN + START_MS - Date.now();
    if (left < 1_000) { why ||= 'no time was left for it before the watcher\'s limit'; break; }
    let c: ReturnType<SandboxProvider['wrap']>;
    try { c = box.wrap({ file: '/usr/bin/true', args: [], env }, job, tokens); } catch (e) { throw refusal(`refused start: ${box.name}: ${(e as Error).message}`); }
    const ran = spawnSync(c.file, c.args, { cwd: job.worktree, env: c.env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: Math.min(PROBE_MS, left), killSignal: 'SIGKILL', windowsHide: true });
    if (ran.status === 0) return;
    // Scrubbed before the cut, which could split a token and leave its end unmatched.
    const out = scrubbed(`${ran.stderr ?? ''}${ran.stdout ?? ''}`.trim(), hidden);
    why = `${ran.error ? ran.error.message : ran.signal ? `signal ${ran.signal}` : `exit code ${ran.status}`}${out ? `: ${out.slice(-1000)}` : ''}`;
  }
  throw refusal(scrubbed(`refused start: ${box.name}: the sandbox did not start for this job, ${why}`, hidden));
}

// The time a process the sandboxed CLI left behind may still write its stderr after the CLI ended.
const STDERR_GRACE_MS = 2_000;
// The time processes the CLI left in the job's group get after its end with the result file (endLingering): 60 seconds, or
// CEDARLOOM_LINGER_MS when it is a positive number of milliseconds, which the tests set to stay fast.
const LINGER_MS = Number(process.env['CEDARLOOM_LINGER_MS']) > 0 ? Number(process.env['CEDARLOOM_LINGER_MS']) : 60_000;
// The file in the job folder that run writes once the CLI's last run ended with the result file, before it waits out LINGER_MS.
const GRACE = 'grace';
// The variables a sandboxed job's run gets, which its sandbox picks from (srt.mts srtEnv): these, those a container engine needs
// (container.mts ENGINE_VARS), each repository and issue provider's host and extra variables, and none that changes how Node.js
// starts, as NODE_OPTIONS does.
const RUN_VARS = /^(PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z_]+|TERM|TMPDIR|COMPOSE_PROJECT_NAME|XDG_STATE_HOME|XDG_CONFIG_HOME)$/;
const PROVIDER_HOSTS = new Set(Object.values(PROVIDER_ENV).flatMap((env) => [env.host, ...(env.extra ?? [])]));
export const runEnv = (k: string) => RUN_VARS.test(k) || ENGINE_VARS.has(k) || PROVIDER_HOSTS.has(k);

// A Claude Code below the plugin's engines.claude-code stalls subagents, and its -p stops before resuming a session of another
// account, as the one resume of run may be after an account switch. An unreadable version refuses too.
function refuseOldClaude(cli: string, worker: Worker, dir: string, ms = 20_000) {
  if (worker.agent !== 'claude') return;
  const version = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
  const manifest = JSON.parse(readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8')) as { engines?: { 'claude-code'?: unknown } };
  const min = version(String(manifest.engines?.['claude-code'] ?? ''));
  if (!min) throw new Error('the plugin\'s .claude-plugin/plugin.json names no Claude Code minimum in engines.claude-code');
  const probe = spawnSync(cli, ['--version'], { cwd: dir, env: workerEnv(), encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  if (probe.error) throw probe.error;
  const have = probe.status === 0 ? version(probe.stdout) : undefined;
  const below = !have || ((have[0] ?? 0) - (min[0] ?? 0) || (have[1] ?? 0) - (min[1] ?? 0) || (have[2] ?? 0) - (min[2] ?? 0)) < 0;
  if (below) throw refusal(`refused start: claude --version prints ${have ? have.join('.') : 'no version'}, and a worker needs Claude Code ${min.join('.')} or later: run claude update, then restart the watcher`);
}

// Codex's and Antigravity's own sandboxes do not start in a container, which holds the worker instead: there each runs without one,
// in auto too, so no probe of the host's agy holds it.
const inBox = (worker: Worker, box: SandboxProvider | undefined): Worker => box?.engine && worker.agent !== 'claude' ? { ...worker, mode: 'bypassPermissions' } : worker;

// agy runs a --mode the signed-in account lacks in its default mode, which denies a headless worker every file read, with one stderr
// warning. A print run cut off after 1 ms prints that warning and spends no tokens, so the start is refused before the worker runs.
export function refuseFallback(cli: string, worker: Worker, dir: string) {
  if (worker.agent !== 'antigravity' || worker.mode !== 'auto') return;
  const probe = spawnSync(cli, ['--print-timeout', '1ms', ...agent(worker.agent).args(worker, 'print', 'Reply OK.')], { cwd: dir, env: workerEnv(), encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL', windowsHide: true });
  if (probe.error) throw probe.error;
  const warned = /--mode \S+ is not available for this account/.exec(probe.stderr);
  if (warned) throw refusal(`refused start: agy says ${warned[0]}, and its default mode lets a headless worker read no file`);
}

// The job's process, in the worktree: runs the worker's CLI, a Claude Code worker with the job's settings.json, and once more on its
// session (the one nudge) when it ended its turn without the result file, since a headless session ends with its turn: with RESUME
// after a turn that ended with a running subagent, else with NUDGE. The CLI writes to this process's stdout and stderr; each end of
// the CLI adds a line to stderr, the job's worker.log, with its exit code or signal. No resume follows an end by a signal, one at the
// agent's usage limit, or a signal to this process (a stop, whose CLI may exit with a code). Each run of the CLI goes through the
// sandbox's wrap for the sandbox job (boxJob); a wrap that throws starts nothing. A sandbox other than none gets its tokens on this
// process's stdin, which launch writes and closes and run reads first, with a GitHub App's renewal input (App) where the github token
// came from one; its CLI's stderr reaches worker.log without them.
async function run(output: string, cli: string, json: string, name: string, boxJob: string, accountArg = '') {
  const box = sandbox(name), given = JSON.parse(boxJob) as SandboxJob;
  const worker = inBox(JSON.parse(json) as Worker, box);
  const account = accountArg ? cswapAccount(accountArg) : undefined;
  let tokens: Tokens | undefined, app: App | undefined;
  if (box.name !== 'none') {
    ({ tokens, app } = tokensOf(readFileSync(0, 'utf8'), worker));
    closeSync(0);
  }
  // A proxied job's open network: the proxy lives in this process, through the resume, and closes once the runs end. A runner that
  // dies takes it along. A container sandbox's container stops once the runs end.
  const proxy = box.proxied?.(given) ? await startProxy() : null;
  const job = proxy ? { ...given, port: proxy.port } : given;
  try { await runs(output, cli, worker, box, job, tokens, app, account); } finally {
    proxy?.close();
    if (box.engine) for (const line of stopContainers(jobContainers([job.worktree], [box.engine])).kept) console.error(`${new Date().toISOString()} ${line}`);
  }
}
// The tokens and a GitHub App's renewal input of worker as launch hands them to its sandboxed runner (credentialsInput), from its JSON
// text. Input JSON.parse refuses leaves no tokens, which wrap refuses, and no error that quotes it.
export function tokensOf(text: string, worker: Worker): { tokens: Tokens | undefined; app: App | undefined } {
  type Input = { agent?: { value?: unknown } | null; providers?: unknown; mint?: Record<string, unknown> | null } | null;
  const read = ((): Input => { try { return JSON.parse(text || 'null') as Input; } catch { return null; } })();
  const providers = read?.providers;
  const strings = typeof providers === 'object' && providers !== null && !Array.isArray(providers) && Object.values(providers).every((v) => typeof v === 'string');
  const value = read?.agent?.value, own = agent(worker.agent).token;
  const m = read?.mint;
  const proxy = m?.['proxy'];
  const app = m && ['client', 'key', 'api', 'repo'].every((k) => typeof m[k] === 'string') && typeof m['expires'] === 'number' && typeof proxy === 'object' && proxy !== null && Object.values(proxy).every((v) => typeof v === 'string') ? m as App : undefined;
  return { tokens: own && typeof value === 'string' && strings ? { agent: { env: own.env, value }, providers: providers as Record<string, string>, ...(app ? { app: true as const } : {}) } : undefined, app };
}
// What a sandboxed runner gets of credentials, as JSON: its tokens and a GitHub App's renewal input (tokensOf reads it).
export const credentialsInput = (credentials: Credentials) => JSON.stringify({ ...credentials.tokens, ...(credentials.app ? { mint: credentials.app } : {}) });

// Renews a GitHub App's token while the runs go on: a tick every RENEW_TICK_MS, and one at once, mints a new token once RENEW_MS or
// less is left before app's expiry, one mint at a time. A new token joins hidden first, then replaces the github one in tokens, the
// object each later wrap gets, and in the job's token file, which the worker's gh reads (srt.mts writeAppToken), and moves the expiry.
// A failed mint adds one line to worker.log and waits for the next tick: the worker runs on, and its gh and git fail once the token
// expires. Returns the stop of the ticks, after which no mint writes.
export function renewal(app: App, dir: string, tokens: Tokens, hidden: string[]) {
  let busy = false, over = false;
  const abort = new AbortController();
  const tick = async () => {
    if (busy || over || Date.now() < app.expires - RENEW_MS) return;
    busy = true;
    try {
      const minted = await mintInChild({ client: app.client, privateKeyPem: app.key, api: app.api, ownerRepo: app.repo, permissions: APP_PERMISSIONS }, { ...process.env, ...app.proxy }, RENEW_CALL_MS, abort.signal);
      if (over) return;
      hidden.push(minted.token);
      tokens.providers['github'] = minted.token;
      writeAppToken(dir, minted.token);
      app.expires = minted.expiresAt;
    } catch (e) {
      if (!over) console.error(scrubbed(`${new Date().toISOString()} the GitHub App token was not renewed: ${(e as Error).message}; tried again in ${RENEW_TICK_MS / 1000} s`, hidden));
    } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), RENEW_TICK_MS);
  timer.unref();
  void tick();
  return () => { over = true; abort.abort(); clearInterval(timer); };
}

async function runs(output: string, cli: string, worker: Worker, box: SandboxProvider, job: SandboxJob, tokens: Tokens | undefined, app: App | undefined, account?: string) {
  const hidden = tokens ? [tokens.agent.value, ...Object.values(tokens.providers)] : [];
  // An App's token is in the job's token file while the runs go on, renewed (renewal), and leaves the job folder with them.
  if (app && tokens) writeAppToken(job.dir, tokens.providers['github'] ?? '');
  const stopRenewal = app && tokens ? renewal(app, job.dir, tokens, hidden) : () => {};
  // A signal to the job's process group (stop, or a kill of the group) reaches the CLI too: this process outlives it to log its end.
  // It stops the renewal at once, so no mint writes the token file while the group ends.
  let signalled = false;
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { signalled = true; stopRenewal(); });
  type Ended = { error?: Error; signal: NodeJS.Signals | null; status: number | null };
  // With tokens, the CLI's stderr goes on to worker.log as it comes, each token replaced. The last characters, one fewer than the
  // longest token, wait for the next chunk, so a token split between two chunks is replaced too. The run ends with the CLI: a process
  // it left that still holds its stderr gets STDERR_GRACE_MS more, then the pipe closes and the tail goes to the log.
  const streamed = (c: { file: string; args: string[]; env: NodeJS.ProcessEnv }) => new Promise<Ended>((done) => {
    const child = spawn(c.file, c.args, { cwd: job.worktree, stdio: ['ignore', 'inherit', 'pipe'], env: c.env, windowsHide: true });
    let tail = '', ended = false, flushed = false;
    const finish = (r: Ended) => { if (!flushed) { flushed = true; process.stderr.write(scrubbed(tail, hidden), 'latin1'); done(r); } };
    const end = (r: Ended) => {
      if (ended) return;
      ended = true;
      if (child.stderr.closed) return finish(r);
      const timer = setTimeout(() => { child.stderr.destroy(); finish(r); }, STDERR_GRACE_MS);
      child.stderr.once('close', () => { clearTimeout(timer); finish(r); });
    };
    child.stderr.on('data', (chunk: Buffer) => {
      // hidden grows with each renewed token.
      const keep = Math.max(...hidden.map((token) => token.length)) - 1;
      const text = scrubbed(tail + chunk.toString('latin1'), hidden);
      process.stderr.write(text.slice(0, Math.max(0, text.length - keep)), 'latin1');
      tail = text.slice(Math.max(0, text.length - keep));
    });
    child.on('error', (error) => end({ error, signal: null, status: null }));
    child.on('exit', (status, signal) => end({ signal, status }));
  });
  const spawned = async (argv: string[]): Promise<Ended> => {
    try {
      const base = account ? { ...accountsProvider('cswap').wrap!(account, argv), env: withoutClaudeConfigDir(process.env) } : { file: cli, args: argv, env: process.env };
      const c = box.wrap(base, job, tokens);
      return tokens ? await streamed(c) : spawnSync(c.file, c.args, { cwd: job.worktree, stdio: 'inherit', env: c.env, windowsHide: true });
    } catch (e) { return { error: e as Error, signal: null, status: null }; }
  };
  const once = async (argv: string[]) => {
    const r = await spawned(argv);
    console.error(scrubbed(`${new Date().toISOString()} worker ended: ${r.error ? `not started: ${r.error.message}` : r.signal ? `signal ${r.signal}` : `exit code ${r.status}`}`, hidden));
    return r;
  };
  // Under sandbox none, pass each extension agent plugin folder (and CedarLoom itself when running under cswap --account)
  // via --plugin-dir after --settings; under srt, srt.wrap already prepends them.
  const extra = [
    '--settings', join(dirname(output), 'settings.json'),
    ...(worker.agent === 'claude' && box.name === 'none' ? [...(account ? [job.plugin, ...claudeDependencyPluginDirs()] : []), ...job.plugins].flatMap((d) => ['--plugin-dir', d]) : []),
  ];
  // A signal that arrived while spawnSync blocked runs its handler only once the event loop turns.
  const turn = () => new Promise((done) => setImmediate(done));
  try {
    const first = await once(agent(worker.agent).args(worker, 'print', PROMPT, extra));
    await turn();
    if (worker.agent === 'claude' && !signalled && first.signal === null && !existsSync(join(job.worktree, RESULT))) {
      const text = readFileSync(output, 'utf8');
      const last = runsOf(text).at(-1);
      // The watcher may have switched the Claude account since the first run.
      if (last?.session && !agent('claude').limitOf(text, Date.now())) {
        await once(agent(worker.agent).args(worker, 'print', last.stopped ? RESUME : NUDGE, [...extra, '--resume', last.session, '--allow-account-switch']));
        await turn();
      }
    }
  } finally {
    stopRenewal();
    if (app) removeAppToken(job.dir);
  }
  if (!signalled && existsSync(join(job.worktree, RESULT))) await endLingering(dirname(output), hidden);
}

// A process the CLI left in the job's process group, such as an MCP or dev server, would keep the group alive after the worker's
// result: LINGER_MS after the CLI's end, SIGTERM to the group, and SIGKILL 10 seconds later to what remains, this process with it,
// as stop does. A group that empties earlier ends the wait. It first writes GRACE in the job folder (dir), so status reads the result
// while this process only waits. Each signal, and a group it cannot read, adds a line to worker.log.
async function endLingering(dir: string, hidden: string[]) {
  const pgid = process.pid;
  const log = (text: string) => console.error(scrubbed(`${new Date().toISOString()} processes left after the result: ${text}`, hidden));
  writeFileSync(join(dir, GRACE), '');
  const wait = async (ms: number) => {
    for (const until = Date.now() + ms; othersInGroup(pgid) && Date.now() < until;) await new Promise((done) => setTimeout(done, 500));
    return othersInGroup(pgid);
  };
  const signal = (name: NodeJS.Signals) => {
    log(`${name} to the group`);
    signalGroup(pgid, name);
  };
  try {
    if (!(await wait(LINGER_MS))) return;
    signal('SIGTERM');
    if (await wait(10_000)) signal('SIGKILL');
  } catch (e) { log(`group not read, left running: ${(e as Error).message}`); }
}

// The sandbox job of a job in folder dir, its worktree and clone (repo), with what sandboxOf gave for it. It holds no token.
export const boxJobOf = (dir: string, worktree: string, repo: string, { dirs, credentials, program: boxProgram }: Pick<ReturnType<typeof sandboxOf>, 'dirs' | 'credentials' | 'program'>, reads: string[] = []): SandboxJob =>
  ({ dir, worktree, repo, plugin: PLUGIN, plugins: dirs, read: [process.execPath], ...(reads.length ? { outputs: reads } : {}), configHome: configHome(process.env), domains: credentials?.domains ?? [], ...(credentials?.network ? { network: credentials.network } : {}), ...(boxProgram ? { program: boxProgram } : {}), ...(credentials ? { git: credentials.git } : {}) });

// Runs the worker's CLI for job in worktree under a detached run of its own, with TMPDIR in the job's folder, a Claude Code worker
// with workerSettings in the job's settings.json, inside box (sandboxOf) with its credentials, and writes job.json. The signing key is
// staged first. A sandboxed run starts in the job folder with the variables runEnv takes and no Node.js options, and gets the tokens,
// and a GitHub App's renewal input, on its stdin, never in its argv or env. A sandbox that does not start for this job (probe) refuses
// the start.
function launch(job: string, dir: string, worktree: string, gitDir: string, repo: string, branch: string, worker: Worker, { box, dirs, credentials, program: boxProgram }: ReturnType<typeof sandboxOf>, account: string | undefined, given: string | undefined, reads: string[]) {
  const cli = program(agent(worker.agent).program);
  if (worker.agent === 'claude') writeFileSync(join(dir, 'settings.json'), `${JSON.stringify(workerSettings(worktree, [], credentials ? PLUGINS_MS : undefined, account, reads), null, 2)}\n`);
  if (credentials) stageKey(dir, credentials.key);
  const boxJob = boxJobOf(dir, worktree, repo, { dirs, credentials, ...(boxProgram ? { program: boxProgram } : {}) }, reads);
  mkdirSync(tempOf(job), { recursive: true, mode: 0o700 });
  const env = { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: tempOf(job) };
  const boxEnv = Object.fromEntries(Object.entries(env).filter(([k]) => runEnv(k)));
  if (credentials) probe(box, boxJob, cli, credentials.tokens, boxEnv);
  // Detached: the worker outlives this call in its own process group.
  const log = openSync(join(dir, 'worker.log'), 'a', 0o600);
  // The CLI's JSON output, with the run's token usage.
  const output = openSync(join(dir, 'output.jsonl'), 'a', 0o600);
  const args = [fileURLToPath(import.meta.url), 'run', join(dir, 'output.jsonl'), cli, JSON.stringify(worker), box.name, JSON.stringify(boxJob), ...(account ? [account] : [])];
  const child = credentials
    ? spawn(process.execPath, args, { cwd: dir, env: boxEnv, detached: true, stdio: ['pipe', output, log], windowsHide: true })
    : spawn(process.execPath, [...process.execArgv, ...args], { cwd: worktree, env, detached: true, stdio: ['ignore', output, log], windowsHide: true });
  // A spawn that fails emits 'error' later; the missing pid below reports it now.
  child.on('error', () => {});
  child.stdin?.on('error', () => {});
  if (credentials) child.stdin?.end(credentialsInput(credentials));
  closeSync(log);
  closeSync(output);
  if (child.pid === undefined) throw new Error(`${agent(worker.agent).program} did not start`);
  const pid = child.pid;
  child.unref();
  try {
    // A worker that already ended has no start time and reads as ended, which status reports.
    writeJob(jobsDir(), { job, pid, started: startTime(pid) ?? '', repo, worktree, gitDir, branch, ...(given ? { given } : {}), agent: worker.agent, sandbox: box.name, ...(account ? { account } : {}), ...(credentials?.app ? { app: credentials.app.repo } : {}), ...(reads.length ? { reads } : {}) } satisfies Job);
  } catch (e) {
    signalGroup(pid, 'SIGKILL');
    throw e;
  }
}

function start(argv: string[]) {
  let boxed: ReturnType<typeof sandboxOf> | undefined;
  let account: string | undefined;
  const excluded = [...EXCLUDED];
  return startJob(argv, jobsDir(), excluded, ({ job, dir, worktree, gitDir, repo, branch, worker, brief, given, reads }) => {
    refuseOldClaude(program(agent(worker.agent).program), worker, dir, boxed?.credentials ? VERSION_MS : undefined);
    refuseFallback(program(agent(worker.agent).program), inBox(worker, boxed?.box), dir);
    writeBrief(worktree, brief);
    // The job's own copy, out of the worker's reach, which continue runs again.
    writeFileSync(join(dir, 'brief.md'), brief, { flag: 'wx' });
    try {
      launch(job, dir, worktree, gitDir, repo, branch, worker, boxed as ReturnType<typeof sandboxOf>, account, given, reads);
    } catch (e) {
      // The probe's wrap may have made what the sandbox keeps outside the job folder; the launch's error is the one thrown.
      try { boxed?.box.remove?.(dir); } catch { /* the launch's error says more */ }
      throw e;
    }
  }, ['plugins', 'sandbox', 'account'], (worker, values) => {
    const plugins = pluginsOf(values['plugins']);
    if (values['sandbox'] === undefined) throw new Error('usage: --sandbox is required');
    const boxName = sandbox(values['sandbox']).name;
    account = accountOf(worker, values['account'], boxName);
    boxed = sandboxOf(worker, values['sandbox'], plugins, values['repo'] as string);
    // The sandbox's own leftovers stay out of the worker's commits and the salvage, as the result and brief do.
    excluded.push(...(boxed.box.excluded ?? []));
    return cloned({ sandbox: boxed.box.name }) ? { clone: true, provider: boxed.credentials!.git.provider } : false;
  });
}

// The job a regenerate job's spec file describes: the conflicting generated files it takes from the base, the commands that regenerate
// them and the gate (the project config's flow.points.followUp.conflict), the base's branch name, the head the watcher checked, the dev container config
// the base holds, and the container engine for --docker-path, null for the dev container CLI's default.
export type RegenerateSpec = { files: string[]; commands: string[]; gate: string; base: string; head: string; config: string; engine: string | null };
const PATH = /^(?!-)[^\0\n]{1,4096}$/;
const REGENERATE = fileURLToPath(new URL('regenerate.mts', import.meta.url));

// The spec in text, checked: anything else throws.
export function regenerateSpec(text: string): RegenerateSpec {
  const v = JSON.parse(text) as Record<string, unknown>;
  const lines = (a: unknown, max: number, ok: (x: unknown) => boolean) => Array.isArray(a) && a.length >= 1 && a.length <= max && a.every(ok);
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).some((k) => !['files', 'commands', 'gate', 'base', 'head', 'config', 'engine'].includes(k))) throw new Error('usage: the spec must be { files, commands, gate, base, head, config, engine }');
  if (!lines(v['files'], 1000, (x) => typeof x === 'string' && PATH.test(x))) throw new Error('usage: the spec\'s files must be 1 to 1000 paths');
  if (!lines(v['commands'], MAX_STEPS, containerLine)) throw new Error(`usage: the spec's commands must be 1 to ${MAX_STEPS} command lines`);
  if (!(containerLine(v['gate']))) throw new Error('usage: the spec\'s gate must be a command line');
  if (typeof v['base'] !== 'string' || !v['base']) throw new Error('usage: the spec\'s base must be a branch name');
  if (typeof v['head'] !== 'string' || !COMMIT.test(v['head'])) throw new Error('usage: the spec\'s head must be a full commit id');
  if (!DEV_CONFIGS.includes(v['config'] as string)) throw new Error(`usage: the spec's config must be one of ${DEV_CONFIGS.join(', ')}`);
  if (!(v['engine'] === null || (typeof v['engine'] === 'string' && /^[A-Za-z0-9_./-]{1,4096}$/.test(v['engine']) && !v['engine'].startsWith('-')))) throw new Error('usage: the spec\'s engine must be a program or null');
  return v as RegenerateSpec;
}

// A regenerate job: the branch's worktree with --merge merged in (prepareJob), then regenerate.mts run there, detached in its own
// process group, with the spec copied to the job folder as spec.json; no agent runs. job.json marks it a script job.
function regenerate(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { repo: { type: 'string' }, branch: { type: 'string' }, merge: { type: 'string' }, 'spec-file': { type: 'string' }, 'worktrees-beside-clone': { type: 'boolean' } }, strict: true });
  const { repo, branch, merge, 'spec-file': specFile, 'worktrees-beside-clone': beside } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !merge || !specFile) throw new Error('usage: --branch, --merge and --spec-file are required');
  mergeArg(merge);
  const spec = regenerateSpec(readFileSync(specFile, 'utf8'));
  for (const name of [branch, spec.base]) git(repo, 'check-ref-format', '--branch', name);
  const { job, worktree } = prepareJob({ repo, from: branch, merge, beside, root: jobsDir(), excluded: [], clone: false }, (job, dir, worktree, gitDir) => {
    // The job runs at the head the watcher checked, or not at all.
    const head = git(worktree, 'rev-parse', 'HEAD');
    if (head !== spec.head) throw new Error(`${branch} moved to ${head} since the watcher checked ${spec.head}`);
    writeFileSync(join(dir, 'spec.json'), `${JSON.stringify(spec, null, 2)}\n`, { flag: 'wx' });
    const log = openSync(join(dir, 'regenerate.log'), 'a', 0o600);
    mkdirSync(tempOf(job), { mode: 0o700 });
    const child = spawn(process.execPath, [REGENERATE, dir, branch], { cwd: worktree, env: { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: tempOf(job) }, detached: true, stdio: ['ignore', log, log], windowsHide: true });
    child.on('error', () => {});
    closeSync(log);
    if (child.pid === undefined) throw new Error('regenerate.mts did not start');
    const pid = child.pid;
    child.unref();
    try {
      writeJob(jobsDir(), { job, pid, started: startTime(pid) ?? '', repo, worktree, gitDir, branch, script: true } satisfies Job);
    } catch (e) {
      signalGroup(pid, 'SIGKILL');
      throw e;
    }
  });
  return { job, worktree, branch };
}

// The suffix of an old run's brief or result file while a continue launches (continueJob).
const ASIDE = '.before-continue';

// The line a continued run's brief ends with.
const CONTINUE = 'The previous run stopped before its end; continue from the worktree\'s state.';
// A continued run's brief: the --brief-file's text (file), else the old job's copy (the file at copy) with CONTINUE added once.
export function continuedBrief(file: string | undefined, copy: string) {
  const text = file === undefined ? readFileSync(copy, 'utf8') : readBrief(file);
  return file !== undefined || text.trimEnd().endsWith(CONTINUE) ? text : `${text.trimEnd()}\n\n${CONTINUE}\n`;
}

// A new run of an ended job on another agent, model or effort, after its run stopped at its usage limit or its usage cap or a take
// stopped it: the new job
// takes over the worktree in its slot and the branch as they are, uncommitted edits included, and the old job's folder goes, so no
// later call reaches the worktree through it. Its brief is the --brief-file's text, else the old job's copy with CONTINUE added. The
// containers of the old job go first, as a cleanup removes them. A launch that fails leaves the old job as it was; nothing here
// removes a worktree. An old folder that cannot go stays, named in left.
function continueJob(id: string, argv: string[]) {
  const old = readJob<Job>(jobsDir(), id);
  if ('script' in old) throw new Error('a regenerate job runs no agent to continue');
  if (running(old)) throw new Error('the worker is running; stop it first');
  // Before anything moves: a clone that cleanup keeps (foreignGit) takes no new run.
  const foreign = cloned(old) ? foreignGit(old.worktree) : null;
  if (foreign) throw new Error(`the job's clone is kept: ${foreign}`);
  const { values } = parseArgs({ args: argv, options: Object.fromEntries(['agent', 'permission-mode', 'model', 'effort', 'plugins', 'account', 'sandbox', 'brief-file'].map((o) => [o, { type: 'string' as const }])), strict: true });
  if (values['permission-mode'] === undefined) throw new Error('usage: --permission-mode is required');
  const worker = workerOf(values);
  const plugins = pluginsOf(values['plugins']);
  // Before anything moves or goes, so a refused continue leaves the old job as it was. The sandbox is the one given, not the old job's.
  refuseHooksOff(worker);
  if (values['sandbox'] === undefined) throw new Error('usage: --sandbox is required');
  const account = accountOf(worker, values['account'], sandbox(values['sandbox']).name);
  const boxed = sandboxOf(worker, values['sandbox'], plugins, old.repo, old.app);
  // A sandbox runs in a clone of its own, which a linked worktree is not: a job continues in the form it started in.
  const clone = cloned(old);
  // A job's own clone keeps the origin URL it started with in its config, which its worker reads.
  if (clone && credentialed(git(old.worktree, 'remote', 'get-url', 'origin'))) throw refusal('refused start: the origin URL of the job\'s clone carries a user name or password, which the sandboxed worker would read: start a new worker');
  if (clone !== cloned({ sandbox: boxed.box.name })) throw new Error(`the job's worktree is ${clone ? 'a clone of its own' : 'a linked worktree of the clone'}, and sandbox ${boxed.box.name} runs in ${clone ? 'a linked worktree' : 'a clone of its own'}: continue it with its own sandbox, or start a new worker`);
  refuseOldClaude(program(agent(worker.agent).program), worker, join(jobsDir(), id), boxed.credentials ? VERSION_MS : undefined);
  refuseFallback(program(agent(worker.agent).program), inBox(worker, boxed.box), join(jobsDir(), id));
  const next = continuedBrief(values['brief-file'], join(jobsDir(), id, 'brief.md'));
  // The old job's folder goes below, with anything in it.
  if (inside(resolve(old.worktree), join(jobsDir(), id))) throw new Error('the job\'s worktree lies in its job folder, which continue removes: start a new worker');
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  const worktree = old.worktree;
  agent(worker.agent).refuseBranchHooks(worktree, mainCheckout(old.repo));
  const found = jobContainers([worktree], undefined, () => id);
  const containers = removeContainers(old.given ? createdSince(found, old.given) : found);
  mkdirSync(dir, { mode: 0o700 });
  // The old run's brief and result files moved aside for the launch.
  const aside: string[] = [];
  try {
    // Only inside a .cedarloom folder: a link there must not send the move elsewhere. writeBrief refuses any other .cedarloom.
    // A result file the stopped run left (one stopped at its usage cap may have written it) would be read as the new run's: the old
    // brief and result move aside, back when the launch fails, and go once it ran. A rename moves a link itself, never its target.
    let folder = false;
    try { folder = lstatSync(join(worktree, '.cedarloom')).isDirectory(); } catch { /* none: writeBrief makes it */ }
    if (folder) {
      for (const file of [BRIEF, RESULT]) {
        try { renameSync(join(worktree, file), join(worktree, `${file}${ASIDE}`)); aside.push(file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      }
    }
    writeBrief(worktree, next);
    writeFileSync(join(dir, 'brief.md'), next, { flag: 'wx' });
    // A linked worktree's git folder is the clone's, which job.json names; a clone of its own holds its own.
    launch(job, dir, worktree, clone ? join(worktree, '.git') : old.gitDir, old.repo, old.branch, worker, boxed, account, old.given, old.reads ?? []);
  } catch (e) {
    // The staged key goes first, whatever the restore below does; the launch's error is the one thrown.
    try { rmSync(join(dir, 'signing'), { recursive: true, force: true }); } catch { /* the folder's removal below tries again */ }
    // The probe's wrap may have made what the sandbox keeps outside the job folder.
    try { boxed.box.remove?.(dir); } catch { /* the launch's error says more */ }
    for (const file of aside) renameSync(join(worktree, `${file}${ASIDE}`), join(worktree, file));
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  // The new run is out and its id must reach the caller: a file or folder that stays is reported, not thrown, the old run's aside files
  // in aside and the old job's folder in left. The old job's key goes first, on its own.
  const kept: string[] = [], left: string[] = [];
  for (const file of aside) { try { rmSync(join(worktree, `${file}${ASIDE}`), { force: true }); } catch (e) { kept.push((e as Error).message); } }
  for (const path of [join(jobsDir(), id, 'signing'), join(jobsDir(), id)]) { try { rmSync(path, { recursive: true, force: true }); } catch (e) { left.push((e as Error).message); } }
  try { boxed.box.remove?.(join(jobsDir(), id)); } catch (e) { left.push((e as Error).message); }
  return { job, worktree, branch: old.branch, containers, ...(kept.length ? { aside: kept.join('; ') } : {}), ...(left.length ? { left: left.join('; ') } : {}) };
}

// A word for sh, whatever it holds.
export const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

// The worker's own session id and shell command to open it, from output.jsonl: Claude Code's session_id from its result object,
// Codex's thread_id from its thread.started event, OpenCode's sessionID from its first event, null for Antigravity, regenerate jobs,
// or before the output names one. A Codex worker in a container keeps its session and key in the container's CODEX_HOME, which the
// host's Codex cannot resume: null.
function sessionOf(id: string, job: Job): SessionLink | null {
  if ('script' in job || job.agent === 'antigravity' || (job.agent === 'codex' && CONTAINER_SANDBOXES.includes(job.sandbox))) return null;
  let output = '';
  try {
    output = readFileSync(join(jobsDir(), id, 'output.jsonl'), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (job.agent === 'claude') {
    const sid = runsOf(output).findLast((r) => r.session !== null)?.session ?? null;
    const acc = typeof job.account === 'string' && CSWAP_ACCOUNT.test(job.account) ? job.account : undefined;
    return sid ? { id: sid, open: `cd ${quoted(job.worktree)} && ${acc ? `cswap run ${acc} -- --resume ${sid}` : `claude --resume ${sid}`}` } : null;
  }
  if (job.agent === 'codex') {
    for (const line of output.split('\n')) {
      let v: { type?: unknown; thread_id?: unknown } | null;
      try { v = JSON.parse(line) as { type?: unknown; thread_id?: unknown } | null; } catch { continue; }
      if (v?.type === 'thread.started' && typeof v.thread_id === 'string' && JOB_ID.test(v.thread_id)) {
        return { id: v.thread_id, open: `cd ${quoted(job.worktree)} && codex resume ${v.thread_id}` };
      }
    }
    return null;
  }
  for (const line of output.split('\n')) {
    let v: { sessionID?: unknown } | null;
    try { v = JSON.parse(line) as { sessionID?: unknown } | null; } catch { continue; }
    if (typeof v?.sessionID === 'string' && OPENCODE_SESSION.test(v.sessionID)) {
      return { id: v.sessionID, open: `cd ${quoted(job.worktree)} && opencode --session ${v.sessionID}` };
    }
  }
  return null;
}

// A worker job's status names its session link, its sandbox and the repository it started from.
function status(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  const out = statusOf(id, job);
  const session = sessionOf(id, job);
  return 'script' in job ? { ...out, session: null } : { ...out, session, sandbox: job.sandbox, repo: job.repo };
}

function statusOf(id: string, job: Job) {
  // A run that only waits for the processes its CLI left (endLingering) reports the result; cleanup and continue still refuse it.
  if (running(job) && !existsSync(join(jobsDir(), id, GRACE))) return { job: id, status: 'running', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null };
  // A worker that ended without a result (a crash, a stop, a restart) failed. A script job's result is in its job folder, out of reach
  // of the commands it runs in the worktree.
  let result: Result | null;
  try {
    result = readResult('script' in job ? join(jobsDir(), id) : job.worktree, () => git(job.repo, 'remote', 'get-url', 'origin'));
  } catch (e) {
    return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: (e as Error).message };
  }
  if (!result) {
    if ('script' in job) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: `the regenerate job ended without ${RESULT}` };
    // The output and when it was last written, the time a reset given as a wait counts from.
    let output = '', at = Date.now();
    try {
      const fd = openSync(join(jobsDir(), id, 'output.jsonl'), 'r');
      try { at = fstatSync(fd).mtimeMs; output = readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
    } catch { /* none: no agent output to read */ }
    const runs = runsOf(output);
    const limit = agent(job.agent).limitOf(output, at);
    if (limit) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: `the worker stopped at the ${job.agent} usage limit`, limit: { agent: job.agent, resetsAt: limit.resetsAt === null ? null : new Date(limit.resetsAt).toISOString() } };
    if (deniedReads(output)) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: 'refused start: the agent denied the worker its file reads, as its permission mode allows none in a headless run', refused: true };
    // Its last two runs, the first and run's one resume, each ended that way.
    const reason = runs.length > 1 && runs.at(-1)?.stopped && runs.at(-2)?.stopped ? 'the worker ended its turn while a subagent still ran, also after its one resume, and the session stopped the subagent' : `the worker ended without ${RESULT}`;
    return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason };
  }
  return { job: id, status: result.reason === null ? 'done' : 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result };
}

function stop(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  // A runner killed before its own cleanup leaves its App token in the job folder: it goes here too. A container a stop before left
  // running is stopped again: the runner's end does not end it.
  // A runner that ended without a result left the processes its CLI started in its group (endLingering runs after a result only). With no
  // process at the runner's pid, which is never reused while its group lives, a group still alive is the worker's: stopped as well.
  if (!running(job) && !(startTime(job.pid, { excludeExited: true }) === null && othersInGroup(job.pid))) {
    removeAppToken(join(jobsDir(), id));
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
  return { job: id, stopped: true, ...containersOf(job) };
}
// The CLI of a container sandbox runs in its container, which no signal to the group reaches; the engine stops no paused container.
// Stops the containers of job's sandbox, if any. An engine not on PATH reads none: its containers count as kept, unread.
function containersOf(job: Job) {
  const box = engineOf(job);
  if (!box) return {};
  try { program(box); } catch { return { containers: { stopped: [], kept: [`${box} not found on PATH: its containers not read`] } }; }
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

function pause(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!running(job) || !signalGroup(job.pid, 'SIGSTOP')) return { job: id, paused: false, reason: 'the worker is not running' };
  // The runner of a job with a GitHub App token, the group's leader, goes on alone: it only waits for the CLI and renews the token, which
  // is then fresh when the worker resumes. A runner that ended meanwhile (ESRCH) leaves nothing to renew.
  if ('app' in job && job.app) try { process.kill(job.pid, 'SIGCONT'); } catch { /* ended */ }
  return { job: id, paused: true, ...pauseContainers(job, 'pause') };
}

function resume(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!running(job) || !signalGroup(job.pid, 'SIGCONT')) return { job: id, resumed: false, reason: 'the worker is not running' };
  return { job: id, resumed: true, ...pauseContainers(job, 'unpause') };
}

// The folder each tool labels a container with: the dev container CLI's workspace folder, Compose's project folder.
const FOLDER_LABELS = ['devcontainer.local_folder', 'com.docker.compose.project.working_dir'];
type Inspected = { Id: string; Name: string; Created?: string; State?: { Running?: boolean; Paused?: boolean; Restarting?: boolean; FinishedAt?: string }; Config?: { Labels?: Record<string, string> | null } };
// containers: those a cleanup removes, each with its label folder that matched, whether it runs (running, paused or restarting), when
// it was created or last stopped, whichever is later (ms, NaN when unread), and which image repositories were built for it; kept: a
// line for each engine it cannot list and each container a later step keeps.
export type Containers = { containers: { engine: string; id: string; name: string; folder: string; running: boolean; created: number; ended: number; built: (repository: string) => boolean }[]; kept: string[] };
// The containers of found created at or after since (an ISO time): those the worker of a job in a worktree its caller made (given)
// started there, and none of the caller's.
export const createdSince = (found: Containers, since: string): Containers => ({ ...found, containers: found.containers.filter((c) => c.created >= Date.parse(since)) });
// 10 seconds a call, so a hung engine leaves the cleanup inside the watcher's 2 minutes.
export const engine = (file: string, args: string[]) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
const firstLine = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '';
// Stops a running container: 5 seconds, then SIGKILL.
const stopOne = (c: Containers['containers'][number]) => engine(c.engine, ['stop', '-t', '5', c.id]);

// The containers of engines (Podman and Docker by default) a worker started from one of folders: those whose label folder is such a folder or inside it, by its
// path and, while it exists, its real path, running ones included; read before the worktree goes. An engine whose listing fails holds
// nothing back: one installed with its service off runs no container. A docker that is Podman's shim lists the same containers once.
// jobOf: the id of the job whose worktree holds a label folder, where known, for the images built for its containers (builtFor).
export function jobContainers(folders: string[], engines: string[] = ['podman', 'docker'], jobOf: (folder: string) => string | undefined = () => undefined): Containers {
  const found: Containers = { containers: [], kept: [] };
  const real = (path: string) => { try { return [resolve(path), realpathSync(path)]; } catch { return [resolve(path)]; } };
  const dirs = folders.filter((folder) => isAbsolute(folder) && resolve(folder) !== sep).flatMap(real);
  if (!dirs.length) return found;
  // A label is the folder's path as the tool saw it: compared after .. and links are resolved.
  const ours = (folder: string | undefined) => folder !== undefined && isAbsolute(folder) && real(folder).some((f) => dirs.some((dir) => f === dir || f.startsWith(dir + sep)));
  const seen = new Set<string>();
  for (const name of engines) {
    let file: string;
    try { file = program(name); } catch { continue; }
    try {
      // Only labelled containers: fewer to inspect, and none another tool removes in between can fail the read.
      const ids = [...new Set(FOLDER_LABELS.flatMap((label) => engine(file, ['ps', '-a', '-q', '--no-trunc', '--filter', `label=${label}`]).split('\n').filter(Boolean)))];
      if (!ids.length) continue;
      let listed: string;
      // A container removed since ps fails inspect with exit 1, which still prints the others.
      try { listed = engine(file, ['inspect', '--type', 'container', ...ids]); } catch (e) { listed = (e as { stdout?: string }).stdout ?? ''; if (!listed.trim()) throw e; }
      for (const c of JSON.parse(listed) as Inspected[]) {
        const labels = c.Config?.Labels ?? {};
        const folder = FOLDER_LABELS.map((label) => labels[label]).find(ours);
        if (seen.has(c.Id) || folder === undefined) continue;
        seen.add(c.Id);
        found.containers.push({ engine: file, id: c.Id, name: `${name} ${c.Name.replace(/^\//, '')}`, folder, running: !!(c.State?.Running || c.State?.Paused || c.State?.Restarting), created: Date.parse(c.Created ?? ''), ended: Math.max(Date.parse(c.Created ?? ''), Date.parse(c.State?.FinishedAt ?? '')), built: builtFor(labels, ours, jobOf(folder)) });
      }
    } catch (e) { found.kept.push(`${name} containers not read: ${firstLine(e)}`); }
  }
  return found;
}

// The image repositories built for a container, by its labels: Compose names its build <project>_<service> (podman-compose) or
// <project>-<service> (Docker Compose), the dev container CLI vsc-<folder name>-<sha256 of the folder>, with -features and -uid builds on top.
// Only the labels whose folder ours accepts count. A Compose project counts only when it ends with the first 8 characters of id, the
// job whose worktree holds the label folder that matched, as composeProject names it (the dev container CLI drops - and _ for an older
// Compose): without COMPOSE_PROJECT_NAME, the project is the compose file's name, which the repository's own clone shares.
const builtFor = (labels: Record<string, string>, ours: (folder: string | undefined) => boolean, id: string | undefined) => {
  const project = labels['com.docker.compose.project'], service = labels['com.docker.compose.service'], folder = labels['devcontainer.local_folder'];
  const job = id?.slice(0, 8);
  const compose = project && service && job && project.replace(/[-_]/g, '').endsWith(job) ? [`${project}_${service}`, `${project}-${service}`] : [];
  const vsc = folder !== undefined && ours(folder) ? new RegExp(`^vsc-[^/]*-${createHash('sha256').update(folder).digest('hex')}(-features)?(-uid)?$`) : null;
  return (repository: string) => compose.includes(repository) || !!vsc?.test(repository);
};

// The ID and layer chain (RootFS.Layers) of each image of refs, in their order; an image removed since is left out.
type Layered = { id: string; layers: string[] };
const layersOf = (file: string, refs: string[]): Layered[] => {
  let out: string;
  // An image removed since fails inspect with exit 1, which still prints the others.
  try { out = engine(file, ['image', 'inspect', '--format', '{{.Id}} {{json .RootFS.Layers}}', ...refs]); } catch (e) { out = (e as { stdout?: string }).stdout ?? ''; if (!out.trim()) throw e; }
  // An image without layers prints null.
  return out.split('\n').filter(Boolean).map((line) => ({ id: line.slice(0, line.indexOf(' ')), layers: (JSON.parse(line.slice(line.indexOf(' ') + 1)) as string[] | null) ?? [] }));
};
// The layer chains of the images of the engine's containers, running or not.
const containerLayers = (file: string) => {
  const ids = engine(file, ['ps', '-a', '-q', '--no-trunc']).split('\n').filter(Boolean);
  if (!ids.length) return [];
  let out: string;
  try { out = engine(file, ['inspect', '--type', 'container', '--format', '{{.Image}}', ...ids]); } catch (e) { out = (e as { stdout?: string }).stdout ?? ''; if (!out.trim()) throw e; }
  const images = [...new Set(out.split('\n').filter(Boolean))];
  return images.length ? layersOf(file, images) : [];
};
// Whether a container's image is the image of layers or builds on it: its chain starts with that image's. Docker's ps --filter
// ancestor= follows only the parent link the classic builder records, so it misses an image BuildKit built FROM it, such as the dev
// container CLI's -uid image (https://docs.docker.com/reference/cli/docker/container/ls/#ancestor). An image of the same layers and
// another config counts as used too. An image without layers, which every chain starts with, is used only as a container's image itself.
const usedBy = (used: Layered[], image: Layered) => used.some((c) => (image.layers.length ? image.layers.every((layer, i) => c.layers[i] === layer) : c.id === image.id));

// Removes the containers jobContainers found, a running one stopped first (5 seconds, then SIGKILL), with their anonymous volumes, each
// followed by the images built for it, so no container goes without its images tried: once it is gone, nothing links them to a job. A
// container whose engine cannot list its images stays, named as kept; the watcher's daily cleanup retries it only inside a job folder.
// Without --force the engine refuses a container found stopped that started since and an image a container uses, and of an image with
// more names it removes only the one named. A cleanup's output names each stopped, each removed and each kept. No container starts
// after 20 seconds; each engine call takes at most 10. shortcut: a container with many images can run the cleanup past the watcher's
// 120-second provider timeout after a slow discovery; bound the image removals when an engine shows it. shared: the watcher's daily
// cleanup, with the image repositories of the clones it watches (devcontainer.mts imageRepository) and the engines its config names.
// only: the shared image repositories it may touch, every one when not given (a test of a real engine, which must leave the others).
export function removeContainers(found: Containers, shared?: { watched: Set<string>; engines: string[] }, only?: Set<string>) {
  const stopped: string[] = [], removed: string[] = [], images: string[] = [], volumes: string[] = [], kept = [...found.kept];
  const end = Date.now() + 20_000;
  // Each engine's image names, read before its first removal until a read succeeds, without those removed since.
  const listed = new Map<string, string[]>();
  for (const c of found.containers) {
    if (Date.now() > end) { kept.push(`${c.name} not removed: no time left`); continue; }
    const name = basename(c.engine);
    let refs = listed.get(c.engine);
    if (!refs) {
      try { refs = engine(c.engine, ['images', '--format', '{{.Repository}}:{{.Tag}}']).split('\n').filter(Boolean); } catch (e) { kept.push(`${c.name} not removed: ${name} images not read: ${firstLine(e)}`); continue; }
      listed.set(c.engine, refs);
    }
    if (c.running) {
      try { stopOne(c); stopped.push(c.name); } catch (e) { kept.push(`${c.name} not stopped: ${firstLine(e)}`); continue; }
    }
    try { engine(c.engine, ['rm', '--volumes', c.id]); removed.push(c.name); } catch (e) { kept.push(`${c.name} not removed: ${firstLine(e)}`); continue; }
    // Podman names a local image localhost/<repository>; a child image (a longer name) goes before its parent.
    for (const ref of refs.filter((ref) => c.built(ref.replace(/^localhost\//, '').replace(/:[^:/]*$/, ''))).sort((a, b) => b.length - a.length)) {
      try { engine(c.engine, ['rmi', ref]); images.push(`${name} ${ref}`); refs.splice(refs.indexOf(ref), 1); } catch (e) { kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`); }
    }
  }
  // Then, on each engine whose images it read and each engine of shared.engines that is installed, the shared dev container images
  // (devcontainer.mts) and package cache volumes: an image goes once a newer one of its repository, of another key, replaced it, or
  // with shared, once shared.watched does not name its repository; a volume, a sandbox's one too, goes once no shared image of its repository is left, or
  // with shared, once shared.watched does not name it. No image goes that a container's image is or builds on (usedBy), and no volume
  // that a container uses, which the engine refuses too. The images of the newest key of a watched repository stay for the next
  // worker. The engines list images newest first.
  const engines = new Set(listed.keys());
  for (const name of shared?.engines ?? []) { try { engines.add(program(name)); } catch { /* not installed: it holds none */ } }
  const unwatched = (repository: string) => shared !== undefined && !shared.watched.has(repository);
  for (const file of engines) {
    // newest: the key of each repository's newest image; remaining: the repository of each shared image not removed.
    const name = basename(file), newest = new Map<string, string>(), remaining: string[] = [];
    let names: string[], refs: string[], used: Layered[];
    // The images read after the volumes: devcontainer.mts creates a volume after its image, so a volume listed has its image listed.
    // Then the layers of the containers' images.
    try {
      names = engine(file, ['volume', 'ls', '--format', '{{.Name}}']).split('\n');
      refs = engine(file, ['images', '--format', '{{.Repository}}:{{.Tag}}']).split('\n');
      used = containerLayers(file);
    } catch (e) { kept.push(`${name} shared images and volumes not read: ${firstLine(e)}`); continue; }
    for (const ref of refs.filter((ref) => ref.replace(/^localhost\//, '').startsWith(IMAGE_PREFIX))) {
      // <repository>:<key>, or <repository>/<service>:<key> for a Compose config: the newest image of a repository names the key whose
      // images stay, one per service of a Compose config.
      const image = ref.replace(/^localhost\//, ''), repository = image.split(/[/:]/)[0] as string, key = image.slice(image.lastIndexOf(':') + 1);
      if (only && !only.has(repository)) continue;
      remaining.push(repository);
      if (!newest.has(repository) && !unwatched(repository)) newest.set(repository, key);
      if (newest.get(repository) === key) continue;
      if (Date.now() > end) { kept.push(`${name} image ${ref} not removed: no time left`); continue; }
      try {
        const image = layersOf(file, [ref])[0];
        if (!image || usedBy(used, image)) continue;
        engine(file, ['rmi', ref]);
        images.push(`${name} ${ref}`);
        remaining.pop();
      } catch (e) { kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`); }
    }
    for (const volume of names.filter((v) => v.startsWith(IMAGE_PREFIX) && v.endsWith(PACKAGES_SUFFIX))) {
      // A repository name ends in its hash, never in SANDBOX_PACKAGES.
      const repository = volume.slice(0, -PACKAGES_SUFFIX.length).replace(new RegExp(`${SANDBOX_PACKAGES}$`), '');
      if ((only && !only.has(repository)) || (remaining.includes(repository) && !unwatched(repository))) continue;
      if (Date.now() > end) { kept.push(`${name} volume ${volume} not removed: no time left`); continue; }
      try {
        if (engine(file, ['ps', '-a', '-q', '--filter', `volume=${volume}`]).trim()) continue;
        engine(file, ['volume', 'rm', volume]);
        volumes.push(`${name} ${volume}`);
      } catch (e) { kept.push(`${name} volume ${volume} not removed: ${firstLine(e)}`); }
    }
  }
  return { stopped, removed, images, volumes, kept };
}

// Stops the running containers jobContainers found and keeps them all, for a later cleanup to remove. Its output names each stopped
// and each kept.
export function stopContainers(found: Containers) {
  const stopped: string[] = [], kept = [...found.kept];
  for (const c of found.containers.filter((c) => c.running)) {
    try { stopOne(c); stopped.push(c.name); } catch (e) { kept.push(`${c.name} not stopped: ${firstLine(e)}`); }
  }
  return { stopped, kept };
}

// Another job folder under root whose job.json names worktree, by its path or its real path; one whose job.json is unreadable names none.
export function otherHolder(root: string, id: string, worktree: string) {
  const real = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };
  const paths = new Set([resolve(worktree), real(worktree)]);
  return readdirSync(root).find((name) => {
    if (name === id || !JOB_ID.test(name)) return false;
    try {
      const other = readJob<{ worktree?: unknown }>(root, name).worktree;
      return typeof other === 'string' && (paths.has(resolve(other)) || paths.has(real(other)));
    } catch { return false; }
  });
}

// Removes the worktree, the folder, what its sandbox keeps outside it, the containers and the images built for them of a job whose
// worker no longer runs, or refuses a worktree with an unfinished git operation, uncommitted changes, untracked files or commits no
// origin branch holds (salvage.mts held):
// with mode.salvage it saves such work there first and removes it then. A dry run (mode.dryRun) only answers what it would do.
// A sandboxed job's clone of its own goes as a folder after the same checks. Its git folder is the worker's: one that is no real folder
// <worktree>/.git, whose work tree or common git folder is elsewhere (core.worktree, commondir), or that has an alternates file keeps
// the job, as the checks and the salvage would read that place. A worktree its caller made (given) stays as it is, unchecked, and takes no
// salvage.
export function removeJob(root: string, id: string, job: { repo: string; worktree: string; gitDir: string; branch: string; sandbox?: string; given?: string }, mode: Mode = {}) {
  // A slot is reused, and a continue whose old folder stayed leaves a second job.json for its worktree: the worktree is that job's.
  const holder = otherHolder(root, id, job.worktree);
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
  const foreign = cloned(job) && existsSync(job.worktree) ? foreignGit(job.worktree) : null;
  if (foreign) return { job: id, removed: false as const, reason: foreign, ...(mode.dryRun ? { dryRun: true as const } : {}) };
  // Read before the checks, so the removal follows them at once; a dry run removes none.
  const containers = mode.dryRun ? { containers: [], kept: [] } : jobContainers([job.worktree], undefined, () => id);
  const go = decide(id, job, mode);
  if ('out' in go) return go.out;
  dropWorktree(job.repo, job.worktree, cloned(job));
  const left = dropBox();
  rmSync(join(root, id), { recursive: true, force: true });
  return { job: id, removed: true, ...(go.salvaged ? { salvaged: go.salvaged } : {}), containers: removeContainers(containers), ...left };
}

function cleanup(id: string, mode: Mode) {
  const job = readJob<Job>(jobsDir(), id);
  if (running(job)) return { job: id, removed: false, reason: 'the worker is running; stop it first' };
  return removeJob(jobsDir(), id, job, mode);
}

// Parses `capabilities --agent <agent>` and returns the validated worker agent.
export function capabilitiesAgent(argv: string[]): Agent {
  const { values } = parseArgs({ args: argv, options: { agent: { type: 'string' } }, strict: true });
  return workerOf({ agent: values['agent'] }).agent;
}

function capabilities(argv: string[]): Capabilities {
  const a = capabilitiesAgent(argv);
  return { permissionMode: true, plugins: a === 'claude', worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: a !== 'antigravity', account: a === 'claude', worktree: true, read: true };
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  // Its stdout is the agent's output file: nothing of its own goes there.
  if (command === 'run') return void run(rest[0] ?? '', rest[1] ?? '', rest[2] ?? '', rest[3] ?? '', rest[4] ?? '', rest[5] ?? '');
  try {
    const out = command === 'capabilities' ? capabilities(rest)
      : command === 'start' ? start(rest)
      : command === 'regenerate' ? regenerate(rest)
      : command === 'status' ? status(rest[0] ?? '')
      : command === 'stop' ? stop(rest[0] ?? '')
      : command === 'pause' ? pause(rest[0] ?? '')
      : command === 'resume' ? resume(rest[0] ?? '')
      : command === 'cleanup' ? cleanup(rest[0] ?? '', cleanupMode(rest.slice(1)))
      : command === 'continue' ? continueJob(rest[0] ?? '', rest.slice(1))
      : (() => { throw new Error('usage: plain.mts capabilities|start|regenerate|status|stop|pause|resume|cleanup|continue'); })();
    console.log(JSON.stringify(out));
    if ('removed' in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    // Text from git or the worker could steer the terminal: control characters go.
    console.error(scrubbed(String((e as Error).message), known).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = (e as { refused?: unknown }).refused ? 3 : 2;
  }
}

// The watcher and the other providers import from here; only the command line runs main.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) main();
