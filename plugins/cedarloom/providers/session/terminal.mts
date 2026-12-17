// The terminal session provider (docs/providers/session.md#the-terminal-provider): runs one interactive worker (`claude`, `codex` or `agy`) per
// job in a new window of the user's terminal app, in a detached git worktree set up as the plain provider does, so the user can watch
// and answer it.
// Usage: node terminal.mts capabilities --agent <agent> | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] --brief-file <path> --agent <agent> --permission-mode <mode>
//   [--model <model>] [--effort <level>] [--terminal-command <JSON argv>] [--plugins <JSON list>] [--account <n>] [--worktrees-beside-clone] | status <job> | stop <job> | pause <job> | resume <job> | cleanup <job> [--dry-run | --salvage <folder>];
//   `record <job folder> <pid>` is the launch script's own call.
import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeDependencyPluginDirs } from '../../core/skills.mts';
import { accountsProvider } from '../accounts/contract.mts';
import { agent } from '../agent/contract.mts';
import { configDir } from '../agent/opencode.mts';
import { accountOf, BRIEF, capabilitiesAgent, composeProject, git, PLUGIN, pluginDirs, pluginsOf, program, PROMPT, quoted, readJob, readResult, removeJob, RESULT, startJob, startTime, stateDir, workerEnv, workerSettings, writeBrief, writeJob, type Result } from './plain.mts';
import type { Capabilities } from './run.mts';
import { cleanupMode, readSmall, type Mode } from './salvage.mts';
import { VERDICTS } from '../../core/verdict.mts';
import { POINT_FILES } from '../../core/point-step.mts';

// pid and started: the worker's process, which the launch script records before start returns.
type Job = { job: string; repo: string; worktree: string; gitDir: string; branch: string; pid?: number; started?: string };
type Status = 'running' | 'needs-you' | 'done' | 'failed' | 'stopped';

const SELF = fileURLToPath(import.meta.url);
// The time a window gets to record its worker before start fails.
const LAUNCH_WAIT = 30_000;
const jobsDir = () => stateDir('session/terminal');

// The variables that choose the plugins Claude Code loads.
const CLAUDE_VARS = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR', 'CLAUDE_CODE_PLUGIN_DIRS'];

// The launch prefix: --terminal-command, else the platform's own terminal. The script path goes last.
function prefix(given: string | undefined): string[] {
  if (given !== undefined) {
    let argv: unknown;
    try { argv = JSON.parse(given); } catch { argv = null; }
    if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== 'string' || !a)) throw new Error('usage: --terminal-command must be a JSON list of non-empty strings, the program first');
    return argv as string[];
  }
  if (process.platform === 'darwin') return ['open', '-a', 'Terminal'];
  if (process.platform === 'linux') return ['x-terminal-emulator', '-e'];
  throw new Error(`no default terminal on ${process.platform}: set terminalCommand`);
}

// The status from what the job left: the result file wins, even while the session stays open, since an interactive session does not
// end on its own. alive: the recorded worker runs; state: what the hooks last wrote; error: why the result file was refused; writing:
// it is no JSON yet.
export function terminalStatus({ alive, state, result, error, writing }: { alive: boolean; state: string | null; result: Result | null; error: string | null; writing: boolean }): { status: Status; result: Result | null; reason?: string } {
  if (result) return { status: result.reason === null ? 'done' : 'failed', result };
  // A worker that still runs may be writing the file: it counts once it parses.
  if (error && !(alive && writing)) return { status: 'failed', result: null, reason: error };
  // A fixed reason: the watcher posts it, and the notification's text is the worker's.
  if (alive) return state === 'needs-you' ? { status: 'needs-you', result: null, reason: 'the worker waits for a person in its terminal window' } : { status: 'running', result: null };
  return { status: 'stopped', result: null };
}

const alive = (job: Job) => job.pid !== undefined && startTime(job.pid) === job.started;

