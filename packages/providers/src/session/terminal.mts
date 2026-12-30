// The terminal session provider (docs/providers/session.md#the-terminal-provider): runs one interactive worker (`claude`, `codex` or `agy`) per
// job in a new window of the user's terminal app, in a detached git worktree set up as the plain provider does, so the user can watch
// and answer it. With --sandbox srt, on Linux only, a Claude Code worker runs inside srt as a plain one does, in a clone of its own: the
// start reads its credentials and probes the sandbox, and hands the tokens to the window's runner (`boxed`) through a FIFO in the job
// folder, so the launch script and the disk hold none. An OpenCode worker's launch script gets the keys of its model routes the same way.
// Usage: node terminal.mts capabilities --agent <agent> | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] [--worktree <path>] --brief-file <path> --agent <agent> --permission-mode <mode>
//   [--model <model>] [--effort <level>] [--terminal-command <JSON argv>] [--plugins <JSON list>] [--account <id> --accounts-provider <name>] [--sandbox none|srt] [--worktrees-beside-clone] [--read <folder>]... | status <job> | stop <job> | pause <job> | resume <job> | cleanup <job> [--dry-run | --salvage <folder>];
//   `record <job folder> <pid>` and `boxed <job folder>` are the launch script's own calls.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agent } from '@cedarloom/hosts/agent/contract';
import { removeJob } from './cleanup.mts';
import { credentialsInput, renewal, stageKey, tokensOf, workerModelKeys } from './credentials.mts';
import { accountOf, accountPlugins, pluginDirs, pluginFolders, pluginsOf, prepareClaude, workerPlugin } from './settings.mts';
import { boxJobOf, probe, runEnv, sandboxOf, startJob } from './start.mts';
import { telemetryArgs, telemetryLines } from './otel.mts';
import { quoted, repinEnv } from './pinned-env.mts';
import { agentCli, capabilitiesAgent, composeProject, endLeftovers, git, METER_HOOK, refusal, stateDir, workerEnv, wrapped, type WorkerAccount } from './worker.mts';
import { EXCLUDED, PROMPT, readResult, writeBrief, type Result } from './worker-files.mts';
import { groupAlive, signalGroup } from '@cedarloom/shared/process-group';
import { readJob, writeJob } from './process.mts';
import type { Command, SandboxJob } from '@cedarloom/contracts/sandbox';
import { startProxy } from '../sandbox/proxy.mts';
import { sandbox } from '../sandbox/registry.mts';
import { removeAppToken, writeAppToken } from '../sandbox/srt.mts';
import { HOSTS, type Worker } from '@cedarloom/hosts/registry';
import type { Capabilities, Status } from '@cedarloom/contracts/session';
import { cleanupMode, readSmall, type Mode } from './salvage.mts';
import { requireProgram, startTime } from '@cedarloom/shared/lock';

// pid and started: the worker's process, which the launch script records before start returns. A sandboxed job's (sandbox, box): its
// sandbox, the worker, the sandbox job and the command its runner wraps, none of it a secret; its pid is the runner's, which leads the
// window's process group with the sandboxed CLI in it.
type Boxed = { worker: Worker; job: SandboxJob; run: Command };
// given: the worktree is its caller's (start --worktree), which cleanup keeps: when the job took it (ISO).
type Job = { job: string; repo: string; worktree: string; gitDir: string; branch: string; given?: string; pid?: number; started?: string; sandbox?: string; box?: Boxed; account?: true };

const SELF = fileURLToPath(import.meta.url);
// The time a window gets to record its worker before start fails.
const LAUNCH_WAIT = 30_000;
const jobsDir = () => stateDir('session/terminal');
// The FIFO in a job's folder that start writes a sandboxed worker's tokens, or an OpenCode worker's model keys, to once its reader opens it.
const TOKENS = 'tokens';
// The watcher kills a start at 120 s (packages/watcher/src/common.mts exec): a sandboxed start's wait ends 95 s after this process began, if not
// sooner, so ending its runner (10 s at most) and its rollback run first. Its runner waits as long for its tokens, then ends.
const START_LIMIT = 95_000;
const BEGAN = Date.now() - process.uptime() * 1000;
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
export function terminalStatus({ alive, state, result, error, writing }: { alive: boolean; state: string | null; result: Result | null; error: string | null; writing: boolean }): { status: Status['status']; result: Result | null; reason?: string } {
  if (result) return { status: result.reason === null ? 'done' : 'failed', result };
  // A worker that still runs may be writing the file: it counts once it parses.
  if (error && !(alive && writing)) return { status: 'failed', result: null, reason: error };
  // A fixed reason: the watcher posts it, and the notification's text is the worker's.
  if (alive) return state === 'needs-you' ? { status: 'needs-you', result: null, reason: 'the worker waits for a person in its terminal window' } : { status: 'running', result: null };
  return { status: 'stopped', result: null };
}

