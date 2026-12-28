// The Orca session provider for CedarLoom (docs/providers/orca.md): runs one Claude Code, Codex or Antigravity worker per job in a worktree that Orca creates, as a terminal agent.
// Usage: node orca.mts capabilities --agent <agent> | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] [--worktree <path>] --brief-file <path> --agent <agent> [--permission-mode <mode>] [--model <model>] [--effort <level>] [--read <folder>]... | status <job> | nudge <job> | stop <job> | cleanup <job> [--dry-run | --salvage <folder>]
// | continue <job> --agent <agent> [--permission-mode <mode>] [--model <model>] [--effort <level>] [--brief-file <path>] [--note-file <path>]
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { agent } from '@cedarloom/hosts/agent/contract';
import { HOSTS, workerOf, type Agent, type Worker } from '@cedarloom/hosts/registry';
import { MAX_RESET_MS } from '@cedarloom/hosts/agent/usage';
import { ENV_FILE, envOf, pinEnv, quoted, settingsOf } from '@cedarloom/providers/session/pinned-env';
import { capabilitiesAgent, checkReads, continuedBrief, forgetWorktree, git, inside, mergeArg, mergeInto, NUDGE, otherHolder, realOr, refuseUnloaded, stateDir, transcriptTime, workerEnv, workerSettings, workerStyle } from '@cedarloom/providers/session/worker';
import { BRIEF, clearRun, FLOW_DRAFT, PR_FIELDS, readBrief, readResult, RESULT, SCREENSHOTS, setAside, writeBrief, type Result } from '@cedarloom/providers/session/worker-files';
import { createdSince, jobContainers, removeContainers } from '@cedarloom/providers/session/containers';
import { JOB_ID } from '@cedarloom/providers/session/process';
import { requireProgram } from '@cedarloom/shared/lock';
import type { Capabilities, Limit, SessionLink, Status } from '@cedarloom/contracts/session';
import { cleanupMode, decide, type Mode } from '@cedarloom/providers/session/salvage';
import { REVIEW_ANSWER, VERDICTS } from '@cedarloom/config/verdict';
import { GATE_LOG, GATE_RUN, POINT_FILES } from '@cedarloom/shared/run-files';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

// nudged: nudge sent the worker its one nudge. launched: right before Orca launched its agent (ms).
// given: the worktree is its caller's (start --worktree), when the job took it (ISO): cleanup closes the worker's terminal, removes the
// containers created since and keeps the worktree. settings: the job wrote the worker settings there, which cleanup removes. reads: the
// folders of earlier flow steps' outputs (start --read), which the worker settings open to Claude Code and continue opens again.
type Job = { job: string; repo: string; worktreeId: string; worktree: string; gitDir: string; paneKey: string; branch: string; agent?: Agent; stopped: boolean; launched?: number; nudged?: boolean; given?: string; settings?: true; reads?: string[] };
type Launch = { outcome?: { kind?: string; paneKey?: string }; receipt?: { detail?: string }; prompt?: { outcome?: string } };
type Terminal = { handle: string; tabId: string; leafId: string; agentIdentity?: string; lastOutputAt?: number };

const jobsDir = () => stateDir('session/orca');
// A Claude Code worker's settings (workerSettings), in the worktree: Orca's agent launch takes no --settings, and Claude Code ranks
// local settings above the user's and the project's.
const SETTINGS = '.claude/settings.local.json';
// Orca's own lookup: the CLI an Orca session names, else orca-ide on Linux, where a bare orca is often the GNOME screen reader.
const orcaProgram = () => {
  const named = process.env['ORCA_CLI_COMMAND'];
  return named && isAbsolute(named) ? named : requireProgram(process.platform === 'linux' ? 'orca-ide' : 'orca');
};

const run = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { env: workerEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });

// An origin URL of the form <transport>::<address>, or with a scheme git has no transport of its own for, makes fetch run git-remote-<transport> (transport_get in git's transport.c), which no setting of git (the shared git of plain.mts) refuses.
const HELPER = /^(?:[a-z][a-z0-9+.-]*::|(?!(?:https?|ftps?|ssh|git|file|git\+ssh|ssh\+git):\/\/)[a-z][a-z0-9+.-]*:\/\/)/i;