function start(argv: string[]) {
  let dirs: string[] = [];
  let account: string | undefined;
  return startJob(argv, jobsDir(), [RESULT, BRIEF, VERDICTS, POINT_FILES], ({ job, dir, worktree, gitDir, repo, branch, worker, brief, values }) => {
    const launch = prefix(values['terminal-command']);
    const [first = '', ...rest] = launch;
    const launcher = isAbsolute(first) ? first : program(first);
    const cli = program(agent(worker.agent).program);
    writeBrief(worktree, brief);
    // Hooks of a Claude Code worker's session: a notification that it waits for a person (a permission prompt, an idle prompt, a form) means
    // needs-you; a prompt or a tool call means it works again. PreToolUse fires before the permission prompt, PostToolUse after it.
    // Each hook process writes its own temporary file ($$), so hooks that run at once do not share one.
    const write = (name: string, value: string) => `printf '%s' ${value} > ${quoted(join(dir, `${name}.`))}$$.tmp && mv ${quoted(join(dir, `${name}.`))}$$.tmp ${quoted(join(dir, name))}`;
    const working = { hooks: [{ type: 'command', command: write('state', 'running') }] };
    const settings = {
      hooks: {
        Notification: [{ matcher: 'permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog', hooks: [{ type: 'command', command: write('state', 'needs-you') }] }],
        UserPromptSubmit: [working],
        PreToolUse: [{ matcher: '*', ...working }],
        PostToolUse: [{ matcher: '*', ...working }],
      },
    };
    // shortcut: Codex, Antigravity and OpenCode sessions get no such hooks, so they read as running until they end; add their hooks once a
    // worker on them waits unseen.
    // With the deny rules and plugin allowlist of a plain worker; extension agent plugins (and CedarLoom under cswap --account)
    // load via --plugin-dir after --settings.
    if (worker.agent === 'claude') writeFileSync(join(dir, 'settings.json'), `${JSON.stringify({ ...workerSettings(worktree, [], undefined, account), ...settings }, null, 2)}\n`);
    const extra = worker.agent === 'claude' ? ['--settings', join(dir, 'settings.json'), ...(account ? [...new Set([PLUGIN, ...claudeDependencyPluginDirs(), ...dirs])] : dirs).flatMap((d) => ['--plugin-dir', d])] : [];
    const cliArgs = agent(worker.agent).args(worker, 'session', PROMPT, extra);
    const execArgv = account ? (() => { const w = accountsProvider('cswap').wrap!(account, cliArgs); return [w.file, ...w.args]; })() : [cli, ...cliArgs];
    const script = join(dir, 'run.sh');
    writeFileSync(script, [
      '#!/bin/sh',
      `# CedarLoom worker ${job}: records its process, then becomes ${agent(worker.agent).program} in the worktree.`,
      'unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX',
      // In the script, since the window's environment is the terminal app's, not this call's.
      `export COMPOSE_PROJECT_NAME=${quoted(composeProject(repo, job))}`,
      // Claude Code's config and plugin folders as the plugin listing of workerSettings read them, which the window's own may differ from.
      // With cswap --account, unset CLAUDE_CONFIG_DIR so cswap sets the session profile's own without warning.
      ...CLAUDE_VARS.map((k) => { const v = account && k === 'CLAUDE_CONFIG_DIR' ? undefined : process.env[k]; return v === undefined ? `unset ${k}` : `export ${k}=${quoted(v)}`; }),
      // The Codex home whose CedarLoom hooks the start checked (refuseHooksOff), which the window's own may differ from.
      ...(worker.agent === 'codex' ? [`export CODEX_HOME=${quoted(process.env['CODEX_HOME'] || join(homedir(), '.codex'))}`] : []),
      // The OpenCode config folder whose plugins the start checked (refuseHooksOff).
      ...(worker.agent === 'opencode' ? [`export OPENCODE_CONFIG_DIR=${quoted(configDir(process.env))}`] : []),
      `cd ${quoted(worktree)} || exit 1`,
      // The job folder, not the job id: the window's environment may set another XDG_STATE_HOME than this call's.
      `${quoted(process.execPath)} ${quoted(SELF)} record ${quoted(dir)} "$$" || exit 1`,
      `exec ${execArgv.map(quoted).join(' ')}`,
      '',
    ].join('\n'), { mode: 0o700 });
    writeJob(jobsDir(), { job, repo, worktree, gitDir, branch } satisfies Job);
    // Detached and never waited on: some terminals' commands (kitty <script>) run as long as the window stays open. Status, stop and
    // cleanup follow the recorded worker, never this process.
    const log = openSync(join(dir, 'launch.log'), 'a');
    const child = spawn(launcher, [...rest, script], { cwd: dir, env: workerEnv(), detached: true, stdio: ['ignore', log, log], windowsHide: true });
    child.on('error', () => {});
    closeSync(log);
    if (child.pid === undefined) throw new Error(`${first} did not start`);
    child.unref();
    // Returns once the window recorded its worker, so a terminal that opens nothing fails the start and costs no follow-up.
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (const until = Date.now() + LAUNCH_WAIT; readJob<Job>(jobsDir(), job).pid === undefined;) {
      if (Date.now() > until) throw new Error(`no worker started in a terminal window within ${LAUNCH_WAIT / 1000} seconds: check terminalCommand; the launcher said: ${readFileSync(join(dir, 'launch.log'), 'utf8').trim().split('\n')[0] || 'nothing'}`);
      Atomics.wait(pause, 0, 0, 250);
    }
  }, ['terminal-command', 'plugins', 'account'], (worker, values) => {
    const plugins = pluginsOf(values['plugins']);
    account = accountOf(worker, values['account']);
    dirs = worker.agent === 'claude' ? pluginDirs(plugins) : [];
    return false;
  });
}

