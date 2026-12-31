// What a session provider needs to set up a worker, whichever tool hosts it: the environment and the git its programs run with, its
// state folder, its Claude Code settings, the checks of its reads, its brief and the merge into its worktree. The built-in
// session providers, the bench and the dev container script import it; it starts no worker and reads no credential.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { AccountProviderName, WrappedCommand } from '@cedarloom/contracts/accounts';
import { agent } from '@cedarloom/hosts/agent/contract';
import { hostPlugin } from '@cedarloom/hosts/agent/installs';
import { HOSTS, workerOf, type Agent, type Worker } from '@cedarloom/hosts/registry';
import { startShortAnswers } from '@cedarloom/hosts/short-answers';
import { escaped, REPO_VARS } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { leftovers, reap } from '@cedarloom/shared/leftovers';
import { requireProgram } from '@cedarloom/shared/lock';
import { METER_LINE } from '@cedarloom/shared/metrics';
import { lastWrite, stateFolder, userFolder } from '@cedarloom/shared/state';
import { accountsProvider } from '../accounts/registry.mts';
import { telemetrySettings } from './otel.mts';
import { mainCheckout } from './pinned-env.mts';
import { JOB_ID, readJob } from './process.mts';
import { BRIEF, METER, readBrief, RESULT } from './worker-files.mts';

// The caller's GIT_* variables would point the worker at another repository; inside a git hook its -c settings go too.
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
export const workerEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};

// A worker shares the repository's git config: no hook, fsmonitor, replace ref or lazy fetch it configured runs here.
export const git = (dir: string, ...args: string[]) => hookFreeGit(dir)(...args).trim();

// Makes git forget the worktree of repo that was at worktree, whose folder is gone, and no other: `git worktree prune` also drops the
// record of each one it cannot see now, as on a disk that is not mounted. A folder there is a later start's and stays; a locked record
// stays too, and one git has forgotten already is no error.
export function forgetWorktree(repo: string, worktree: string) {
  if (existsSync(worktree)) return;
  try { git(repo, 'worktree', 'remove', '--force', worktree); } catch (e) {
    if (!/is not a working tree|cannot remove a locked working tree/.test(String((e as { stderr?: unknown }).stderr ?? ''))) throw e;
  }
}

const STATE = stateFolder();
// A provider's folder of job folders: session/<provider>.
export const stateDir = (name: string) => join(STATE, name);

// Ends the Node.js processes an ended worker left outside its process group, such as a server its test detached, and names each in log,
// a file of the job folder dir. They are found by the job's temp folder, the worker's TMPDIR, which no other worker carries; not by
// dir, as a user's own program may name a log in it. One that ends by itself within 2 seconds is not killed. Throws an error marked
// mayRun where the processes cannot be listed or one still runs 2 seconds after its SIGKILL.
export function endLeftovers(dir: string, log: string) {
  const temp = join(dir, 'tmp');
  const left = () => { try { return leftovers(temp).length > 0; } catch (e) { throw Object.assign(new Error(`a process the worker left may still run: ${(e as Error).message}`, { cause: e }), { mayRun: true }); } };
  if (!left()) return;
  const lines = reap(temp, 2_000).map(({ pid, command }) => `${new Date().toISOString()} process left by the worker stopped: ${pid} ${escaped(command).slice(0, 200)}\n`);
  if (lines.length) try { appendFileSync(join(dir, log), lines.join(''), { mode: 0o600 }); } catch (e) { console.error(`${log} not written: ${(e as Error).message}`); }
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (const until = Date.now() + 2_000; left();) {
    if (Date.now() > until) throw Object.assign(new Error('a process the worker left still runs after SIGKILL'), { mayRun: true });
    Atomics.wait(wait, 0, 0, 100);
  }
}

// The worker's Compose project, <repo>-<first 8 characters of the job id>: devcontainer up names the project after the worktree's
// folder, the same for every worker, and would attach one worker to another's container. Compose takes [a-z0-9_-] only.
export const composeProject = (repo: string, job: string) => `${basename(repo).toLowerCase().replace(/[^a-z0-9_-]/g, '')}-${job.slice(0, 8)}`.replace(/^[-_]+/, '');

