// The terminal session provider (docs/providers/session.md#the-terminal-provider): runs one interactive worker (`claude`, `codex` or `agy`) per
// job in a new window of the user's terminal app, in a detached git worktree set up as the plain provider does, so the user can watch
// and answer it. With --sandbox srt, on Linux only, a Claude Code worker runs inside srt as a plain one does, in a clone of its own: the
// start reads its credentials and probes the sandbox, and hands the tokens to the window's runner (`boxed`) through a FIFO in the job
// folder, so the launch script and the disk hold none.
// Usage: node terminal.mts capabilities --agent <agent> | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] --brief-file <path> --agent <agent> --permission-mode <mode>
//   [--model <model>] [--effort <level>] [--terminal-command <JSON argv>] [--plugins <JSON list>] [--account <n>] [--sandbox none|srt] [--worktrees-beside-clone] | status <job> | stop <job> | pause <job> | resume <job> | cleanup <job> [--dry-run | --salvage <folder>];
//   `record <job folder> <pid>` and `boxed <job folder>` are the launch script's own calls.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, constants, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeDependencyPluginDirs } from '../../core/skills.mts';
import { accountsProvider } from '../accounts/contract.mts';
import { agent } from '../agent/contract.mts';
import { configDir } from '../agent/opencode.mts';
import { accountOf, BRIEF, boxJobOf, capabilitiesAgent, composeProject, credentialsInput, git, PLUGIN, pluginDirs, PLUGINS_MS, pluginsOf, probe, program, PROMPT, quoted, readJob, readResult, refusal, removeJob, renewal, RESULT, runEnv, sandboxOf, signalGroup, stageKey, startJob, startTime, stateDir, tokensOf, workerEnv, workerSettings, writeBrief, writeJob, type Result } from './plain.mts';
import { sandbox, type Command, type SandboxJob } from '../sandbox/contract.mts';
import { startProxy } from '../sandbox/proxy.mts';
import { removeAppToken, writeAppToken } from '../sandbox/srt.mts';
import type { Worker } from '../agent/contract.mts';
import type { Capabilities } from './run.mts';
import { cleanupMode, readSmall, type Mode } from './salvage.mts';
import { VERDICTS } from '../../core/verdict.mts';
import { POINT_FILES } from '../../core/point-step.mts';

// pid and started: the worker's process, which the launch script records before start returns. A sandboxed job's (sandbox, box): its
// sandbox, the worker, the sandbox job and the command its runner wraps, none of it a secret; its pid is the runner's, which leads the
// window's process group with the sandboxed CLI in it.
type Boxed = { worker: Worker; job: SandboxJob; run: Command };
type Job = { job: string; repo: string; worktree: string; gitDir: string; branch: string; pid?: number; started?: string; sandbox?: string; box?: Boxed };
type Status = 'running' | 'needs-you' | 'done' | 'failed' | 'stopped';

