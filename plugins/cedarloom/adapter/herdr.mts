// The Herdr runtime adapter (docs/runtime-adapters.md): runs one interactive Claude Code worker per job in a Herdr workspace on a detached git worktree.
// Usage: node herdr.mts start --repo <path> --branch <name> [--base <name>] --brief-file <path> [--permission-mode <mode>] [--model <model>] [--effort <level>] [--worktrees-beside-clone] | status <job> | stop <job> | cleanup <job>
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { devNull, homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { removeWithContainers } from './plain.mts';

type Job = { job: string; repo: string; worktree: string; branch: string; herdrEnv: Record<string, string>; stopped?: true };
type Result = { pr: string | null; summary: string | null; followUps: string[]; question: string | null; reason: string | null };
// A pane of `herdr pane list` (PaneInfo in Herdr's API schema): agent is the detected agent's label, null when none runs.
type Pane = { pane_id: string; cwd?: string | null; foreground_cwd?: string | null; agent?: string | null; agent_status: string };

const RESULT = '.cedarloom/result.json';
const BRIEF = '.cedarloom/brief.md';
// The worker reads the brief from its worktree, where Claude Code reads without asking.
const PROMPT = `Read ${BRIEF} in this folder and do what it says.`;
// Claude Code's permission modes a headless worker can work in (plan does no work).
const MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];
// The models and efforts the config loader allows for a role; Claude Code's --model and --effort take them.
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The variables that pick the Herdr server's socket (HERDR_SOCKET_PATH, else the session's folder under XDG_CONFIG_HOME or HOME): kept from start, so later calls reach the same server.
const HERDR_VARS = ['HERDR_SESSION', 'HERDR_SOCKET_PATH', 'XDG_CONFIG_HOME', 'HOME'];
// The XDG spec ignores a relative XDG_STATE_HOME.
const STATE = process.env['XDG_STATE_HOME'];
const jobsDir = () => join(STATE && isAbsolute(STATE) ? STATE : join(homedir(), '.local', 'state'), 'cedarloom', 'herdr-adapter');

// A program from an absolute folder of PATH, never by its bare name.
const program = (name: string) => {
  const found = (process.env['PATH'] ?? '').split(delimiter).filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, name))
    .find((path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};

// The caller's GIT_* variables would point git at another repository; inside a git hook its -c settings go too. git fails instead of asking.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
const gitEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' };
};
const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv) =>
  execFileSync(cmd, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });

// A worker shares the repository's git config: no hook, fsmonitor, replace ref, ext:: transport or lazy fetch it configured runs here.
const PROMISOR = /^(?:remote\..+\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
// Settings of the repository's own config (local or worktree scope, which the worker can write) that run a command in status, checkout or fetch, or send origin's fetch elsewhere.
const RUNS = /^(?:url\..*\.(?:insteadof|pushinsteadof)|remote\.origin\.(?:uploadpack|receivepack|proxy|vcs)|core\.(?:sshcommand|gitproxy|askpass|alternaterefscommand)|credential\..*|include(?:if)?\..*|filter\..*\.(?:clean|smudge|process))$/is;
// An origin URL of the form <transport>::<address>, or with a scheme git has no transport of its own for, makes fetch run git-remote-<transport> (transport_get in git's transport.c).
const HELPER = /^(?:[a-z][a-z0-9+.-]*::|(?!(?:https?|ftps?|ssh|git|file|git\+ssh|ssh\+git):\/\/)[a-z][a-z0-9+.-]*:\/\/)/i;
const git = (dir: string, ...args: string[]) => {
  const pinned = (more: string[]) => run(program('git'), ['--no-replace-objects', '-C', dir, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', ...more], gitEnv());
  // Listed before each call: the config can change between two of them. -z prints the scope, then the key, a line break and the value of each setting.
  const listed = pinned(['config', '--show-scope', '-z', '--list']).split('\0').flatMap((entry, i, all) => {
    const cut = entry.indexOf('\n');
    return i % 2 ? [[all[i - 1] ?? '', cut < 0 ? entry : entry.slice(0, cut), cut < 0 ? '' : entry.slice(cut + 1)]] : [];
  });
  const keys = listed.map(([, key]) => key ?? '');
  if (keys.some((k) => PROMISOR.test(k))) throw new Error('git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command');
  // A subsection can hold a URL with a token in it, so only the section and the name are shown.
  const runs = [...new Set(listed.filter(([scope, key]) => (scope === 'local' || scope === 'worktree') && RUNS.test(key ?? '')).map(([, key]) => (key ?? '').replace(/^([^.]+)\..+\.([^.]+)$/s, '$1.*.$2')))];
  if (runs.length) throw new Error(`the repository's git config sets ${runs.join(', ')}, which can make git run a command or fetch from elsewhere`);
  if (listed.some(([, key, value]) => key === 'remote.origin.url' && HELPER.test(value ?? ''))) throw new Error('remote.origin.url names a remote helper, which git runs as a command');
  const hooks = [...new Set(keys.map((k) => /^hook\.(.+)\.[^.]+$/is.exec(k)?.[1]).filter((name) => name !== undefined))];
  // -c splits at the first =, so such a name could not be turned off.
  if (hooks.some((name) => name.includes('='))) throw new Error('git config defines a hook whose name holds =, which -c cannot turn off');
  // status runs git in each checked-out submodule, under that repository's own config, which the listing above does not read.
  if (args[0] === 'status') {
    const nested = pinned(['ls-files', '--stage', '-z']).split('\0').filter((entry) => entry.startsWith('160000 ')).map((entry) => entry.slice(entry.indexOf('\t') + 1)).find((path) => existsSync(join(dir, path, '.git')));
    if (nested !== undefined) throw new Error(`the worktree holds the submodule ${nested}, whose own git config git status would use`);
  }
  return pinned([...hooks.flatMap((name) => ['-c', `hook.${name}.enabled=false`]), ...args]).trim();
};

// One herdr call: its stdout on success. Herdr prints {"error": {code, message}} on stderr and exits 1; the code goes on the thrown error.
const herdrOut = (herdrEnv: Record<string, string>, ...args: string[]) => {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !HERDR_VARS.includes(k))), ...herdrEnv };
  try {
    return run(program('herdr'), args, env);
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? '').trim();
    let body: { code?: unknown; message?: unknown } | undefined;
    try { body = (JSON.parse(stderr) as { error?: typeof body }).error; } catch { body = undefined; }
    throw Object.assign(new Error(`herdr ${args.slice(0, 2).join(' ')}: ${String(body?.message ?? (stderr || (e as Error).message))}`), { code: body?.code });
  }
};
// Herdr commands print {"result": ...}.
const herdr = (herdrEnv: Record<string, string>, ...args: string[]) => (JSON.parse(herdrOut(herdrEnv, ...args)) as { result: Record<string, unknown> }).result;

const readJob = (id: string): Job => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(jobsDir(), id, 'job.json'), 'utf8')) as Job;
};
const writeJob = (record: Job) => {
  const dir = join(jobsDir(), record.job);
  writeFileSync(join(dir, 'job.json.tmp'), `${JSON.stringify(record, null, 2)}\n`);
  renameSync(join(dir, 'job.json.tmp'), join(dir, 'job.json'));
};

// The panes in the job's worktree or a folder inside it, the one start made and any the user opened there. Pane ids can return after a Herdr restart; the worktree path cannot.
// cwd follows what a program in the pane reports (OSC 7); foreground_cwd is the folder the system gives for the pane's foreground process.
// The separator keeps a sibling such as <worktree>2 out.
const inside = (worktree: string, folder: string | null | undefined) => folder === worktree || !!folder?.startsWith(worktree + sep);
const panes = (job: Job) => (herdr(job.herdrEnv, 'pane', 'list')['panes'] as Pane[]).filter((p) => inside(job.worktree, p.cwd) || inside(job.worktree, p.foreground_cwd));
// Closing a pane ends its processes, and its workspace when it was the last pane there; the user's other panes stay. One already gone needs nothing.
const closePanes = (job: Job, found: Pane[]) => {
  for (const pane of found) {
    try {
      herdr(job.herdrEnv, 'pane', 'close', pane.pane_id);
    } catch (e) {
      if ((e as { code?: unknown }).code !== 'pane_not_found') throw e;
    }
  }
};