// A start the agent refuses for the worker's mode, its CLI missing or too old or its CedarLoom hooks turned off; main exits 3 with it, so the
// watcher starts no other worker on that agent.
export const refusal = (reason: string) => Object.assign(new Error(reason), { refused: true });
// The CLI of a worker's agent; one that is not on PATH refuses the start.
export const agentCli = (name: Agent) => { try { return requireProgram(agent(name).program); } catch (e) { throw refusal(`refused start: ${(e as Error).message}`); } };

// Whether path, a real path, is root or inside it.
export const inside = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
export const realOr = (path: string) => { try { return realpathSync(path); } catch { return resolve(path); } };

// Parses `capabilities --agent <agent>` and returns the validated worker agent.
export function capabilitiesAgent(argv: string[]): Agent {
  const { values } = parseArgs({ args: argv, options: { agent: { type: 'string' } }, strict: true });
  return workerOf({ agent: values['agent'] }).agent;
}

// A full commit id, as --merge takes it.
export const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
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

// The one nudge a worker whose turn ended without the result file gets, from each provider that nudges.
export const NUDGE = `Your turn ended without ${RESULT}. Go on with ${BRIEF} until its work is done, then write ${RESULT} as it says; if you cannot go on, write the file with your question or your reason.`;

// The line a continued run's brief ends with.
// When the agent of the worker in worktree last wrote its session's transcripts (ISO); null for an agent whose transcripts lie in no
// folder per project, and where none is there or readable. The error names no folder: a session profile's name can hold an address.
export function transcriptTime(agent: Agent, worktree: string): string | null {
  if (!HOSTS[agent].projectFolders) return null;
  try {
    const at = lastWrite(worktree);
    return at === null ? null : new Date(at).toISOString();
  } catch (e) {
    console.error(`last output not read: ${(e as NodeJS.ErrnoException).code ?? 'unreadable'}`);
    return null;
  }
}

const CONTINUE = 'The previous run stopped before its end; continue from the worktree\'s state.';
// A continued run's brief: the --brief-file's text (file), else the old job's copy (the file at copy) with CONTINUE added once; then the
// --note-file's text (note).
export function continuedBrief(file: string | undefined, copy: string, note?: string) {
  const text = file === undefined ? readFileSync(copy, 'utf8') : readBrief(file);
  const brief = file !== undefined || text.trimEnd().endsWith(CONTINUE) ? text : `${text.trimEnd()}\n\n${CONTINUE}\n`;
  return note === undefined ? brief : `${brief.trimEnd()}\n\n${readBrief(note).trimEnd()}\n`;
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

// Commands no worker runs, each reaching past its own job: git stash and git gc act on the git folder every worktree of the clone
// shares, gh pr merge is the owner's merge, and podman system reset removes every container and image of the machine.
const DENY = ['git stash', 'git gc', 'gh pr merge', 'podman system reset'].map((command) => `Bash(${command}:*)`);
// The plugin every worker loads.
export const CEDARLOOM = 'cedarloom@cedarloom';
// The id Claude Code gives it where it loads it with --plugin-dir.
export const INLINE = 'cedarloom@inline';
// The time claude plugin list gets, outside a sandbox.
export const PLUGIN_LIST_MS = 60_000;

// Drops CLAUDE_CONFIG_DIR when launching on an account, as the accounts provider's wrap sets the account's own.
export const withoutClaudeConfigDir = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'CLAUDE_CONFIG_DIR'));

// The account a worker runs on (--account) and the accounts provider whose wrap launches it there (--accounts-provider).
export type WorkerAccount = { id: string; provider: AccountProviderName };

// The command that runs args on account through its accounts provider, interactive for one a person runs later; a wrap that fails
// refuses the start.
export function wrapped(account: WorkerAccount, args: string[], interactive = false): WrappedCommand {
  try {
    return accountsProvider(account.provider).wrap!(account.id, args, interactive);
  } catch (e) {
    throw refusal(`refused start: accounts provider ${account.provider} wrap failed: ${(e as Error).message}`);
  }
}