const alive = (job: Job) => job.pid !== undefined && startTime(job.pid, { excludeExited: true }) === job.started;
// Whether a sandboxed job's runner exited, reaped or not, and no other process has its pid.
const runnerGone = (job: Job) => job.sandbox !== undefined && startTime(job.pid as number, { excludeExited: true }) === null;

function start(argv: string[]) {
  let dirs: string[] = [];
  let account: WorkerAccount | undefined;
  let boxed: ReturnType<typeof sandboxOf> | undefined;
  let models: Record<string, string> = {};
  const excluded = [...EXCLUDED];
  return startJob(argv, jobsDir(), excluded, ({ job, dir, worktree, gitDir, repo, branch, worker, brief, values, given, reads }) => {
    const launch = prefix(values['terminal-command']);
    const [first = '', ...rest] = launch;
    const launcher = isAbsolute(first) ? first : requireProgram(first);
    const cli = agentCli(worker.agent);
    const { stateFolder: hostFolder, stateVar, workerSettings } = HOSTS[worker.agent];
    writeBrief(worktree, brief);
    const record: Job = { job, repo, worktree, gitDir, branch, ...(given ? { given } : {}), ...(boxed ? { sandbox: boxed.box.name } : {}), ...(account ? { account: true as const } : {}) };
    const states = stateFolder(dir, record);
    mkdirSync(join(dir, 'tmp'), { mode: 0o700 });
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
        PostToolUse: [{ matcher: '*', ...working }, METER_HOOK],
      },
    };
    // shortcut: Codex, Antigravity and OpenCode sessions get no such hooks, so they read as running until they end; add their hooks once a
    // worker on them waits unseen.
    // With the deny rules and plugin allowlist of a plain worker; extension agent plugins (and CedarLoom on an --account)
    // load via --plugin-dir after --settings, and under srt its wrap passes them.
    const folders = !workerSettings ? [] : boxed ? pluginFolders(boxed.plugin, boxed.dirs, account, true) : pluginFolders(account ? workerPlugin(worker.agent) : '', dirs, account, false);
    const note = workerSettings ? prepareClaude(worktree, join(dir, 'settings.json'), folders, account, boxed ? { name: boxed.box.name, tokens: boxed.credentials!.tokens } : undefined, reads, settings) : null;
    const extra = workerSettings ? ['--settings', join(dir, 'settings.json'), ...(boxed ? [] : folders.flatMap((d) => ['--plugin-dir', d]))] : [];
    const cliArgs = [...(boxed ? [] : telemetryArgs(worker.agent)), ...agent(worker.agent).args(worker, 'session', PROMPT, extra)];
    const execArgv = account ? (() => { const w = wrapped(account, cliArgs); return [w.file, ...w.args]; })() : [cli, ...cliArgs];
    // From the probe on, a failed start ends a runner that took no tokens, and what srt made for the job goes with the rollback.
    let runner: Job | undefined;
    const keys = Object.entries(models);
    // One line per key, in the order the launch script reads them.
    const secrets = boxed?.credentials ? credentialsInput(boxed.credentials) : keys.map(([, value]) => `${value}\n`).join('');
    let handed = !secrets;
    try {
      if (boxed?.credentials) {
        // The sandbox job and the variables its runner wraps the CLI with, as the plain provider's launch has them; the probe refuses a
        // sandbox that does not start for this job before any window opens.
        stageKey(dir, boxed.credentials.key);
        const boxJob = boxJobOf(dir, worktree, repo, boxed, reads);
        const env = { ...workerEnv(), COMPOSE_PROJECT_NAME: composeProject(repo, job), TMPDIR: states };
        const run = { file: cli, args: cliArgs, env: Object.fromEntries(Object.entries(env).filter(([k]) => runEnv(k))) };
        probe(boxed.box, boxJob, cli, boxed.credentials.tokens, run.env);
        record.box = { worker, job: boxJob, run };
      }
      if (secrets) execFileSync('mkfifo', ['-m', '600', join(dir, TOKENS)], { stdio: 'ignore' });
      const script = join(dir, 'run.sh');
      writeFileSync(script, [
        '#!/bin/sh',
        `# CedarLoom worker ${job}: records its process, then becomes ${boxed ? 'the runner of ' : ''}${agent(worker.agent).program}${boxed ? ` in ${boxed.box.name}` : ''} in the worktree.`,
        'unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE GIT_PREFIX',
        // In the script, since the window's environment is the terminal app's, not this call's.
        `export COMPOSE_PROJECT_NAME=${quoted(composeProject(repo, job))}`,
        // The mark by which the processes the worker leaves are found (endLeftovers). A sandboxed one's runner sets its CLI's.
        ...(boxed ? [] : [`export TMPDIR=${quoted(join(dir, 'tmp'))}`]),
        // Claude Code's config and plugin folders as the plugin listing of workerSettings read them, which the window's own may differ from.
        // With an --account, unset CLAUDE_CONFIG_DIR so the accounts provider's wrap sets the account profile's own without warning.
        ...CLAUDE_VARS.map((k) => { const v = account && k === 'CLAUDE_CONFIG_DIR' ? undefined : process.env[k]; return v === undefined ? `unset ${k}` : `export ${k}=${quoted(v)}`; }),
        // Only a worker on an account is named its plugin's folder: the window's own may be another worker's.
        'unset CEDARLOOM_PLUGIN_DIR',
        ...(agent(worker.agent).unset ?? []).map((name) => `unset ${name}`),
        ...Object.entries(account ? accountPlugins(workerPlugin(worker.agent)) : {}).map(([k, v]) => `export ${k}=${quoted(v)}`),
        // The state folder whose CedarLoom hooks or plugins the start checked (refuseHooksOff), which the window's own may differ from.
        ...(stateVar !== null && !CLAUDE_VARS.includes(stateVar) ? [`export ${stateVar}=${quoted(hostFolder(process.env))}`] : []),
        `cd ${quoted(worktree)} || exit 1`,
        // A sandboxed job's runner holds its tokens in memory, so no Node.js option of the window's environment loads code into it.
        ...(boxed ? ['unset NODE_OPTIONS'] : telemetryLines(worker.agent)),
        // The job folder, not the job id: the window's environment may set another XDG_STATE_HOME than this call's.
        `${quoted(process.execPath)} ${quoted(SELF)} record ${quoted(dir)} "$$" || exit 1`,
        ...(keys.length ? [`{ ${keys.map(([name]) => `IFS= read -r ${name}`).join(' && ')}; } < ${quoted(join(dir, TOKENS))} || exit 1`, `export ${keys.map(([name]) => name).join(' ')}`] : []),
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
      // Returns once the window recorded its worker, and it took its tokens or keys where it gets any, so a terminal that opens nothing fails
      // the start and costs no follow-up.
      const pause = new Int32Array(new SharedArrayBuffer(4));
      // The launcher's first output line, or the window's or a sandboxed runner's refusal, which is added last.
      const said = (line: 'first' | 'last') => readFileSync(join(dir, 'launch.log'), 'utf8').trim().split('\n').at(line === 'first' ? 0 : -1) || 'nothing';
      const until = Math.min(Date.now() + LAUNCH_WAIT, boxed ? BEGAN + START_LIMIT : Infinity);
      for (runner = readJob<Job>(jobsDir(), job); runner.pid === undefined || !handed; runner = readJob<Job>(jobsDir(), job)) {
        if (runner.pid === undefined) {
          const last = said('last');
          if (last.startsWith('refused start: ')) throw refusal(last);
          if (Date.now() > until) throw new Error(`no worker started in a terminal window in time: check terminalCommand; the launcher said: ${said('first')}`);
        } else {
          if (!alive(runner)) throw new Error(`the terminal window's worker ended before it took its credentials: ${said('last')}`);
          if (Date.now() > until) throw new Error(`the terminal window's worker took no credentials in time, so it was ended: ${said('last')}`);
          handed = handTokens(join(dir, TOKENS), secrets);
        }
        if (runner.pid === undefined || !handed) Atomics.wait(pause, 0, 0, 250);
      }
      // After the launcher's lines, which the refusals above quote. The worker runs by now: a log that cannot be written is no failed start.
      try { if (note) appendFileSync(join(dir, 'launch.log'), `${note}\n`); } catch (e) { console.error(`${note} (launch.log: ${(e as Error).message})`); }
    } catch (e) {
      try { if (!handed && runner?.pid !== undefined && alive(runner)) end(runner); } catch { /* the start's error says more */ }
      try { boxed?.box.remove?.(dir); } catch { /* the start's error says more */ }
      throw e;
    } finally { if (secrets) rmSync(join(dir, TOKENS), { force: true }); }
  }, ['terminal-command', 'plugins', 'account', 'accounts-provider', 'sandbox'], (worker, values) => {
    const plugins = pluginsOf(values['plugins']);
    const name = values['sandbox'] ?? 'none';
    account = accountOf(worker, values['account'], values['accounts-provider'], sandbox(name).name);
    if (name === 'none') {
      dirs = HOSTS[worker.agent].workerSettings ? pluginDirs(plugins) : [];
      models = workerModelKeys(worker);
      return false;
    }
    if (name !== 'srt') throw refusal(`refused start: ${name}: runs no terminal worker, which srt alone sandboxes`);
    // srt's allowPty, which an interactive worker needs on macOS, opens every terminal of the user to it.
    if (process.platform !== 'linux') throw refusal(`refused start: srt: runs a terminal worker on Linux only, as on ${process.platform} it would reach every terminal of the user: use the plain session provider for a sandboxed worker there`);
    boxed = sandboxOf(worker, name, plugins, values['repo'] as string);
    excluded.push(...(boxed.box.excluded ?? []));
    return { clone: true, provider: boxed.credentials!.git.provider };
  });
}