// One Orca command on this machine's Orca (an ORCA_ENVIRONMENT the caller set would reach a paired server, whose paths git cannot check here). Orca prints its JSON reply also when it exits non-zero.
function orca<T>(...args: string[]): T {
  let out: string;
  try {
    out = run(orcaProgram(), [...args, '--environment=local', '--json']);
  } catch (e) {
    out = String((e as { stdout?: unknown }).stdout ?? '');
    // Not the error's own message: it repeats the command line, the brief included.
    if (!out.trim()) throw new Error(`orca ${args[0]} ${args[1]} failed: ${String((e as { stderr?: unknown }).stderr ?? '').trim() || ((e as { status?: number }).status ?? (e as NodeJS.ErrnoException).code)}`);
  }
  let reply: { ok?: boolean; result?: T; error?: { code?: string; message?: string } };
  try {
    reply = JSON.parse(out);
  } catch {
    throw new Error(`orca ${args[0]} ${args[1]} printed no JSON`);
  }
  if (reply.ok !== true || reply.result === undefined) {
    const { code = 'error', message = '' } = reply.error ?? {};
    throw Object.assign(new Error(`orca ${args[0]} ${args[1]}: ${message === code ? code : `${code}: ${message}`}`), { code });
  }
  return reply.result;
}
const gone = (e: unknown) => (e as { code?: string }).code === 'selector_not_found';
const terminalGone = (e: unknown) => gone(e) || (e as { code?: string }).code === 'terminal_handle_stale';

const readJob = (id: string): Job => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(jobsDir(), id, 'job.json'), 'utf8')) as Job;
};
const writeJob = (job: Job) => {
  const dir = join(jobsDir(), job.job);
  writeFileAtomic(join(dir, 'job.json'), `${JSON.stringify(job, null, 2)}\n`);
};

// The worker's terminal: Orca keeps its pane key (<tab>:<leaf>) while the handle changes with each Orca start.
const paneOf = (t: Terminal) => `${t.tabId}:${t.leafId}`;
const terminalsOf = (job: Job) => {
  const { terminals, truncated } = orca<{ terminals: Terminal[]; truncated: boolean }>('terminal', 'list', `--worktree=id:${job.worktreeId}`, '--limit=1000');
  if (truncated) throw new Error('orca terminal list cut its list short');
  return terminals;
};
const workerTerminal = (job: Job) => terminalsOf(job).find((t) => paneOf(t) === job.paneKey);

// A safe unquoted shell argument (Orca terminal handles, e.g. term_abc123).
const SAFE_ARG = /^[A-Za-z0-9._:-]+$/;

// Reads the bottom non-empty lines of the worker's rendered terminal screen through Orca and matches the agent provider's shared
// usage-limit patterns. Uses the terminal's last output timestamp when valid so relative waits and clock times do not drift on later polls.
const MAX_EPOCH = 8.64e15 - MAX_RESET_MS;
const outputAt = ({ lastOutputAt: at }: Terminal): number | null => (typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= MAX_EPOCH ? at : null);
const TERMINAL_TAIL_LINES = 20;
function terminalLimit(job: Job, terminal: Terminal): Limit | null {
  if (!job.agent) return null;
  const reader = agent(job.agent)?.limitInText;
  if (!reader) return null;
  let tail: unknown;
  try {
    tail = orca<{ terminal?: { tail?: unknown } }>('terminal', 'read', `--terminal=${terminal.handle}`, '--screen').terminal?.tail;
  } catch (e) {
    if (terminalGone(e)) return null;
    throw e;
  }
  if (!Array.isArray(tail)) return null;
  const strings = tail.filter((line): line is string => typeof line === 'string');
  // Keep the window spanning the last TERMINAL_TAIL_LINES non-empty lines while preserving blank lines as paragraph boundaries.
  const nonEmpty = strings.flatMap((line, i) => (line.trim().length > 0 ? [i] : []));
  const start = nonEmpty[Math.max(0, nonEmpty.length - TERMINAL_TAIL_LINES)];
  const end = nonEmpty.at(-1);
  const output = start === undefined || end === undefined ? '' : strings.slice(start, end + 1).join('\n');
  const at = outputAt(terminal) ?? Date.now();
  const limit = reader(output, at);
  return limit ? { agent: job.agent, resetsAt: limit.resetsAt === null ? null : new Date(limit.resetsAt).toISOString() } : null;
}