// The plugins CedarLoom's manifest names as dependencies, by id, of its own marketplace where it names none: while one is off, Claude Code
// loads no CedarLoom. The manifest is that of each install in listed, which can be of another version than this code; where none can be
// read, this plugin's own.
function dependencies(listed: Listed[]): string[] {
  const named = (folder: string) => {
    const { dependencies: all = [] } = JSON.parse(readFileSync(join(folder, '.claude-plugin', 'plugin.json'), 'utf8')) as { dependencies?: { name: string; marketplace?: string }[] };
    return all.map((d) => `${d.name}@${d.marketplace ?? 'cedarloom'}`);
  };
  const installed = listed.flatMap((p) => {
    if (p.id !== CEDARLOOM || typeof p.installPath !== 'string') return [];
    try { return [named(p.installPath)]; } catch { return []; }
  });
  if (installed.length) return installed.flat();
  const own = hostPlugin('claude');
  return own ? named(own) : [];
}

// What claude plugin list --json prints in worktree, started with args, a worker's --settings and --plugin-dir options. When account is
// set, it lists the plugins inside that account's profile through its accounts provider's wrap, never leaking its stderr or emails on
// failure. A listing that fails fails the start.
type Listed = { id: string; enabled?: unknown; errors?: unknown; installPath?: unknown };
function pluginList(worktree: string, ms: number, account?: WorkerAccount, args: string[] = [], env = workerEnv()): Listed[] {
  const list = [...args, 'plugin', 'list', '--json'];
  let raw: string;
  if (account !== undefined) {
    const cmd = wrapped(account, list);
    const run = `plugin list on account ${account.id} of ${account.provider}`;
    try {
      raw = execFileSync(cmd.file, cmd.args, { cwd: worktree, env: withoutClaudeConfigDir(env), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
    } catch (e) {
      const err = e as { code?: unknown; status?: number | null; signal?: string | null; killed?: boolean };
      if (err.code === 'ETIMEDOUT' || err.killed) throw new Error(`${run} ran past ${Math.ceil(ms / 1000)} s`);
      if (typeof err.status === 'number') throw new Error(`${run} failed with exit status ${err.status}`);
      if (err.signal) throw new Error(`${run} ended with ${err.signal}`);
      throw new Error(`${run} failed`);
    }
  } else {
    raw = execFileSync(requireProgram('claude'), list, { cwd: worktree, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  }
  let listed: unknown;
  try { listed = JSON.parse(raw); } catch {
    throw new Error(account !== undefined ? `plugin list --json on account ${account.id} of ${account.provider} printed no JSON` : 'claude plugin list --json printed no JSON');
  }
  if (!Array.isArray(listed) || listed.some((p) => typeof (p as { id?: unknown } | null)?.id !== 'string')) throw new Error('claude plugin list --json printed no list of plugins with ids');
  return listed as Listed[];
}

// The hook of a Claude Code worker that shows METER after a tool call, once per write of it, with no turn of its own. A subagent's call,
// whose event has an agent_id, leaves it to the worker's own. It takes the file by a rename first, so a line written meanwhile stays for
// the next call. No single quote in the script: sh quotes it with them.
const SHOW_METER = `const fs = require("node:fs"), meter = process.argv[1], mine = meter + "." + process.pid;
if ("agent_id" in JSON.parse(fs.readFileSync(0, "utf8"))) process.exit();
try { fs.renameSync(meter, mine); } catch { process.exit(); }
const line = fs.readFileSync(mine, "utf8").split("\\n").find((l) => /^${METER_LINE}$/.test(l));
fs.rmSync(mine);
if (line) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: line } }));`;
export const METER_HOOK = { matcher: '*', hooks: [{ type: 'command', command: `f="$CLAUDE_PROJECT_DIR/${METER}"; [ -f "$f" ] || exit 0; node -e '${SHOW_METER}' "$f"; exit 0` }] };

// A Claude Code worker's settings, passed with --settings, which outranks the user's, project's and local settings key by key: DENY,
// its hooks on, whatever their disableAllHooks says, the user's claude.ai connectors off (tool servers of the user and the project stay), METER_HOOK, and each plugin claude plugin list knows in worktree switched off but CedarLoom, its dependencies and any extraEnabled ids bench passes.
// On an account every plugin of its profile is off, because CedarLoom, its dependencies and extension agent plugins load via --plugin-dir
// (pluginFolders). Claude Code's own plugins (@builtin) stay as they are.
// reads: the folders of earlier flow steps' outputs (start --read): a Read allow rule and an Edit deny rule of each, and no working folder.
export function workerSettings(worktree: string, extraEnabled: string[] = [], ms = PLUGIN_LIST_MS, account?: WorkerAccount, reads: string[] = []) {
  const listed = pluginList(worktree, ms, account);
  const off = listed.map((p) => p.id).filter((id) => !id.endsWith('@builtin'));
  const on = account !== undefined ? [] : [CEDARLOOM, ...dependencies(listed), ...extraEnabled];
  return { disableAllHooks: false, disableClaudeAiConnectors: true, hooks: { PostToolUse: [METER_HOOK] }, ...telemetrySettings(), permissions: { deny: [...DENY, ...reads.map((folder) => `Edit(/${folder}/**)`)], ...(reads.length ? { allow: reads.map((folder) => `Read(/${folder}/**)`) } : {}) }, enabledPlugins: Object.fromEntries([...off.map((id) => [id, false]), ...on.map((id) => [id, true])]) };
}

// Claude Code's setting for short answers, for a worker's settings beside workerSettings: empty where the user or the project set their own.
// local false: worktree's local settings are the worker's own.
export function workerStyle(worktree: string, local = true): Record<string, string> {
  const short = startShortAnswers('claude', { folder: worktree, main: mainCheckout(worktree), local });
  return short === null ? {} : { [short.key]: short.value };
}

/** Why Claude Code would run a worker in worktree without CedarLoom, the guard with it, undefined where it loads the plugin id: with args,
 * the worker's --settings and --plugin-dir options, it lists id off, not at all or with an error, such as a dependency that is off. */
export function unloaded(id: string, worktree: string, args: string[], ms = PLUGIN_LIST_MS, account?: WorkerAccount, env = workerEnv()): string | undefined {
  const found = pluginList(worktree, ms, account, args, env).filter((p) => p.id === id);
  const errors = new Set(found.flatMap((p) => (Array.isArray(p.errors) ? p.errors.map(String) : [])));
  if (errors.size) return [...errors].join('; ');
  if (!found.length) return `${id} is not installed`;
  return found.every((p) => p.enabled === true) ? undefined : `${id} is off`;
}

/** Refuses the start of a Claude Code worker that would run without CedarLoom (unloaded). file: its --settings file, null where the
 * worktree holds its settings; folders: its --plugin-dir folders. A sandboxed one (boxed) is listed with an empty config folder, as its
 * own is. */
export function refuseUnloaded(worktree: string, file: string | null, folders: string[], { account, boxed = false, ms }: { account?: WorkerAccount | undefined; boxed?: boolean; ms?: number } = {}) {
  const args = [...(file === null ? [] : ['--settings', file]), ...folders.flatMap((folder) => ['--plugin-dir', folder])];
  const { CLAUDE_CODE_PLUGIN_CACHE_DIR: _cache, CLAUDE_CODE_PLUGIN_DIRS: _dirs, ...env } = workerEnv();
  const empty = boxed ? mkdtempSync(join(tmpdir(), 'cedarloom-claude-')) : null;
  let why: string | undefined;
  try {
    why = unloaded(account || boxed ? INLINE : CEDARLOOM, worktree, args, ms, account, empty === null ? undefined : { ...env, CLAUDE_CONFIG_DIR: empty });
  } finally { if (empty !== null) rmSync(empty, { recursive: true, force: true }); }
  if (why !== undefined) throw refusal(`refused start: Claude Code would run the worker without CedarLoom: ${why}`);
}

// Refuses a worker whose signed-in account lacks its mode (modeCheck), before it runs.
export function refuseFallback(cli: string, worker: Worker, dir: string) {
  const check = agent(worker.agent).modeCheck?.(worker);
  if (!check) return;
  const probe = spawnSync(cli, check.args, { cwd: dir, env: workerEnv(), encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL', windowsHide: true });
  if (probe.error) throw probe.error;
  const problem = check.problem(probe.stderr);
  if (problem !== null) throw refusal(`refused start: ${problem}`);
}