// Writes text to the FIFO at path once a reader holds it open: false while none does. Only to a FIFO, every byte, or it throws.
function handTokens(path: string, text: string): boolean {
  let fd: number;
  try { fd = openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENXIO') return false;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFIFO()) throw new Error(`${path} is no FIFO`);
    const bytes = Buffer.from(text);
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let at = 0, tries = 0; at < bytes.length;) {
      try { at += writeSync(fd, bytes, at); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EAGAIN' || ++tries > 100) throw e;
        Atomics.wait(pause, 0, 0, 20);
      }
    }
  } finally { closeSync(fd); }
  return true;
}

// The process groups of the processes under pid, by /proc (Linux, where alone a terminal worker runs sandboxed), pid's own left out:
// bubblewrap starts the sandboxed CLI in a session of its own (srt's --new-session), which a signal to the runner's group misses.
function groupsUnder(pid: number): number[] {
  const stats = readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      // The fields after the command's closing parenthesis: state, parent, group.
      const [, parent, group] = readFileSync(`/proc/${name}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ');
      return [{ pid: Number(name), parent: Number(parent), group: Number(group) }];
    } catch { return []; }
  });
  // Only the groups under a runner that leads its own: one in another process's group would name that group, as a child inherits it.
  if (stats.find((p) => p.pid === pid)?.group !== pid) return [];
  const under = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const p of stats) if (!under.has(p.pid) && under.has(p.parent)) { under.add(p.pid); grew = true; }
  }
  return [...new Set(stats.filter((p) => under.has(p.pid) && p.group !== pid && p.group > 1).map((p) => p.group))];
}
const signalGroups = (groups: number[], name: NodeJS.Signals) => { for (const g of groups) signalGroup(g, name); };


// The launch script's call for a sandboxed job, as the window's process the job recorded: reads the tokens from the job's FIFO, which
// start writes once and removes, hosts the job's proxy and a GitHub App token's renewal as the plain runner does, and runs the CLI through
// the sandbox's wrap in the window's terminal until it ends. A stop's signal to the group reaches the CLI; this process waits for its end.
async function boxed(folder: string) {
  if (!isAbsolute(folder)) throw new Error('usage: boxed takes the job folder');
  const job = readJob<Job>(dirname(folder), basename(folder));
  if (!job.sandbox || !job.box) throw new Error('the job runs in no sandbox');
  // A refusal goes to the window and to launch.log, which the start quotes, as a window may close at once.
  const refuse = (reason: string): never => {
    process.stderr.write(`${reason}\n`);
    try { appendFileSync(join(folder, 'launch.log'), `${reason}\n`); } catch { /* the window shows it */ }
    // Not process.exit, which waits for a pending FIFO open's thread; SIGTERM's default action, as no handler is set yet.
    process.kill(process.pid, 'SIGTERM');
    throw new Error(reason);
  };
  // A group whose id is this process's pid is this process's own: a stop, pause or resume of the job signals it.
  if (!groupAlive(process.pid)) refuse('the terminal command runs the launch script in a process group of another process, so stop and pause could not reach the worker: use one that gives the script a group of its own, as a new window does');
  // The open waits for start's write, which a start that gave up never makes: a pending open keeps the process, so the deadline exits.
  const deadline = setTimeout(() => refuse('no credentials came from the start in time'), START_LIMIT);
  let text: string;
  try {
    const handle = await open(join(folder, TOKENS), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!(await handle.stat()).isFIFO()) refuse(`${join(folder, TOKENS)} is no FIFO`);
      text = await handle.readFile('utf8');
    } finally { await handle.close(); }
  } finally { clearTimeout(deadline); }
  const { tokens, app } = tokensOf(text, job.box.worker);
  if (!tokens) throw new Error('no credentials reached the worker');
  const box = sandbox(job.sandbox);
  const proxy = box.proxied?.(job.box.job) ? await startProxy() : null;
  const boxJob = proxy ? { ...job.box.job, port: proxy.port } : job.box.job;
  const hidden = [tokens.agent.value, ...Object.values(tokens.providers)];
  if (app) writeAppToken(folder, tokens.providers['github'] ?? '');
  const stopRenewal = app ? renewal(app, folder, tokens, hidden) : () => {};
  // A signal to the runner reaches the CLI's own group too (groupsUnder), as does the window's resize.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { stopRenewal(); signalGroups(groupsUnder(process.pid), signal); });
  process.on('SIGWINCH', () => signalGroups(groupsUnder(process.pid), 'SIGWINCH'));
  try {
    // The window's terminal type and locale, which the watcher's own environment may lack.
    const shown = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(TERM|LANG|LC_[A-Z_]+)$/.test(k)));
    const c = box.wrap({ ...job.box.run, env: { ...job.box.run.env, ...shown } }, boxJob, tokens);
    const settings = join(folder, 'settings.json');
    if (existsSync(settings)) repinEnv(settings, job.worktree, c.env, { user: false, elsewhere: job.account === true, srt: true });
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
  // The window's environment, not the start's, is the worker's: its settings are pinned to it. A sandbox's runner pins its own.
  const settings = join(folder, 'settings.json');
  if (!job.sandbox && existsSync(settings)) {
    try {
      repinEnv(settings, job.worktree, process.env, { user: !job.account, elsewhere: job.account === true });
    } catch (e) {
      // For the waiting start: a terminal app's window keeps its own output.
      appendFileSync(join(folder, 'launch.log'), `${(e as Error).message}\n`);
      throw e;
    }
  }
  writeJob(dirname(folder), { ...job, pid, started: startTime(pid) ?? '' });
  return { job: job.job, pid };
}

// A dry run ends nothing the worker left.
function status(id: string, dryRun = false): Status {
  const job = readJob<Job>(jobsDir(), id);
  const dir = join(jobsDir(), id);
  const runs = alive(job);
  if (!dryRun && !runs && job.pid !== undefined) endLeftovers(dir, 'launch.log');
  let result: Result | null = null;
  let error: string | null = null;
  let writing = false;
  try { result = readResult(job.worktree, () => git(job.repo, 'remote', 'get-url', 'origin')); } catch (e) { error = (e as Error).message; writing = e instanceof SyntaxError; }
  const s = terminalStatus({ alive: runs, state: readSmall(join(stateFolder(dir, job), 'state')), result, error, writing });
  // A sandboxed job's worktree is a clone of its own, which the watcher's cleanup knows by these two.
  return { job: id, status: s.status, worktree: job.worktree, branch: job.branch, result: s.result, session: null, ...(job.sandbox ? { sandbox: job.sandbox, repo: job.repo } : {}), ...(s.reason === undefined ? {} : { reason: s.reason }) };
}

// Sends signal to the worker: a sandboxed job's to its group, whose leader is the runner, and to the groups under it, the CLI's in its
// own session among them (groupsUnder). False once the worker is gone. One SIGSTOP is enough: only macOS lets a process that is just
// starting miss a signal to its group (stopGroup), where the one recorded process gets it by its pid.
function send(job: Job, name: NodeJS.Signals, under = job.sandbox ? groupsUnder(job.pid as number) : []) {
  if (job.sandbox) {
    const sent = signalGroup(job.pid as number, name);
    signalGroups(under, name);
    return sent;
  }
  try { process.kill(job.pid as number, name); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false; throw e; }
}

// SIGTERM to the worker, SIGKILL after 10 seconds if it still runs, then the end of the processes it left (endLeftovers). A sandboxed job's groups are
// read once, so those under a runner that ended first still count; its App token goes with it, which a killed runner leaves.
function end(job: Job) {
  const under = job.sandbox ? groupsUnder(job.pid as number) : [];
  // The runner's group outlives a runner whose pid no process has taken since: Linux reuses no pid a group still holds.
  const left = () => alive(job) || (runnerGone(job) && groupAlive(job.pid as number)) || under.some(groupAlive);
  send(job, 'SIGCONT', under);
  send(job, 'SIGTERM', under);
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 20 && left(); i++) Atomics.wait(wait, 0, 0, 500);
  // The runner's group by its pid only while that pid is still the runner's, or no process's.
  if (left()) {
    if (alive(job) || runnerGone(job)) send(job, 'SIGKILL', under);
    else signalGroups(under, 'SIGKILL');
  }
  if (job.sandbox) removeAppToken(join(jobsDir(), job.job));
  endLeftovers(join(jobsDir(), job.job), 'launch.log');
}

function pause(id: string) {
  const job = readJob<Job>(jobsDir(), id);
  if (!alive(job) || !send(job, 'SIGSTOP')) return { job: id, paused: false, reason: 'the worker is not running' };
  // The runner of a job with a GitHub App token goes on alone, as the plain provider's does: it only waits and renews the token.
  if (job.sandbox && existsSync(join(jobsDir(), id, 'app'))) try { process.kill(job.pid as number, 'SIGCONT'); } catch { /* ended */ }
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
  if (!alive(job)) {
    if (job.sandbox) removeAppToken(join(jobsDir(), id));
    if (job.pid !== undefined) endLeftovers(join(jobsDir(), id), 'launch.log');
    return { job: id, stopped: false, reason: 'the worker is not running' };
  }
  const ended = ['done', 'failed'].includes(status(id).status);
  end(job);
  return ended ? { job: id, stopped: false, reason: 'the worker had ended; its session is closed' } : { job: id, stopped: true };
}

// A done or failed worker's session stays open until cleanup ends it, a dry run's too; a running or waiting one is refused.
function cleanup(id: string, mode: Mode) {
  const job = readJob<Job>(jobsDir(), id);
  const { status: now } = status(id, mode.dryRun);
  if (now === 'running' || now === 'needs-you') return { job: id, removed: false, reason: 'the worker is running; stop it first' };
  if (alive(job) && !mode.dryRun) end(job);
  return removeJob(jobsDir(), id, job, mode);
}

function capabilities(argv: string[]): Capabilities {
  const { workerSettings } = HOSTS[capabilitiesAgent(argv)];
  return { permissionMode: true, plugins: workerSettings, worktreesBesideClone: true, terminalCommand: true, needsYou: workerSettings, limit: false, link: false, account: workerSettings, worktree: true, read: true };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    const out = command === 'capabilities' ? capabilities(rest)
      : command === 'start' ? start(rest)
      : command === 'status' ? status(rest[0] ?? '', rest[1] === '--dry-run')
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
    const { refused, mayRun } = e as { refused?: unknown; mayRun?: unknown };
    process.exitCode = refused ? 3 : mayRun ? 4 : 2;
  }
}

if (import.meta.main) void main();