// The worker writes the result file: a link or a FIFO in its place must not make this read follow it or wait.
function readResult(worktree: string): Result | null {
  let fd: number;
  try {
    fd = openSync(join(worktree, RESULT), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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

// Appends line to the repository's info/exclude, shared by every worktree of it, unless it is there.
function exclude(worktree: string, line: string) {
  const path = resolve(worktree, git(worktree, 'rev-parse', '--git-path', 'info/exclude'));
  let excluded = '';
  // The worker shares this git directory: a FIFO in its place must not make the read wait, nor a link make the append follow it.
  let read: number | undefined;
  try {
    read = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (read !== undefined) {
    try {
      if (!fstatSync(read).isFile()) throw new Error(`${path} is no regular file`);
      excluded = readFileSync(read, 'utf8');
    } finally {
      closeSync(read);
    }
  }
  if (excluded.split(/\r?\n/).includes(line)) return;
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    appendFileSync(fd, `${excluded && !excluded.endsWith('\n') ? '\n' : ''}${line}\n`);
  } finally {
    closeSync(fd);
  }
}

function start(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { repo: { type: 'string' }, branch: { type: 'string' }, base: { type: 'string' }, 'brief-file': { type: 'string' }, 'permission-mode': { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, 'worktrees-beside-clone': { type: 'boolean' } }, strict: true });
  const { repo, branch, base, 'brief-file': briefFile, 'permission-mode': mode, model, effort, 'worktrees-beside-clone': beside } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  if (mode !== undefined && !MODES.includes(mode)) throw new Error(`usage: --permission-mode must be one of ${MODES.join(', ')}`);
  if (model !== undefined && !MODELS.includes(model)) throw new Error(`usage: --model must be one of ${MODELS.join(', ')}`);
  if (effort !== undefined && !EFFORTS.includes(effort)) throw new Error(`usage: --effort must be one of ${EFFORTS.join(', ')}`);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  // Read before git, so a missing file leaves no worktree.
  const brief = readFileSync(briefFile);
  const herdrEnv = Object.fromEntries(HERDR_VARS.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));
  // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
  git(repo, 'fetch', '--quiet', '--no-recurse-submodules', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);

  const job = randomUUID();
  const dir = join(jobsDir(), job);
  // The folder Claude Code asks to trust: beside the checkout's top folder as git resolves it, never inside a checkout --repo names a
  // subfolder of. git makes the folders up to the worktree.
  const parent = beside ? `${git(repo, 'rev-parse', '--show-toplevel')}.worktrees` : jobsDir();
  let worktree = beside ? join(parent, job) : join(dir, 'worktree');
  // Herdr creates no detached worktree (`herdr worktree create` checks out or makes a named branch): git does, and Herdr runs the agent in it.
  git(repo, 'worktree', 'add', '--quiet', '--detach', worktree, `refs/remotes/origin/${from}`);
  let workspace: string | undefined;
  try {
    mkdirSync(dir, { recursive: true });
    // Herdr reports a pane's folder as the system resolves it, links included.
    worktree = realpathSync(worktree);
    // Keeps the brief and the result file out of the worker's commits and out of cleanup's count of untracked files.
    exclude(worktree, `/${BRIEF}`);
    exclude(worktree, `/${RESULT}`);
    // A tracked .cedarloom folder is used; a file or link there fails, as the exclusive open on an existing brief does: nothing outside the worktree is written.
    try {
      mkdirSync(join(worktree, '.cedarloom'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || !lstatSync(join(worktree, '.cedarloom')).isDirectory()) throw e;
    }
    const fd = openSync(join(worktree, BRIEF), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW);
    try { writeFileSync(fd, brief); } finally { closeSync(fd); }

    const created = herdr(herdrEnv, 'workspace', 'create', '--cwd', worktree, '--label', branch);
    workspace = (created['workspace'] as { workspace_id: string }).workspace_id;
    const pane = (created['root_pane'] as { pane_id: string }).pane_id;
    // Recorded before the agent starts, so status, stop and cleanup reach a worker whose start fails below.
    writeJob({ job, repo, worktree, branch, herdrEnv });
    // Names match [a-z][a-z0-9_-]{0,31} and are unique among live agents.
    const agent = `cl-${job.replaceAll('-', '').slice(0, 29)}`;
    // Herdr passes the arguments after -- to claude.
    const flags = [...(mode === undefined ? [] : ['--permission-mode', mode]), ...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : ['--effort', effort])];
    herdr(herdrEnv, 'agent', 'start', agent, '--kind', 'claude', '--pane', pane, ...(flags.length ? ['--', ...flags] : []));
    // --wait returns once Herdr saw the turn start (or end), so status never reads the idle agent before it as waiting.
    herdr(herdrEnv, 'agent', 'prompt', agent, PROMPT, '--wait', '--until', 'working', '--until', 'blocked', '--until', 'idle', '--until', 'done', '--timeout', '60000');
  } catch (e) {
    // Undone here, as the caller gets no job id. A workspace that does not close may still run the agent: its job stays, for stop and cleanup.
    if (workspace !== undefined) {
      try {
        herdr(herdrEnv, 'workspace', 'close', workspace);
      } catch (close) {
        if ((close as { code?: unknown }).code !== 'workspace_not_found') throw new Error(`${(e as Error).message}; closing Herdr workspace ${workspace} failed too (${(close as Error).message}): run stop and cleanup for job ${job}`);
      }
    }
    git(repo, 'worktree', 'remove', '--force', worktree);
    rmSync(dir, { recursive: true, force: true });
    if ((e as { code?: unknown }).code === 'agent_not_ready') throw new Error(`${(e as Error).message}; claude asked for input at startup, often the folder trust dialog: trust ${parent} in Claude Code once`);
    throw e;
  }
  return { job, worktree, branch };
}

// Herdr's agent states: working, blocked, idle, done (idle, not yet seen) and unknown (an agent Herdr cannot classify).
function jobStatus(job: Job, found: Pane[]) {
  const out = (status: string, result: Result | null, reason?: string) => ({ job: job.job, status, worktree: job.worktree, branch: job.branch, result, ...(reason === undefined ? {} : { reason }) });
  const states = found.filter((p) => p.agent).map((p) => p.agent_status);
  const blocked = found.find((p) => p.agent && p.agent_status === 'blocked');
  // A fixed text, no screen content: the watcher posts the reason publicly, and a prompt on screen can show a secret.
  if (blocked) return out('needs-you', null, 'the worker waits for a person in its Herdr pane');
  // unknown, and a state this adapter does not know, count as running.
  if (states.some((s) => s !== 'idle' && s !== 'done')) return out('running', null);
  let result: Result | null;
  try {
    result = readResult(job.worktree);
  } catch (e) {
    return out('failed', null, (e as Error).message);
  }
  if (result) return out(result.reason === null ? 'done' : 'failed', result);
  // An interactive agent does not end after its turn: one waiting at its prompt without a result asked something or stopped early.
  if (states.length) return out('needs-you', null, `the worker waits at its prompt without ${RESULT}`);
  return job.stopped ? out('stopped', null, `the worker was stopped without ${RESULT}`) : out('failed', null, `the worker ended without ${RESULT}`);
}

const status = (id: string) => {
  const job = readJob(id);
  return jobStatus(job, panes(job));
};

function stop(id: string) {
  const job = readJob(id);
  const found = panes(job);
  const agents = found.filter((p) => p.agent);
  if (!agents.length) return { job: id, stopped: false, reason: 'the worker is not running' };
  // A worker that wrote its result keeps it: its open session closes, and it does not count as stopped.
  const ended = ['done', 'failed'].includes(jobStatus(job, found).status);
  if (!ended) writeJob({ ...job, stopped: true });
  closePanes(job, agents);
  return ended ? { job: id, stopped: false, reason: 'the worker had ended; its session is closed' } : { job: id, stopped: true };
}

function cleanup(id: string) {
  const job = readJob(id);
  const refuse = (reason: string) => ({ job: id, removed: false, reason });
  const found = panes(job);
  const { status: current } = jobStatus(job, found);
  if (current === 'running' || current === 'needs-you') return refuse(`the worker is ${current}; stop it first`);
  if (existsSync(job.worktree)) {
    const unsaved = () => {
      const changed = git(job.worktree, 'status', '--porcelain', '--untracked-files=all');
      if (changed) return `uncommitted changes in ${changed.split('\n').length} paths`;
      // Commits that no origin branch holds, as this clone last saw origin: a push updates that view.
      const unpushed = Number(git(job.worktree, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'));
      return unpushed ? `${unpushed} commits that no origin branch holds` : undefined;
    };
    // Checked before the panes close, so a refusal leaves the worker open, and again after, for a commit an idle worker made in between.
    const before = unsaved();
    if (before) return refuse(before);
    closePanes(job, found);
    const after = unsaved();
    if (after) return refuse(after);
  } else {
    closePanes(job, found);
  }
  const { freed, unread } = removeWithContainers(job.worktree, () => {
    if (existsSync(job.worktree)) git(job.repo, 'worktree', 'remove', job.worktree);
    else git(job.repo, 'worktree', 'prune');
  });
  if (unread) return refuse(unread);
  rmSync(join(jobsDir(), id), { recursive: true, force: true });
  return { job: id, removed: true, ...freed };
}

const [command, ...rest] = process.argv.slice(2);
try {
  const out = command === 'start' ? start(rest)
    : command === 'status' ? status(rest[0] ?? '')
    : command === 'stop' ? stop(rest[0] ?? '')
    : command === 'cleanup' ? cleanup(rest[0] ?? '')
    : (() => { throw new Error('usage: herdr.mts start|status|stop|cleanup'); })();
  console.log(JSON.stringify(out));
  if ('removed' in out && !out.removed) process.exitCode = 1;
} catch (e) {
  // Text from git, Herdr or the worker could steer the terminal: control characters go.
  console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
  process.exitCode = 2;
}