// The worker's status from Orca's agent state: working, blocked or waiting (both mean it needs a person) and done (its turn ended).
// The agent runs while the worker's terminal names one: a terminal whose agent exited stays open at a shell, and an agent has no row until it first reports to Orca.
// It only reads: a worker waiting at its prompt without a result file that had no nudge yet gets nudge: true, and nudge sends it.
function jobStatus(job: Job): Status {
  let matching: { state: string; paneKey: string; orcaSessionId?: string }[] = [];
  try {
    matching = orca<{ agents: { state: string; paneKey: string; orcaSessionId?: string }[] }>('agent', 'list', `--worktree=id:${job.worktreeId}`).agents
      .filter((a) => a.paneKey === job.paneKey);
  } catch (e) {
    // Orca no longer knows the worktree: nothing runs there.
    if (!gone(e)) throw e;
  }
  const states = matching.map((a) => a.state);
  let terminal: Terminal | undefined;
  try {
    terminal = workerTerminal(job);
  } catch (e) {
    if (!gone(e)) throw e;
  }
  const sid = matching.findLast((a) => typeof a.orcaSessionId === 'string' && a.orcaSessionId)?.orcaSessionId;
  const session: SessionLink | null = sid && terminal?.handle ? { id: sid, open: `orca terminal switch --terminal ${SAFE_ARG.test(terminal.handle) ? terminal.handle : quoted(terminal.handle)}` } : null;
  const out = (status: Status['status'], result: Result | null, reason?: string) => ({ job: job.job, status, worktree: job.worktree, branch: job.branch, result, session, ...(reason === undefined ? {} : { reason }) });
  // The transcripts first: a terminal also counts what a waiting agent repaints, such as its spinner, as output. One
  // from before the launch is an earlier run's in the same worktree.
  const running = (): Status => {
    const written = job.agent ? transcriptTime(job.agent, job.worktree) : null, at = terminal ? outputAt(terminal) : null;
    return { ...out('running', null), lastOutput: written !== null && Date.parse(written) >= (job.launched ?? 0) ? written : at === null ? null : new Date(at).toISOString() };
  };
  if (states.some((s) => s === 'blocked' || s === 'waiting')) return out('needs-you', null, 'Orca shows an approval or a question in the worker');
  // A state Orca adds later counts as running, so cleanup never removes a worker it cannot read.
  if (states.some((s) => s !== 'done')) return running();
  const alive = Boolean(terminal?.agentIdentity);
  if (!states.length && alive) return running();
  let result: Result | null;
  try {
    result = readResult(job.worktree, () => git(job.repo, 'remote', 'get-url', 'origin'));
  } catch (e) {
    return out('failed', null, (e as Error).message);
  }
  if (result) return out(result.reason === null ? 'done' : 'failed', result);
  if (!job.stopped && terminal) {
    const limit = terminalLimit(job, terminal);
    if (limit) return { ...out('failed', null, `the worker stopped at the ${limit.agent} usage limit`), limit };
  }
  // The agent does not end after its turn: one waiting at its prompt without a result stopped early or asked something.
  if (alive) return { ...out('needs-you', null, `the worker waits at its prompt without ${RESULT}`), ...(job.nudged ? {} : { nudge: true }) };
  return job.stopped ? out('stopped', null, `the worker was stopped without ${RESULT}`) : out('failed', null, `the worker ended without ${RESULT}`);
}

// Keeps the brief, the result file and the worker settings out of the worker's commits and out of cleanup's count; info/exclude is shared by every worktree of the repository, so it is written before Orca starts the worker.
function excludeFiles(repo: string) {
  const exclude = resolve(repo, git(repo, 'rev-parse', '--git-path', 'info/exclude'));
  let excluded = '';
  // The workers share this git directory: a FIFO in its place must not make the read wait, nor a link make the append follow it.
  let read: number | undefined;
  try {
    read = openSync(exclude, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (read !== undefined) {
    try {
      if (!fstatSync(read).isFile()) throw new Error(`${exclude} is no regular file`);
      excluded = readFileSync(read, 'utf8');
    } finally {
      closeSync(read);
    }
  }
  const lines = excluded.split(/\r?\n/);
  const missing = [RESULT, BRIEF, SETTINGS, VERDICTS, REVIEW_ANSWER, POINT_FILES, GATE_LOG, GATE_RUN, PR_FIELDS, SCREENSHOTS, FLOW_DRAFT].map((path) => `/${path}`).filter((line) => !lines.includes(line));
  if (!missing.length) return;
  mkdirSync(dirname(exclude), { recursive: true });
  const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    appendFileSync(fd, `${excluded && !excluded.endsWith('\n') ? '\n' : ''}${missing.map((line) => `${line}\n`).join('')}`);
  } finally {
    closeSync(fd);
  }
}

// The Orca worktree's name, <repo>-<issue>-<first 8 characters of the job id>, the issue being the number a segment of the branch starts with (feat/12-x), else <repo>-<short>. Orca names the worktree's folder and local branch from it. [a-z0-9_-] only.
const worktreeName = (repo: string, branch: string, job: string) =>
  [basename(repo).toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[-_]+/, ''), /(?:^|\/)(\d+)(?=-|\/|$)/.exec(branch)?.[1], job.slice(0, 8)].filter(Boolean).join('-');