const SELF = fileURLToPath(import.meta.url);
// The time a window gets to record its worker before start fails.
const LAUNCH_WAIT = 30_000;
const jobsDir = () => stateDir('session/terminal');
// The FIFO in a sandboxed job's folder that start writes the tokens to once its runner opens it.
const TOKENS = 'tokens';
// The folder of a job's hooks' state file: a sandboxed worker writes only its clone, <job>/home and <job>/tmp (srt.mts).
const stateFolder = (dir: string, job: Job) => (job.sandbox ? join(dir, 'tmp') : dir);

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
  let boxed: ReturnType<typeof sandboxOf> | undefined;
  const excluded = [RESULT, BRIEF, VERDICTS, POINT_FILES];
  return startJob(argv, jobsDir(), excluded, ({ job, dir, worktree, gitDir, repo, branch, worker, brief, values }) => {
    const launch = prefix(values['terminal-command']);
    const [first = '', ...rest] = launch;
    const launcher = isAbsolute(first) ? first : program(first);
    const cli = program(agent(worker.agent).program);
    writeBrief(worktree, brief);
    const record: Job = { job, repo, worktree, gitDir, branch, ...(boxed ? { sandbox: boxed.box.name } : {}) };
    const states = stateFolder(dir, record);
    if (boxed) mkdirSync(states, { mode: 0o700 });
    // Hooks of a Claude Code worker's session: a notification that it waits for a person (a permission prompt, an idle prompt, a form) means
    // needs-you; a prompt or a tool call means it works again. PreToolUse fires before the permission prompt, PostToolUse after it.
    // Each hook process writes its own temporary file ($$), so hooks that run at once do not share one.
    const write = (name: string, value: string) => `printf '%s' ${value} > ${quoted(join(states, `${name}.`))}$$.tmp && mv ${quoted(join(states, `${name}.`))}$$.tmp ${quoted(join(states, name))}`;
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
    // load via --plugin-dir after --settings, and under srt its wrap passes them.
    if (worker.agent === 'claude') writeFileSync(join(dir, 'settings.json'), `${JSON.stringify({ ...workerSettings(worktree, [], boxed ? PLUGINS_MS : undefined, account), ...settings }, null, 2)}\n`);
    const extra = worker.agent === 'claude' ? ['--settings', join(dir, 'settings.json'), ...(boxed ? [] : (account ? [...new Set([PLUGIN, ...claudeDependencyPluginDirs(), ...dirs])] : dirs).flatMap((d) => ['--plugin-dir', d]))] : [];
    const cliArgs = agent(worker.agent).args(worker, 'session', PROMPT, extra);
    const execArgv = account ? (() => { const w = accountsProvider('cswap').wrap!(account, cliArgs); return [w.file, ...w.args]; })() : [cli, ...cliArgs];
    if (boxed?.credentials) {
      // The sandbox job and the variables its runner wraps the CLI with, as the plain provider's launch has them; the probe refuses a
      // sandbox that does not start for this job before any window opens.
      stageKey(dir, boxed.credentials.key);
      const boxJob = boxJobOf(dir, worktree, repo, boxed);
      const env = { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: states };
      const run = { file: cli, args: cliArgs, env: Object.fromEntries(Object.entries(env).filter(([k]) => runEnv(k))) };
      probe(boxed.box, boxJob, cli, boxed.credentials.tokens, run.env);
      record.box = { worker, job: boxJob, run };
      execFileSync('mkfifo', ['-m', '600', join(dir, TOKENS)], { stdio: 'ignore' });
    }
    const script = join(dir, 'run.sh');
    writeFileSync(script, [
      '#!/bin/sh',
      `# CedarLoom worker ${job}: records its process, then becomes ${boxed ? 'the runner of' : ''}${agent(worker.agent).program}${boxed ? ` in ${boxed.box.name}` : ''} in the worktree.`,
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
      // A sandboxed job's runner reads its tokens from the FIFO: this script holds none.
      boxed ? `exec ${quoted(process.execPath)} ${quoted(SELF)} boxed ${quoted(dir)}` : `exec ${execArgv.map(quoted).join(' ')}`,
      '',
    ].join('\n'), { mode: 0o700 });
    writeJob(jobsDir(), record);
    // Detached and never waited on: some terminals' commands (kitty <script>) run as long as the window stays open. Status, stop and
    // cleanup follow the recorded worker, never this process.
    const log = openSync(join(dir, 'launch.log'), 'a');
    const child = spawn(launcher, [...rest, script], { cwd: dir, env: workerEnv(), detached: true, stdio: ['ignore', log, log], windowsHide: true });
    child.on('error', () => {});
    closeSync(log);
    if (child.pid === undefined) throw new Error(`${first} did not start`);
    child.unref();
    // Returns once the window recorded its worker, and a sandboxed one's runner took its tokens, so a terminal that opens nothing fails
    // the start and costs no follow-up.
    const pause = new Int32Array(new SharedArrayBuffer(4));
    let handed = !boxed?.credentials;
    try {
      for (const until = Date.now() + LAUNCH_WAIT; readJob<Job>(jobsDir(), job).pid === undefined || !handed;) {
        if (Date.now() > until) throw new Error(`no worker started in a terminal window within ${LAUNCH_WAIT / 1000} seconds: check terminalCommand; the launcher said: ${readFileSync(join(dir, 'launch.log'), 'utf8').trim().split('\n')[0] || 'nothing'}`);
        if (!handed && boxed?.credentials && readJob<Job>(jobsDir(), job).pid !== undefined) handed = handTokens(join(dir, TOKENS), credentialsInput(boxed.credentials));
        if (!handed || readJob<Job>(jobsDir(), job).pid === undefined) Atomics.wait(pause, 0, 0, 250);
      }
    } finally { if (boxed?.credentials) rmSync(join(dir, TOKENS), { force: true }); }
  }, ['terminal-command', 'plugins', 'account', 'sandbox'], (worker, values) => {
    const plugins = pluginsOf(values['plugins']);
    const name = values['sandbox'] ?? 'none';
    account = accountOf(worker, values['account'], sandbox(name).name);
    if (name === 'none') {
      dirs = worker.agent === 'claude' ? pluginDirs(plugins) : [];
      return false;
    }
    if (name !== 'srt') throw refusal(`refused start: ${name}: runs no terminal worker, which srt alone sandboxes`);
    // srt's allowPty, which an interactive worker needs on macOS, opens every terminal of the user to it.
    if (process.platform !== 'linux') throw refusal(`refused start: srt: runs a terminal worker on Linux only, as on ${process.platform} it would reach every terminal of the user: use the plain session provider for a sandboxed worker there`);
    boxed = sandboxOf(worker, name, plugins, values['repo'] as string);
    excluded.push(...(boxed.box.excluded ?? []));
    return { clone: true, provider: boxed.credentials!.provider };
  });
}

