// The Orca runtime adapter for CedarLoom (docs/runtime-adapters.md): runs one Claude Code worker per job in a worktree that Orca creates, as a terminal agent.
// Usage: node orca.mts start --repo <path> --branch <name> [--base <name>] --brief-file <path> [--permission-mode <mode>] [--model <model>] [--effort <level>] | status <job> | stop <job> | cleanup <job>
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { devNull, homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { removeContainers } from './plain.mts';

type Job = { job: string; repo: string; worktreeId: string; worktree: string; paneKey: string; branch: string; stopped: boolean };
type Result = { pr: string | null; summary: string | null; followUps: string[]; question: string | null; reason: string | null };
type Created = { worktree: { id: string; path: string }; launch?: { outcome?: { kind?: string; paneKey?: string }; receipt?: { detail?: string }; prompt?: { outcome?: string } } };
type Terminal = { handle: string; tabId: string; leafId: string; agentIdentity?: string };

const RESULT = '.cedarloom/result.json';
// Claude Code's permission modes a headless worker can work in (plan does no work).
const MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];
// The models and efforts the config loader allows for a role; Claude Code's --model and --effort take them.
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The XDG spec ignores a relative XDG_STATE_HOME.
const STATE = process.env['XDG_STATE_HOME'];
const jobsDir = () => join(STATE && isAbsolute(STATE) ? STATE : join(homedir(), '.local', 'state'), 'cedarloom', 'orca-adapter');

// A program from an absolute folder of PATH, never by its bare name.
const program = (name: string) => {
  const found = (process.env['PATH'] ?? '').split(delimiter).filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, name))
    .find((path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};
// Orca's own lookup: the CLI an Orca session names, else orca-ide on Linux, where a bare orca is often the GNOME screen reader.
const orcaProgram = () => {
  const named = process.env['ORCA_CLI_COMMAND'];
  return named && isAbsolute(named) ? named : program(process.platform === 'linux' ? 'orca-ide' : 'orca');
};

// The caller's GIT_* variables would point git at another repository; inside a git hook its -c settings go too.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
const childEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};
const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv) =>
  execFileSync(cmd, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });

// A worker shares the repository's git config: no hook, fsmonitor, replace ref, ext:: transport or lazy fetch it configured runs here. core.hooksPath does not reach a hook that git config defines (git 2.54), so each hook.<name> is turned off as well.
const PROMISOR = /^(?:remote\..+\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
// Settings of the repository's own config (local or worktree scope, which the worker can write) that run a command in status, fetch or worktree remove, or send origin's fetch elsewhere.
const RUNS = /^(?:url\..*\.(?:insteadof|pushinsteadof)|remote\.origin\.(?:uploadpack|receivepack|proxy|vcs)|core\.(?:sshcommand|gitproxy|askpass|alternaterefscommand)|credential\..*|include(?:if)?\..*|filter\..*\.(?:clean|smudge|process))$/is;
// An origin URL of the form <transport>::<address>, or with a scheme git has no transport of its own for, makes fetch run git-remote-<transport> (transport_get in git's transport.c).
const HELPER = /^(?:[a-z][a-z0-9+.-]*::|(?!(?:https?|ftps?|ssh|git|file|git\+ssh|ssh\+git):\/\/)[a-z][a-z0-9+.-]*:\/\/)/i;
const git = (dir: string, ...args: string[]) => {
  const env = { ...childEnv(), GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' };
  const pinned = (more: string[]) => run(program('git'), ['--no-replace-objects', '-C', dir, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', ...more], env);
  // Listed before each call: the config can change between two of them. -z prints the scope, then the key, a line break and the value of each setting.
  const listed = pinned(['config', '--show-scope', '-z', '--list']).split('\0').flatMap((entry, i, all) => {
    const cut = entry.indexOf('\n');
    return i % 2 ? [[all[i - 1] ?? '', cut < 0 ? entry : entry.slice(0, cut), cut < 0 ? '' : entry.slice(cut + 1)]] : [];
  });
  const keys = listed.map(([, key]) => key ?? '');
  if (keys.some((key) => PROMISOR.test(key))) throw new Error('git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command');
  // A subsection can hold a URL with a token in it, so only the section and the name are shown.
  const runs = [...new Set(listed.filter(([scope, key]) => (scope === 'local' || scope === 'worktree') && RUNS.test(key ?? '')).map(([, key]) => (key ?? '').replace(/^([^.]+)\..+\.([^.]+)$/s, '$1.*.$2')))];
  if (runs.length) throw new Error(`the repository's git config sets ${runs.join(', ')}, which can make git run a command or fetch from elsewhere`);
  if (listed.some(([, key, value]) => key === 'remote.origin.url' && HELPER.test(value ?? ''))) throw new Error('remote.origin.url names a remote helper, which git runs as a command');
  const hooks = [...new Set(keys.map((key) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== undefined))];
  // -c splits at the first =, so such a name could not be turned off.
  if (hooks.some((name) => name.includes('='))) throw new Error('git config defines a hook whose name holds =, which -c cannot turn off');
  // status runs git in each checked-out submodule, under that repository's own config, which the listing above does not read.
  if (args[0] === 'status') {
    const nested = pinned(['ls-files', '--stage', '-z']).split('\0').filter((entry) => entry.startsWith('160000 ')).map((entry) => entry.slice(entry.indexOf('\t') + 1)).find((path) => existsSync(join(dir, path, '.git')));
    if (nested !== undefined) throw new Error(`the worktree holds the submodule ${nested}, whose own git config git status would use`);
  }
  return pinned([...hooks.flatMap((name) => ['-c', `hook.${name}.enabled=false`]), ...args]).trim();
};

// One Orca command on this machine's Orca (an ORCA_ENVIRONMENT the caller set would reach a paired server, whose paths git cannot check here). Orca prints its JSON reply also when it exits non-zero.
function orca<T>(...args: string[]): T {
  let out: string;
  try {
    out = run(orcaProgram(), [...args, '--environment=local', '--json'], childEnv());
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

const readJob = (id: string): Job => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(jobsDir(), id, 'job.json'), 'utf8')) as Job;
};
const writeJob = (job: Job) => {
  const dir = join(jobsDir(), job.job);
  writeFileSync(join(dir, 'job.json.tmp'), `${JSON.stringify(job, null, 2)}\n`);
  renameSync(join(dir, 'job.json.tmp'), join(dir, 'job.json'));
};

// The worker's terminal: Orca keeps its pane key (<tab>:<leaf>) while the handle changes with each Orca start.
const workerTerminal = (job: Job) => {
  const { terminals, truncated } = orca<{ terminals: Terminal[]; truncated: boolean }>('terminal', 'list', `--worktree=id:${job.worktreeId}`, '--limit=1000');
  if (truncated) throw new Error('orca terminal list cut its list short');
  return terminals.find((t) => `${t.tabId}:${t.leafId}` === job.paneKey);
};

// The worker's status from Orca's agent state: working, blocked or waiting (both mean it needs a person) and done (its turn ended).
// Claude Code runs while the worker's terminal names an agent: a terminal whose Claude Code exited stays open at a shell, and an agent has no row until it first reports to Orca.
function jobStatus(job: Job) {
  const out = (status: string, result: Result | null, reason?: string) => ({ job: job.job, status, worktree: job.worktree, branch: job.branch, result, ...(reason === undefined ? {} : { reason }) });
  let states: string[] = [];
  try {
    states = orca<{ agents: { state: string; paneKey: string }[] }>('agent', 'list', `--worktree=id:${job.worktreeId}`).agents
      .filter((a) => a.paneKey === job.paneKey).map((a) => a.state);
  } catch (e) {
    // Orca no longer knows the worktree: nothing runs there.
    if (!gone(e)) throw e;
  }
  if (states.some((s) => s === 'blocked' || s === 'waiting')) return out('needs-you', null, 'Orca shows an approval or a question in the worker');
  // A state Orca adds later counts as running, so cleanup never removes a worker it cannot read.
  if (states.some((s) => s !== 'done')) return out('running', null);
  const alive = Boolean(workerTerminal(job)?.agentIdentity);
  if (!states.length && alive) return out('running', null);
  let result: Result | null;
  try {
    result = readResult(job.worktree);
  } catch (e) {
    return out('failed', null, (e as Error).message);
  }
  if (result) return out(result.reason === null ? 'done' : 'failed', result);
  // Claude Code does not end after its turn: one waiting at its prompt without a result asked something or stopped early.
  if (alive) return out('needs-you', null, `the worker waits at its prompt without ${RESULT}`);
  return job.stopped ? out('stopped', null, `the worker was stopped without ${RESULT}`) : out('failed', null, `the worker ended without ${RESULT}`);
}

// The worker writes the result file: a link or a FIFO in its place must not make this read follow it or wait.
function readResult(worktree: string): Result | null {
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
    return { pr: text('pr'), summary: text('summary'), followUps: followUps as string[], question: text('question'), reason: text('reason') };
  } finally {
    closeSync(fd);
  }
}

// Keeps the result file out of the worker's commits and out of cleanup's count; info/exclude is shared by every worktree of the repository, so it is written before Orca starts the worker.
function excludeResult(repo: string) {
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
  if (excluded.split(/\r?\n/).includes(`/${RESULT}`)) return;
  mkdirSync(dirname(exclude), { recursive: true });
  const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    appendFileSync(fd, `${excluded && !excluded.endsWith('\n') ? '\n' : ''}/${RESULT}\n`);
  } finally {
    closeSync(fd);
  }
}

function start(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { repo: { type: 'string' }, branch: { type: 'string' }, base: { type: 'string' }, 'brief-file': { type: 'string' }, 'permission-mode': { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' } }, strict: true });
  const { repo, branch, base, 'brief-file': briefFile, 'permission-mode': mode, model, effort } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  if (mode !== undefined && !MODES.includes(mode)) throw new Error(`usage: --permission-mode must be one of ${MODES.join(', ')}`);
  if (model !== undefined && !MODELS.includes(model)) throw new Error(`usage: --model must be one of ${MODELS.join(', ')}`);
  if (effort !== undefined && !EFFORTS.includes(effort)) throw new Error(`usage: --effort must be one of ${EFFORTS.join(', ')}`);
  if (model !== undefined || effort !== undefined) console.error(`--model and --effort are ignored: Orca's agent launch takes no Claude Code flag`);
  // Orca's agent launch takes no Claude Code flag and answers the workspace trust question only for agents it starts, so the worker runs in the mode of Orca's own setting.
  if (mode !== undefined) console.error(`--permission-mode ${mode} is ignored: Orca's agent permission setting applies`);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  // Read before git and Orca, so a missing file leaves no worktree.
  const brief = readFileSync(briefFile, 'utf8');
  // worktree create with an agent answers a repository Orca does not know only with an unknown launch outcome, so one it does not know is added first.
  try {
    orca('repo', 'show', `--repo=path:${repo}`);
  } catch (e) {
    if ((e as { code?: string }).code !== 'repo_not_found') throw e;
    orca('repo', 'add', `--path=${repo}`);
  }
  // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
  git(repo, 'fetch', '--quiet', '--no-recurse-submodules', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);
  excludeResult(repo);

  const job = randomUUID();
  mkdirSync(join(jobsDir(), job), { recursive: true });
  let created: Created | undefined;
  try {
    // Orca makes no detached worktree: it checks out a new local branch, named from the job, at the remote head, which cleanup deletes with the worktree.
    // Every value goes in the --flag=value form, so a brief that starts with "-" is no option. No automation is made: CedarLoom asks status itself.
    created = orca<Created>('worktree', 'create', `--repo=path:${repo}`, `--name=${job}`, `--base-branch=refs/remotes/origin/${from}`, '--no-parent',
      '--agent=claude', '--surface=terminal', `--prompt=${brief}`);
    const { outcome, receipt, prompt } = created.launch ?? {};
    // Recorded before the checks below, so a worktree whose removal fails keeps a job that stop and cleanup reach.
    writeJob({ job, repo, worktreeId: created.worktree.id, worktree: created.worktree.path, paneKey: outcome?.paneKey ?? '', branch, stopped: false });
    // A terminal, so that stop can close it; Orca may fall back from a chat, never to one.
    if (outcome?.kind !== 'terminal' || !outcome.paneKey) throw new Error(`Orca started no terminal agent: ${receipt?.detail ?? 'its reply has no launch'}`);
    if (prompt?.outcome !== 'handed-to-terminal' && prompt?.outcome !== 'journaled') throw new Error(`Orca did not hand the brief to the worker: ${prompt?.outcome ?? 'no prompt outcome'}`);
  } catch (e) {
    // Undone here, as the caller gets no job id. Removing the worktree stops its terminals. A create whose reply was lost or refused may still have made one: it is found by its name.
    try {
      orca('worktree', 'rm', created ? `--worktree=id:${created.worktree.id}` : `--worktree=name:${job}`, '--force', '--delete-branch');
    } catch (undo) {
      if (created) throw new Error(`${(e as Error).message}; removing its worktree failed too (${(undo as Error).message}): run stop and cleanup for job ${job}`);
      if (!gone(undo)) throw new Error(`${(e as Error).message}; removing its worktree failed too (${(undo as Error).message}): remove the Orca worktree named ${job} by hand`);
    }
    rmSync(join(jobsDir(), job), { recursive: true, force: true });
    throw e;
  }
  return { job, worktree: created.worktree.path, branch };
}

const status = (id: string) => jobStatus(readJob(id));

function stop(id: string) {
  const job = readJob(id);
  const { status: now } = jobStatus(job);
  // A worker that wrote its result keeps it: its open Claude Code session closes, and it does not count as stopped.
  const ended = now !== 'running' && now !== 'needs-you';
  const terminal = workerTerminal(job);
  if (!terminal || (ended && !terminal.agentIdentity)) return { job: id, stopped: false, reason: 'the worker is not running' };
  orca('terminal', 'close', `--terminal=${terminal.handle}`);
  if (ended) return { job: id, stopped: false, reason: 'the worker had ended; its session is closed' };
  writeJob({ ...job, stopped: true });
  return { job: id, stopped: true };
}

function cleanup(id: string) {
  const job = readJob(id);
  let freed: ReturnType<typeof removeContainers>['freed'] = {};
  const refuse = (reason: string) => ({ job: id, removed: false, reason, ...freed });
  const { status: now } = jobStatus(job);
  if (now === 'running' || now === 'needs-you') return refuse(`the worker is ${now}; stop it first`);
  const containers = removeContainers(job.worktree);
  freed = containers.freed;
  if (containers.unread) return refuse(containers.unread);
  if (existsSync(job.worktree)) {
    const changed = git(job.worktree, 'status', '--porcelain', '--untracked-files=all');
    if (changed) return refuse(`uncommitted changes in ${changed.split('\n').length} paths`);
    // Commits that no origin branch holds, as this clone last saw origin: a push updates that view.
    const unpushed = Number(git(job.worktree, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'));
    if (unpushed) return refuse(`${unpushed} commits that no origin branch holds`);
  }
  // Orca removes the worktree with git (which refuses a dirty one without --force), closes its terminals and deletes the job's local branch, whose commits origin holds.
  try {
    orca('worktree', 'rm', `--worktree=id:${job.worktreeId}`, '--delete-branch');
  } catch (e) {
    if (!gone(e)) throw e;
    // Orca no longer knows the worktree: git removes what is left of it.
    if (existsSync(job.worktree)) git(job.repo, 'worktree', 'remove', job.worktree);
    else git(job.repo, 'worktree', 'prune');
  }
  rmSync(join(jobsDir(), id), { recursive: true, force: true });
  return { job: id, removed: true, ...freed };
}

const [command, ...rest] = process.argv.slice(2);
try {
  const out = command === 'start' ? start(rest)
    : command === 'status' ? status(rest[0] ?? '')
    : command === 'stop' ? stop(rest[0] ?? '')
    : command === 'cleanup' ? cleanup(rest[0] ?? '')
    : (() => { throw new Error('usage: orca.mts start|status|stop|cleanup'); })();
  console.log(JSON.stringify(out));
  if ('removed' in out && !out.removed) process.exitCode = 1;
} catch (e) {
  // Text from git, Orca or the worker could steer the terminal: control characters go.
  console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
  process.exitCode = 2;
}