// The launch script's call: records its own process, which then becomes the agent's CLI, so status and stop follow that process.
function record(folder: string, pidText: string) {
  const pid = Number(pidText);
  if (!isAbsolute(folder) || !Number.isInteger(pid) || pid !== process.ppid) throw new Error('usage: record takes the job folder and the process id of the launch script that runs it');
  const job = readJob<Job>(dirname(folder), basename(folder));
  if (job.pid !== undefined) throw new Error('the job recorded its worker already');
  writeJob(dirname(folder), { ...job, pid, started: startTime(pid) ?? '' });
  return { job: job.job, pid };
}

function status(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  const dir = join(jobsDir(), id);
  let result: Result | null = null;
  let error: string | null = null;
  let writing = false;
  try { result = readResult(job.worktree, () => git(job.repo, 'remote', 'get-url', 'origin')); } catch (e) { error = (e as Error).message; writing = e instanceof SyntaxError; }
  const s = terminalStatus({ alive: alive(job), state: readSmall(join(dir, 'state')), result, error, writing });
  return { job: id, status: s.status, worktree: job.worktree, branch: job.branch, result: s.result, session: null, ...(s.reason === undefined ? {} : { reason: s.reason }) };
}

// SIGTERM to the worker, SIGKILL after 10 seconds if the same process still runs. Processes it started may outlive it.
function end(job: Job) {
  const signal = (name: NodeJS.Signals) => { try { process.kill(job.pid as number, name); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e; } };
  signal('SIGCONT');
  signal('SIGTERM');
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && alive(job); i++) Atomics.wait(wait, 0, 0, 500);
  if (alive(job)) signal('SIGKILL');
}

function pause(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!alive(job)) return { job: id, paused: false, reason: 'the worker is not running' };
  try { process.kill(job.pid as number, 'SIGSTOP'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return { job: id, paused: false, reason: 'the worker is not running' }; throw e; }
  return { job: id, paused: true };
}

function resume(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!alive(job)) return { job: id, resumed: false, reason: 'the worker is not running' };
  try { process.kill(job.pid as number, 'SIGCONT'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return { job: id, resumed: false, reason: 'the worker is not running' }; throw e; }
  return { job: id, resumed: true };
}

// A worker that wrote its result has ended, though its session may stay open: stop closes that session and reports no stop, so its
// result still counts.
function stop(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!alive(job)) return { job: id, stopped: false, reason: 'the worker is not running' };
  const ended = ['done', 'failed'].includes(status(id).status);
  end(job);
  return ended ? { job: id, stopped: false, reason: 'the worker had ended; its session is closed' } : { job: id, stopped: true };
}

// A done or failed worker's session stays open until cleanup ends it, a dry run's too; a running or waiting one is refused.
function cleanup(id: string, mode: Mode) {
  const job = readJob<Job>(jobsDir(), id);
  const { status: now } = status(id);
  if (now === 'running' || now === 'needs-you') return { job: id, removed: false, reason: 'the worker is running; stop it first' };
  if (alive(job) && !mode.dryRun) end(job);
  return removeJob(jobsDir(), id, job, mode);
}

function capabilities(argv: string[]): Capabilities {
  const a = capabilitiesAgent(argv);
  return { permissionMode: true, plugins: a === 'claude', worktreesBesideClone: true, terminalCommand: true, needsYou: a === 'claude', limit: false, link: false, account: a === 'claude' };
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    const out = command === 'capabilities' ? capabilities(rest)
      : command === 'start' ? start(rest)
      : command === 'status' ? status(rest[0] ?? '')
      : command === 'stop' ? stop(rest[0] ?? '')
      : command === 'pause' ? pause(rest[0] ?? '')
      : command === 'resume' ? resume(rest[0] ?? '')
      : command === 'cleanup' ? cleanup(rest[0] ?? '', cleanupMode(rest.slice(1)))
      : command === 'record' ? record(rest[0] ?? '', rest[1] ?? '')
      : (() => { throw new Error('usage: terminal.mts capabilities|start|status|stop|pause|resume|cleanup'); })();
    console.log(JSON.stringify(out));
    if ('removed' in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    // Text from git or the worker could steer the terminal: control characters go.
    console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = (e as { refused?: unknown }).refused ? 3 : 2;
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain()) main();