// Refuses a start whose worker would get its hooks switched off or its pinned environment overridden: in a linked worktree Claude Code also reads the main checkout's local settings, which outrank the worktree's, where the worker settings go. Only a boolean true switches the hooks off, in a file as Claude Code reads it (settingsOf).
function refuseMainSettings(worktree: string) {
  const file = join(dirname(git(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir')), SETTINGS);
  if (settingsOf(file)['disableAllHooks'] === true) throw new Error(`refused start: Claude Code would run the worker without its hooks: ${file} sets disableAllHooks, which outranks the worker settings`);
  const names = Object.keys(envOf(file));
  if (names.length) throw new Error(`refused start: ${file} sets env ${names.join(', ')}, which outranks the worker settings: move it to your user settings`);
}

// Writes a Claude Code worker's settings to SETTINGS in the worktree, replacing the job's earlier copy, and refuses a start that would not load CedarLoom or run its hooks with them. The worktree is the branch's: a tracked file there, or a link at .claude, is refused. claim runs once no refusal is left before the write.
function writeSettings(worktree: string, dir: string, reads: string[] = [], claim: () => void = () => {}) {
  if (git(worktree, 'ls-files', '--', SETTINGS)) throw new Error(`the branch tracks ${SETTINGS}, where the worker settings go`);
  refuseMainSettings(worktree);
  // Orca's agent starts in an environment of its own, which no settings can name: the pins are the caller's, whose git, gh and node run CedarLoom.
  const pinned = pinEnv(worktree, workerEnv(), { envFile: join(dir, ENV_FILE), local: false, elsewhere: true });
  // On a continue the worktree still holds the job's earlier copy, whose style is no choice of the user's.
  const settings = `${JSON.stringify({ ...workerSettings(worktree, [], undefined, undefined, reads), ...workerStyle(worktree, false), env: pinned.env }, null, 2)}\n`;
  const folder = join(worktree, '.claude');
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error('.claude in the worktree is no folder');
  claim();
  rmSync(join(worktree, SETTINGS), { force: true });
  writeFileSync(join(worktree, SETTINGS), settings, { flag: 'wx' });
  refuseUnloaded(worktree, null, []);
  if (pinned.note) console.error(pinned.note);
}

// Removes the worker settings from a worktree its caller keeps: only a file in a real .claude folder, so a link there sends no removal
// elsewhere.
function dropSettings(worktree: string) {
  let folder = false;
  try { folder = lstatSync(join(worktree, '.claude')).isDirectory(); } catch { /* none */ }
  if (folder) rmSync(join(worktree, SETTINGS), { force: true });
}

// The most bytes of one argument of a program: Linux takes 128 KiB with its closing zero byte, macOS more.
const MAX_ARGUMENT = (128 << 10) - 1;
// Starts the worker's agent in the job's worktree as an Orca terminal agent with the brief as its first prompt, and records its pane key in job.json before the prompt check, so stop reaches its terminal.
// Every value goes in the --flag=value form, so a brief that starts with "-" is no option.
function launch(job: Job, worker: Worker, brief: string) {
  const { agent: name, model, effort } = worker;
  const flag = `--prompt=${agent(name).prompt(brief)}`, size = Buffer.byteLength(flag);
  if (size > MAX_ARGUMENT) throw new Error(`brief-too-long: Orca takes a brief as one argument of at most ${MAX_ARGUMENT} bytes, and this one has ${size}`);
  const launched = Date.now();
  const { outcome, receipt, prompt } = orca<Launch>('agent', 'launch', `--worktree=id:${job.worktreeId}`, `--agent=${name}`,
    ...(model === undefined ? [] : [`--model=${model}`]), ...(effort === undefined ? [] : [`--effort=${effort}`]), '--surface=terminal', flag);
  // A terminal, so that stop can close it; Orca may fall back from a chat, never to one.
  if (outcome?.kind !== 'terminal' || !outcome.paneKey) throw new Error(`Orca started no terminal agent: ${receipt?.detail ?? 'its reply has no outcome'}`);
  writeJob({ ...job, paneKey: outcome.paneKey, launched });
  if (prompt?.outcome !== 'handed-to-terminal' && prompt?.outcome !== 'journaled') throw new Error(`Orca did not hand the brief to the worker: ${prompt?.outcome ?? 'no prompt outcome'}`);
}

// The worker of start and continue: Orca's agent launch takes no permission flag and answers the workspace trust question only for agents it starts, so the worker runs in the mode of Orca's own setting; Orca starts Codex without --dangerously-bypass-hook-trust.
function workerFrom(values: { agent?: string | undefined; 'permission-mode'?: string | undefined; model?: string | undefined; effort?: string | undefined }) {
  const worker = workerOf(values);
  refuseUnlaunched(worker.agent);
  const { refuseUntrustedHooks, refuseHooksOff } = agent(worker.agent);
  (refuseUntrustedHooks ?? refuseHooksOff)?.();
  if (worker.mode !== undefined) console.error(`--permission-mode ${worker.mode} is ignored: Orca's agent permission setting applies`);
  return worker;
}

const WORKER_OPTIONS = ['agent', 'permission-mode', 'model', 'effort', 'brief-file'];
const strings = (names: string[]) => Object.fromEntries(names.map((o) => [o, { type: 'string' as const }]));

function start(argv: string[]) {
  // --read names folders of earlier flow steps' outputs: an Orca worker runs in no sandbox and reads them on the host.
  const { values: parsed } = parseArgs({ args: argv, options: { ...strings(['repo', 'branch', 'base', 'merge', 'worktree', ...WORKER_OPTIONS]), read: { type: 'string', multiple: true } }, strict: true });
  const { read: reads = [], ...rest } = parsed;
  const values = rest as Record<string, string | undefined>;
  checkReads(reads);
  const { repo, branch, base, merge, worktree: given, 'brief-file': briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  if (given !== undefined && (!isAbsolute(given) || base !== undefined || merge !== undefined)) throw new Error('usage: --worktree takes an absolute path, without --base or --merge');
  mergeArg(merge);
  const worker = workerFrom(values);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  // Read before git and Orca, so a missing or blank file leaves no worktree.
  const brief = readBrief(briefFile);
  // Every value: fetch takes the first, --get prints the last.
  if (git(repo, 'config', '--get-all', 'remote.origin.url').split('\n').some((url) => HELPER.test(url))) throw new Error('remote.origin.url names a remote helper, which git runs as a command');
  // A worktree its caller made must be a linked worktree of the clone, which Orca lists with the clone's repository, at its top folder.
  const common = (path: string) => git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (given !== undefined) {
    let top = '';
    try { if (lstatSync(given).isDirectory()) top = git(given, 'rev-parse', '--show-toplevel'); } catch { /* refused below */ }
    if (!top || realpathSync(top) !== realpathSync(given) || common(given) !== common(repo) || git(given, 'rev-parse', '--absolute-git-dir') === common(repo)) throw new Error(`--worktree ${given} is no top folder of a linked worktree of ${repo}`);
    agent(worker.agent).refuseBranchHooks(given, dirname(common(repo)));
  }
  // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
  if (given === undefined) git(repo, 'fetch', '--quiet', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);
  // Read from the branch's commit, and the one --merge merges in, before Orca makes a worktree.
  if (given === undefined) for (const commit of [`refs/remotes/origin/${from}`, ...(merge === undefined ? [] : [merge])]) agent(worker.agent).refuseBranchHooks({ commit, lsTree: (tree) => git(repo, 'ls-tree', '-z', tree) }, dirname(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
  // Orca works in a repository it knows: one it does not know is added first.
  try {
    orca('repo', 'show', `--repo=path:${repo}`);
  } catch (e) {
    if ((e as { code?: string }).code !== 'repo_not_found') throw e;
    orca('repo', 'add', `--path=${repo}`);
  }
  excludeFiles(repo);
  if (given !== undefined) return startIn(given, repo, branch, worker, brief, reads);

  const job = randomUUID();
  const name = worktreeName(repo, branch, job);
  mkdirSync(join(jobsDir(), job), { recursive: true, mode: 0o700 });
  let created: { worktree: { id: string; path: string } } | undefined;
  try {
    // The job's own copy, which continue runs again.
    writeFileSync(join(jobsDir(), job, 'brief.md'), brief, { flag: 'wx' });
    // Orca makes no detached worktree: it checks out a new local branch, named from the worktree, at the remote head, which cleanup deletes with the worktree.
    // No agent here: a Claude Code worker's settings go into the worktree before its agent starts. No automation is made: CedarLoom asks status itself.
    // --setup=skip: the branch's orca.yaml setup scripts would run on the host, outside the worker's hooks.
    created = orca<{ worktree: { id: string; path: string } }>('worktree', 'create', `--repo=path:${repo}`, `--name=${name}`, `--base-branch=refs/remotes/origin/${from}`, '--no-parent', '--setup=skip');
    // The worktree's git folder, read before anything runs in it: cleanup's git goes through it (salvage.mts Checkout).
    const record: Job = { job, repo, worktreeId: created.worktree.id, worktree: created.worktree.path, gitDir: git(created.worktree.path, 'rev-parse', '--absolute-git-dir'), paneKey: '', branch, agent: worker.agent, stopped: false, ...(reads.length ? { reads } : {}) };
    // Recorded before the launch, so a worktree whose removal fails keeps a job that stop and cleanup reach.
    writeJob(record);
    if (merge !== undefined) mergeInto(record.worktree, merge);
    writeBrief(record.worktree, brief);
    if (HOSTS[worker.agent].workerSettings) writeSettings(record.worktree, join(jobsDir(), job), record.reads);
    launch(record, worker, brief);
  } catch (e) {
    // Undone here, as the caller gets no job id. Removing the worktree stops its terminals. A create whose reply was lost or refused may still have made one: it is found by its name.
    try {
      orca('worktree', 'rm', created ? `--worktree=id:${created.worktree.id}` : `--worktree=name:${name}`, '--force', '--delete-branch');
    } catch (undo) {
      if (created) throw new Error(`${(e as Error).message}; removing its worktree failed too (${(undo as Error).message}): run stop and cleanup for job ${job}`);
      if (!gone(undo)) throw new Error(`${(e as Error).message}; removing its worktree failed too (${(undo as Error).message}): remove the Orca worktree named ${name} by hand`);
    }
    rmSync(join(jobsDir(), job), { recursive: true, force: true });
    throw e;
  }
  return { job, worktree: created.worktree.path, branch };
}

// A job in a worktree its caller made (start --worktree), which Orca knows as one of the clone's: no worktree is made, and none goes.
// The result file an earlier job left goes (clearRun). It refuses a worktree with an agent running, or with worker settings in place,
// which may be its caller's own. A launch that fails closes each agent terminal it may have opened, also when Orca's reply was lost,
// and takes the job's folder and the worker settings.
function startIn(worktree: string, repo: string, branch: string, worker: Worker, brief: string, reads: string[]) {
  // The session providers' folders hold every built-in provider's job folders and slots, as the folder beside the clone holds the plain
  // and terminal providers' slots there.
  if ([dirname(jobsDir()), `${dirname(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'))}.worktrees`].some((own) => inside(realOr(worktree), realOr(own)))) throw new Error(`--worktree ${worktree} lies in the session providers' own folders`);
  mkdirSync(jobsDir(), { recursive: true, mode: 0o700 });
  // A job that ended still reads its result there until its cleanup.
  const holder = otherHolder(jobsDir(), '', worktree);
  if (holder) throw new Error(`--worktree ${worktree}: job ${holder} holds it; clean it up first`);
  if (HOSTS[worker.agent].workerSettings && existsSync(join(worktree, SETTINGS))) throw new Error(`--worktree ${worktree} holds ${SETTINGS}, where the worker settings go`);
  const shown = orca<{ worktree: { id: string; path: string } }>('worktree', 'show', `--worktree=path:${worktree}`);
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  const record: Job = { job, repo, worktreeId: shown.worktree.id, worktree: shown.worktree.path, gitDir: git(worktree, 'rev-parse', '--absolute-git-dir'), paneKey: '', branch, agent: worker.agent, stopped: false, given: new Date().toISOString(), ...(HOSTS[worker.agent].workerSettings ? { settings: true as const } : {}), ...(reads.length ? { reads } : {}) };
  const terminals = terminalsOf(record);
  if (terminals.some((t) => t.agentIdentity)) throw new Error(`--worktree ${worktree}: an agent runs in it`);
  const before = new Set(terminals.map(paneOf));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    clearRun(record.worktree);
    writeBrief(record.worktree, brief);
    writeFileSync(join(dir, 'brief.md'), brief, { flag: 'wx' });
    writeJob(record);
    if (HOSTS[worker.agent].workerSettings) writeSettings(record.worktree, dir, record.reads);
    launch(record, worker, brief);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    if (record.settings) dropSettings(record.worktree);
    try {
      for (const t of terminalsOf(record)) if (t.agentIdentity && !before.has(paneOf(t))) orca('terminal', 'close', `--terminal=${t.handle}`);
    } catch (undo) {
      throw new Error(`${(e as Error).message}; closing the agent it started failed too (${(undo as Error).message}): close the agent's terminal in ${worktree} in Orca by hand`);
    }
    throw e;
  }
  return { job, worktree: record.worktree, branch };
}

// A new run of an ended job, after its run stopped at its usage limit or its usage cap or a take stopped it, on the agent, model and effort given: a new agent in the job's Orca worktree, which stays where it is with the branch and uncommitted edits as they are.
// Its brief is the --brief-file's text, else the old job's copy with CONTINUE added, then the --note-file's (continuedBrief). An agent of the old job still open at its prompt closes first. The old job's folder goes once the new agent runs, so no later call reaches the worktree through it; one that cannot go stays, named in left.
// A launch that fails closes each agent terminal it may have opened, also when Orca's reply was lost, and leaves the old job as it was but for that closed agent.
function continueJob(id: string, argv: string[]) {
  const old = readJob(id);
  const { status: now } = jobStatus(old);
  if (now === 'running' || now === 'needs-you') throw new Error(`the worker is ${now}; stop it first`);
  if (!existsSync(old.worktree)) throw new Error(`the worktree ${old.worktree} is gone`);
  const { values } = parseArgs({ args: argv, options: strings([...WORKER_OPTIONS, 'note-file']), strict: true });
  const worker = workerFrom(values);
  const brief = continuedBrief(values['brief-file'], join(jobsDir(), id, 'brief.md'), values['note-file']);
  agent(worker.agent).refuseBranchHooks(old.worktree, dirname(git(old.worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
  // A job of an earlier provider version may predate the settings' exclude line.
  excludeFiles(old.repo);
  // In a worktree its caller made, only the job's own settings are replaced.
  let claim: (() => void) | undefined;
  if (old.given && HOSTS[worker.agent].workerSettings && !old.settings) {
    if (existsSync(join(old.worktree, SETTINGS))) throw new Error(`the worktree ${old.worktree} holds ${SETTINGS}, where the worker settings go`);
    // Recorded as they are written: a refused start claims no file of the caller's, and the old job's cleanup removes them when this continue fails later.
    claim = () => { old.settings = true; writeJob(old); };
  }
  // The new job's folder, where the settings' env file goes.
  const job = randomUUID();
  const dir = join(jobsDir(), job);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // From here on, a failure takes the new job's folder with it.
  let before: Set<string> | undefined;
  let aside: ReturnType<typeof setAside> | undefined;
  try {
    if (HOSTS[worker.agent].workerSettings) writeSettings(old.worktree, dir, old.reads, claim);
    const open = workerTerminal(old);
    if (open?.agentIdentity) orca('terminal', 'close', `--terminal=${open.handle}`);
    // A result file the stopped run left (one stopped at its usage cap may have written it) would be read as the new run's.
    aside = setAside(old.worktree);
    writeBrief(old.worktree, brief);
    const record: Job = { ...old, job, agent: worker.agent, paneKey: '', stopped: false, nudged: false };
    before = new Set(terminalsOf(old).map(paneOf));
    writeFileSync(join(dir, 'brief.md'), brief, { flag: 'wx' });
    writeJob(record);
    launch(record, worker, brief);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    // Only a launch may have opened an agent terminal.
    try {
      if (before) for (const t of terminalsOf(old)) if (t.agentIdentity && !before.has(paneOf(t))) orca('terminal', 'close', `--terminal=${t.handle}`);
    } catch (undo) {
      throw new Error(`${(e as Error).message}; closing the agent it started failed too (${(undo as Error).message}): close the agent's terminal in ${old.worktree} in Orca by hand`);
    } finally {
      // After the replacement's terminal closed, so its agent writes over none of them.
      aside?.restore();
    }
    throw e;
  }
  // The new run is out and its id must reach the caller: a file or folder that stays is reported, not thrown.
  const kept = aside.drop();
  let left: string | undefined;
  try { rmSync(join(jobsDir(), id), { recursive: true, force: true }); } catch (e) { left = (e as Error).message; }
  return { job, worktree: old.worktree, branch: old.branch, ...(kept.length ? { aside: kept.join('; ') } : {}), ...(left === undefined ? {} : { left }) };
}

const status = (id: string): Status => jobStatus(readJob(id));

// The worker's one nudge (docs/providers/session.md#command), for a status with nudge: true. It is recorded before it is sent, so that
// no later call sends another; --wait-submit returns once its turn started, or after 20 seconds. A send that fails throws.
function nudge(id: string) {
  const job = readJob(id);
  const terminal = 'nudge' in jobStatus(job) ? workerTerminal(job) : undefined;
  if (!terminal) return { job: id, nudged: false, reason: job.nudged ? 'the worker had its nudge' : `the worker does not wait at its prompt without ${RESULT}` };
  writeJob({ ...job, nudged: true });
  orca('terminal', 'send', `--terminal=${terminal.handle}`, `--text=${NUDGE}`, '--enter', '--wait-submit=20');
  return { job: id, nudged: true };
}

function stop(id: string) {
  const job = readJob(id);
  const { status: now, limit } = jobStatus(job);
  // A worker that wrote its result keeps it: its open agent session closes, and it does not count as stopped.
  // One that hit its usage limit at its prompt still has an open agent session without a result file: closing it marks the job stopped so no later poll misreads the missing terminal as a crash.
  const ended = now !== 'running' && now !== 'needs-you';
  const terminal = workerTerminal(job);
  if (!terminal || (ended && !terminal.agentIdentity)) return { job: id, stopped: false, reason: 'the worker is not running' };
  orca('terminal', 'close', `--terminal=${terminal.handle}`);
  if (ended && !limit) return { job: id, stopped: false, reason: 'the worker had ended; its session is closed' };
  writeJob({ ...job, stopped: true });
  return { job: id, stopped: true };
}

// Refuses a running worker, and a worktree that holds work (salvage.mts held) unless mode.salvage saved it; a dry run only answers.
function cleanup(id: string, mode: Mode) {
  const job = readJob(id);
  const { status: now } = jobStatus(job);
  if (now === 'running' || now === 'needs-you') return { job: id, removed: false, reason: `the worker is ${now}; stop it first` };
  if (job.given) {
    if (mode.salvage !== undefined) return { job: id, removed: false, reason: 'its worktree is its caller\'s, which cleanup keeps: nothing to salvage' };
    if (mode.dryRun) return { job: id, removed: false, dryRun: true, wouldRemove: true, worktree: 'kept: its caller\'s' };
    let open: Terminal | undefined;
    try {
      open = existsSync(job.worktree) ? workerTerminal(job) : undefined;
    } catch (e) {
      if (!gone(e)) throw e;
    }
    if (open?.agentIdentity) orca('terminal', 'close', `--terminal=${open.handle}`);
    const containers = createdSince(jobContainers([job.worktree]), job.given);
    if (job.settings) dropSettings(job.worktree);
    rmSync(join(jobsDir(), id), { recursive: true, force: true });
    return { job: id, removed: true, worktree: 'kept: its caller\'s', containers: removeContainers(containers) };
  }
  // Read before the checks, so the removal follows them at once; a dry run removes none.
  const containers = mode.dryRun ? { containers: [], kept: [] } : jobContainers([job.worktree]);
  const go = decide(id, job, mode);
  if ('out' in go) return go.out;
  // Orca removes the worktree with git, closes its terminals and deletes the job's local branch, keeping one whose changes it cannot
  // prove merged. --force, as decide() checked the worktree through its own git folder: git's clean check would read its .git file.
  try {
    orca('worktree', 'rm', `--worktree=id:${job.worktreeId}`, '--force', '--delete-branch');
  } catch (e) {
    if (!gone(e)) throw e;
    // Orca no longer knows the worktree: git removes what is left of it.
    if (existsSync(job.worktree)) git(job.repo, 'worktree', 'remove', '--force', job.worktree);
    else forgetWorktree(job.repo, job.worktree);
  }
  rmSync(join(jobsDir(), id), { recursive: true, force: true });
  return { job: id, removed: true, ...(go.salvaged ? { salvaged: go.salvaged } : {}), containers: removeContainers(containers) };
}

// Orca launches an agent's main interface, which runs no worker of some hosts.
function refuseUnlaunched(name: Agent) {
  const { name: host, noMainInterface } = HOSTS[name];
  if (noMainInterface !== null) throw new Error(`orca runs no ${host} worker: ${noMainInterface}; use the plain or terminal session provider`);
}

function capabilities(argv: string[]): Capabilities {
  const name = capabilitiesAgent(argv);
  refuseUnlaunched(name);
  return { permissionMode: false, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: true, limit: Boolean(agent(name).limitInText), link: true, account: false, worktree: true, read: true, note: true };
}

const [command, ...rest] = process.argv.slice(2);
try {
  const out = command === 'capabilities' ? capabilities(rest)
    : command === 'start' ? start(rest)
    : command === 'status' ? status(rest[0] ?? '')
    : command === 'nudge' ? nudge(rest[0] ?? '')
    : command === 'stop' ? stop(rest[0] ?? '')
    : command === 'cleanup' ? cleanup(rest[0] ?? '', cleanupMode(rest.slice(1)))
    : command === 'continue' ? continueJob(rest[0] ?? '', rest.slice(1))
    : (() => { throw new Error('usage: orca.mts capabilities|start|status|nudge|stop|cleanup|continue'); })();
  console.log(JSON.stringify(out));
  if ('removed' in out && !out.removed) process.exitCode = 1;
} catch (e) {
  // Text from git, Orca or the worker could steer the terminal: control characters go.
  console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
  process.exitCode = 2;
}