// Writes text to the FIFO at path once a reader holds it open: false while none does. One write, far below a pipe's buffer.
function handTokens(path: string, text: string): boolean {
  let fd: number;
  try { fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENXIO') return false;
    throw e;
  }
  try { writeSync(fd, text); } finally { closeSync(fd); }
  return true;
}

// The launch script's call for a sandboxed job, as the window's process the job recorded: reads the tokens from the job's FIFO, which
// start writes once and removes, hosts the job's proxy and a GitHub App token's renewal as the plain runner does, and runs the CLI through
// the sandbox's wrap in the window's terminal until it ends. A stop's signal to the group reaches the CLI; this process waits for its end.
async function boxed(folder: string) {
  if (!isAbsolute(folder)) throw new Error('usage: boxed takes the job folder');
  const job = readJob<Job>(dirname(folder), basename(folder));
  if (!job.sandbox || !job.box) throw new Error('the job runs in no sandbox');
  const { tokens, app } = tokensOf(readFileSync(join(folder, TOKENS), 'utf8'), job.box.worker);
  if (!tokens) throw new Error('no credentials reached the worker');
  const box = sandbox(job.sandbox);
  const proxy = box.proxied?.(job.box.job) ? await startProxy() : null;
  const boxJob = proxy ? { ...job.box.job, port: proxy.port } : job.box.job;
  const hidden = [tokens.agent.value, ...Object.values(tokens.providers)];
  if (app) writeAppToken(folder, tokens.providers['github'] ?? '');
  const stopRenewal = app ? renewal(app, folder, tokens, hidden) : () => {};
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, stopRenewal);
  try {
    const c = box.wrap(job.box.run, boxJob, tokens);
    const child = spawn(c.file, c.args, { cwd: job.worktree, env: c.env, stdio: 'inherit', windowsHide: true });
    const code = await new Promise<number>((done) => {
      child.on('error', () => done(1));
      child.on('exit', (status, signal) => done(status ?? (signal ? 128 : 1)));
    });
    process.exitCode = code;
  } finally {
    stopRenewal();
    if (app) removeAppToken(folder);
    proxy?.close();
  }
  return { job: job.job };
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
  const s = terminalStatus({ alive: alive(job), state: readSmall(join(stateFolder(dir, job), 'state')), result, error, writing });
  return { job: id, status: s.status, worktree: job.worktree, branch: job.branch, result: s.result, session: null, ...(s.reason === undefined ? {} : { reason: s.reason }) };
}

// Sends signal to the worker: a sandboxed job's to its group, whose leader is the runner, the CLI and srt with it. False once it is gone.
function send(job: Job, name: NodeJS.Signals) {
  if (job.sandbox) return signalGroup(job.pid as number, name);
  try { process.kill(job.pid as number, name); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false; throw e; }
}

// SIGTERM to the worker, SIGKILL after 10 seconds if the same process still runs. Processes it started may outlive it.
function end(job: Job) {
  send(job, 'SIGCONT');
  send(job, 'SIGTERM');
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && alive(job); i++) Atomics.wait(wait, 0, 0, 500);
  if (alive(job)) send(job, 'SIGKILL');
}

function pause(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!alive(job) || !send(job, 'SIGSTOP')) return { job: id, paused: false, reason: 'the worker is not running' };
  return { job: id, paused: true };
}

function resume(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!alive(job) || !send(job, 'SIGCONT')) return { job: id, resumed: false, reason: 'the worker is not running' };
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

async function main() {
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
      : command === 'boxed' ? await boxed(rest[0] ?? '')
      : (() => { throw new Error('usage: terminal.mts capabilities|start|status|stop|pause|resume|cleanup'); })();
    if (command !== 'boxed') console.log(JSON.stringify(out));
    if ('removed' in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    // Text from git or the worker could steer the terminal: control characters go.
    console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = (e as { refused?: unknown }).refused ? 3 : 2;
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain()) void main();
