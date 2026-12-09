// The T3 Code runtime adapter (docs/runtime-adapters.md): runs one CedarLoom worker per job as a T3 Code thread in a worktree T3 Code creates.
// Usage: node t3code.mts start --repo <path> --branch <name> [--base <name>] --brief-file <path> --host <host> [--permission-mode <mode>] [--model <model>] [--effort <level>] | status <job> | stop <job> | cleanup <job>
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { devNull, homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { prompt, workerOf } from './hosts.mts';
import { removeWithContainers } from './plain.mts';

// worktree is empty and t3Branch null until T3 Code reports them.
type Job = { job: string; thread: string; repo: string; worktree: string; branch: string; t3Branch: string | null };
type Result = { pr: string | null; summary: string | null; followUps: string[]; parked: string[]; question: string | null; reason: string | null };
// The fields of `t3 thread show --json` this adapter reads (OrchestratorMcpThreadDetail in T3 Code's packages/contracts/src/orchestratorMcp.ts).
type Thread = { status: string; worktreePath?: string | null; branch?: string | null; pendingRequestCount: number };
type Show = { thread: Thread; error: string | null };

const RESULT = '.cedarloom/result.json';
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The thread states with no run left (TERMINAL_RUN_STATUSES in T3 Code's apps/server/src/cli/thread.ts, and idle). Any other state, one a later T3 Code adds included, counts as running,
// so cleanup never removes a live worktree. T3 Code reports background work that will wake the thread again as waiting.
const ENDED = new Set(['idle', 'completed', 'failed', 'cancelled', 'interrupted', 'rolled_back']);
// T3 Code's checkpoint refs of a thread's root scope (CheckpointService.ts and IdAllocator.ts in T3 Code): the ref store is the repository's, shared by its worktrees.
const checkpointRefs = (thread: string) => {
  const scope = `checkpoint-scope:thread:${encodeURIComponent(thread)}:name:root`;
  return `refs/t3/orchestration-v2/checkpoints/${Buffer.from(createHash('sha256').update(scope).digest('hex').slice(0, 32)).toString('base64url')}/`;
};
// The XDG spec ignores a relative XDG_STATE_HOME.
const STATE = process.env['XDG_STATE_HOME'];
const jobsDir = () => join(STATE && isAbsolute(STATE) ? STATE : join(homedir(), '.local', 'state'), 'cedarloom', 't3code-adapter');

// A program from an absolute folder of PATH, never by its bare name: Windows looks in the working folder, a project, first.
const program = (name: string) => {
  const found = (process.env['PATH'] ?? '').split(delimiter).filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, process.platform === 'win32' ? `${name}.exe` : name))
    .find((path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};

// The caller's GIT_* variables would point git at another repository; inside a git hook its -c settings go too. Git fails instead of asking.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
const childEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' };
};
// No shell; two minutes (or timeout), then SIGKILL, so a hung child does not hold the caller.
// input: a file descriptor for stdin, or text.
const run = (cwd: string, file: string, args: string[], input?: number | string, timeout = 120_000) =>
  execFileSync(file, args, { cwd, env: childEnv(), encoding: 'utf8', stdio: [typeof input === 'number' ? input : 'pipe', 'pipe', 'pipe'], input: typeof input === 'string' ? input : '', maxBuffer: 64 << 20, timeout, killSignal: 'SIGKILL', windowsHide: true });

// The worker shares the repository's git config: no hook, fsmonitor, replace ref or lazy fetch it configured runs here.
// core.hooksPath does not reach a hook that git config defines (git 2.54), so each hook.<name> is turned off as well.
const PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
// Settings of the repository's own config that run a command or send a fetch elsewhere: a worker can write them, and git here runs outside its sandbox.
// An origin URL of the form <transport>::<address>, or with a scheme git has no transport of its own for, makes fetch run git-remote-<transport> (transport_get in git's transport.c).
const HELPER = /^(?:[a-z][a-z0-9+.-]*::|(?!(?:https?|ftps?|ssh|git|file|git\+ssh|ssh\+git):\/\/)[a-z][a-z0-9+.-]*:\/\/)/i;
const RUNS_COMMAND = /^(filter\..*\.(clean|smudge|process)|diff\.external|diff\..*\.(textconv|command)|url\..*\.(insteadof|pushinsteadof)|remote\..*\.(uploadpack|receivepack|proxy|vcs)|protocol\..*allow|core\.(sshcommand|gitproxy|pager|askpass|alternaterefscommand)|credential\..*|include(if)?\..*)$/is;
const gitWith = (input: string, dir: string, ...args: string[]) => {
  const base = ['--no-replace-objects', '-C', dir, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never'];
  const gitFile = program('git');
  // -z prints the scope, then the key, a line break and the value of each setting.
  const listed = run(dir, gitFile, [...base, 'config', '--show-scope', '-z', '--list']).split('\0');
  const settings = listed.flatMap((entry, i) => {
    const cut = entry.indexOf('\n');
    return i % 2 ? [{ scope: listed[i - 1] ?? '', key: cut < 0 ? entry : entry.slice(0, cut), value: cut < 0 ? '' : entry.slice(cut + 1) }] : [];
  });
  const keys = settings.map(({ key }) => key);
  if (keys.some((key) => PROMISOR.test(key))) throw new Error('git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command');
  const own = settings.find(({ scope, key }) => (scope === 'local' || scope === 'worktree') && RUNS_COMMAND.test(key));
  // Only the section and the name: a subsection can hold a URL with a token in it.
  if (own) throw new Error(`the repository's git config sets ${own.key.replace(/^([^.]+)\..+\.([^.]+)$/s, '$1.*.$2')}, which can run a command; remove it to go on`);
  if (settings.some(({ key, value }) => key === 'remote.origin.url' && HELPER.test(value))) throw new Error('remote.origin.url names a remote helper, which git runs as a command');
  const hooks = [...new Set(keys.map((key) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== undefined))];
  // -c splits at the first =, so such a name could not be turned off.
  if (hooks.some((name) => name.includes('='))) throw new Error('git config defines a hook whose name holds =, which -c cannot turn off');
  return run(dir, gitFile, [...base, ...hooks.flatMap((name) => ['-c', `hook.${name}.enabled=false`]), ...args], input).trim();
};
const git = (dir: string, ...args: string[]) => gitWith('', dir, ...args);

const t3 = (cwd: string, args: string[], input?: number | string, timeout?: number) => JSON.parse(run(cwd, program('t3'), args, input, timeout)) as unknown;
const show = (job: Job, timeout?: number) => t3(job.repo, ['thread', 'show', job.thread, '--messages', '0', '--json'], undefined, timeout) as Show;

const readJob = (id: string): Job => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(jobsDir(), id, 'job.json'), 'utf8')) as Job;
};
const writeJob = (job: Job) => {
  const dir = join(jobsDir(), job.job);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'job.json.tmp'), `${JSON.stringify(job, null, 2)}\n`);
  renameSync(join(dir, 'job.json.tmp'), join(dir, 'job.json'));
};
// The worktree start recorded, or the one T3 Code reported since, for a start that gave up waiting for it.
const worktreeOf = (job: Job, { thread }: Show) => job.worktree || (isAbsolute(thread.worktreePath ?? '') ? thread.worktreePath as string : '');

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
    const parked = r['parked'] ?? [];
    if (!Array.isArray(parked) || parked.some((f) => typeof f !== 'string')) throw new Error(`${RESULT}: parked is no list of strings`);
    return { pr: text('pr'), summary: text('summary'), followUps: followUps as string[], parked: parked as string[], question: text('question'), reason: text('reason') };
  } finally {
    closeSync(fd);
  }
}

// needs-you: a question or an approval waits in T3 Code, which only a person there answers; the run is still live.
const state = ({ thread }: Show) => thread.pendingRequestCount > 0 ? 'needs-you' : ENDED.has(thread.status) ? 'ended' : 'running';
// A thread that ended without a result: stopped when a person stopped or rolled back its run; failed when the run failed;
// otherwise the agent went idle without finishing, which a person in T3 Code takes up.
const WITHOUT_RESULT: Record<string, string> = { cancelled: 'stopped', interrupted: 'stopped', rolled_back: 'stopped', failed: 'failed' };

function start(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { repo: { type: 'string' }, branch: { type: 'string' }, base: { type: 'string' }, 'brief-file': { type: 'string' }, host: { type: 'string' }, 'permission-mode': { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' } }, strict: true });
  const { repo, branch, base, 'brief-file': briefFile } = values;
  if (!repo || !isAbsolute(repo)) throw new Error('usage: --repo must be an absolute path');
  if (!branch || !briefFile) throw new Error('usage: --branch and --brief-file are required');
  const { host, mode, model, effort } = workerOf(values);
  // T3 Code's Claude models are full model ids, not the aliases a role names: a Claude worker runs on the project's default provider
  // and model. Codex and Antigravity name their default provider instance, whose id is the driver kind and the host's name
  // (defaultInstanceIdForDriver in T3 Code's packages/contracts), and reasoningEffort is Codex's effort option.
  if (host === 'claude' && (model !== undefined || effort !== undefined)) console.error(`--model and --effort are ignored for claude: the T3 Code project's own model and effort apply`);
  if (host !== 'claude' && model === undefined) throw new Error(`usage: --model is required for ${host}: T3 Code takes a provider only with its model`);
  const selection = host === 'claude' ? [] : ['--provider', host, '--model', model as string, ...(effort === undefined ? [] : ['--option', `reasoningEffort=${effort}`])];
  // A thread starts in its project's default permission mode, which the t3 command cannot change.
  if (mode !== undefined) console.error(`--permission-mode ${mode} is ignored: the T3 Code project's own permission mode applies`);
  // check-ref-format refuses a name that starts with "-", so no name below becomes an option.
  for (const name of [branch, base]) if (name !== undefined) git(repo, 'check-ref-format', '--branch', name);
  // An existing branch starts at its remote head; a new one at its base's. The worker pushes HEAD:refs/heads/<branch> either way.
  const from = base ?? branch;
  program('t3');
  // The brief goes in on stdin, so no text of it is read as an option; opened before git, so a missing file starts nothing.
  const brief = openSync(briefFile, 'r');
  try {
    // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
    git(repo, 'fetch', '--quiet', '--no-recurse-submodules', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);
    // Keeps the result file out of the worker's commits; info/exclude is shared by every worktree of the repository.
    const exclude = resolve(repo, git(repo, 'rev-parse', '--git-path', 'info/exclude'));
    let excluded = '';
    // The worker shares this git directory: a FIFO in its place must not make the read wait, nor a link make the append follow it.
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
    if (!excluded.split(/\r?\n/).includes(`/${RESULT}`)) {
      mkdirSync(dirname(exclude), { recursive: true });
      const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        appendFileSync(fd, `${excluded && !excluded.endsWith('\n') ? '\n' : ''}/${RESULT}\n`);
      } finally {
        closeSync(fd);
      }
    }
    // T3 Code makes no detached worktree, and refuses a --branch that exists locally, as the branch of an earlier worker on it does:
    // without --branch it checks out a new throwaway branch (t3/<id>) at origin/<from>, which stands in for the detached HEAD.
    // The job folder is made before the launch, so a launched thread always gets its record.
    mkdirSync(jobsDir(), { recursive: true });
    const launched = t3(repo, ['thread', 'start', repo, '-', '--worktree', `origin/${from}`, ...selection, '--json'], prompt(host, readFileSync(brief, 'utf8'))) as { threadId?: unknown };
    if (typeof launched.threadId !== 'string' || !launched.threadId) throw new Error('t3 thread start printed no thread id');
    // Recorded at once, so status, stop and cleanup reach the thread even when the wait below fails.
    const job: Job = { job: randomUUID(), thread: launched.threadId, repo, worktree: '', branch, t3Branch: null };
    const failed = (why: string) => new Error(`T3 Code thread ${job.thread} (job ${job.job}) ${why}`);
    try {
      writeJob(job);
    } catch (e) {
      throw new Error(`T3 Code thread ${job.thread} started, but its job could not be recorded: ${(e as Error).message}`);
    }
    // T3 Code adds the worktree after the launch returns and reports its path once the checkout is done. The wait ends 100 seconds after
    // this process started (performance.now counts from there), inside the watcher's two-minute limit on a start: past it, start returns
    // the job without its worktree, which status reports once T3 Code does.
    const wait = new Int32Array(new SharedArrayBuffer(4));
    const deadline = 100_000;
    while (!job.worktree && performance.now() < deadline) {
      let shown: Show;
      try {
        shown = show(job, Math.max(1, Math.ceil(deadline - performance.now())));
      } catch (e) {
        // A read the deadline cut short ends the wait, as a read with no worktree would.
        if (performance.now() >= deadline) break;
        throw failed(`could not be read: ${(e as Error).message}`);
      }
      job.worktree = worktreeOf(job, shown);
      job.t3Branch = shown.thread.branch ?? null;
      if (!job.worktree && state(shown) === 'ended') throw failed(`ended before its worktree was ready${shown.error ? `: ${shown.error}` : ''}`);
      if (!job.worktree) Atomics.wait(wait, 0, 0, 1000);
    }
    if (!job.worktree) console.error(`T3 Code thread ${job.thread} reported no worktree yet: status reports it once T3 Code does`);
    writeJob(job);
    return { job: job.job, worktree: job.worktree, branch };
  } finally {
    closeSync(brief);
  }
}

function status(id: string) {
  const job = readJob(id);
  const shown = show(job);
  const now = state(shown);
  const worktree = worktreeOf(job, shown);
  if (now !== 'ended') return { job: id, status: now, worktree, branch: job.branch, result: null };
  // A thread that ended without a result (a crash, a stop, a restart) failed; T3 Code's error of its last run says why.
  let result: Result | null;
  try {
    result = worktree ? readResult(worktree) : null;
  } catch (e) {
    return { job: id, status: 'failed', worktree, branch: job.branch, result: null, reason: (e as Error).message };
  }
  if (!result) {
    const ended = WITHOUT_RESULT[shown.thread.status] ?? 'needs-you';
    return { job: id, status: ended, worktree, branch: job.branch, result: null, ...(ended === 'failed' ? { reason: `the worker ended without ${RESULT} (T3 Code: ${shown.thread.status}${shown.error ? `, ${shown.error}` : ''})` } : {}) };
  }
  return { job: id, status: result.reason === null ? 'done' : 'failed', worktree, branch: job.branch, result };
}

// The t3 CLI has no command that stops a thread (thread: start, send, show, list); T3 Code's Stop button and the MCP tool t3_thread_interrupt do.
function stop(id: string) {
  const job = readJob(id);
  if (state(show(job)) === 'ended') return { job: id, stopped: false, reason: 'the worker is not running' };
  throw new Error(`the t3 CLI cannot stop a thread: press Stop on thread ${job.thread} in T3 Code`);
}

function cleanup(id: string) {
  const job = readJob(id);
  const refuse = (reason: string) => ({ job: id, removed: false, reason });
  const shown = show(job);
  const now = state(shown);
  if (now !== 'ended') return refuse(now === 'needs-you' ? 'the worker waits for an answer in T3 Code; answer or stop it first' : 'the worker is running; stop it first');
  const worktree = worktreeOf(job, shown);
  if (worktree && existsSync(worktree)) {
    const changed = git(worktree, 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none');
    if (changed) return refuse(`uncommitted changes in ${changed.split('\n').length} paths`);
    // Commits that no origin branch holds, as this clone last saw origin: a push updates that view. T3 Code checks submodules out too.
    const unpushed = Number(git(worktree, 'rev-list', '--count', 'HEAD', '--not', '--remotes=origin'));
    if (unpushed) return refuse(`${unpushed} commits that no origin branch holds`);
    const inSubmodules = git(worktree, 'submodule', 'foreach', '--quiet', '--recursive', 'git rev-list --count HEAD --branches --not --remotes=origin').split('\n').reduce((sum, n) => sum + Number(n), 0);
    // A submodule's git directory goes with the worktree, so its other local branches count too.
    if (inSubmodules) return refuse(`${inSubmodules} commits in submodules that their origin does not hold`);
    // A message sent since the first check can resume the thread in this worktree: it is checked again right before the removal.
    if (state(show(job)) !== 'ended') return refuse('the worker resumed; stop it first');
  }
  const remove = () => {
    if (worktree && existsSync(worktree)) {
      // Checked once more after the containers went, as that can take a while: --force would remove what a resumed thread writes.
      if (state(show(job)) !== 'ended') throw new Error('the worker resumed; stop it first');
      // --force only for the submodules git refuses to remove otherwise: the checks above found the worktree clean.
      git(job.repo, 'worktree', 'remove', '--force', worktree);
    } else {
      git(job.repo, 'worktree', 'prune');
    }
  };
  // A worktree T3 Code never reported has no containers to find.
  let freed = {};
  if (worktree) {
    const removed = removeWithContainers(worktree, remove);
    if (removed.unread) return refuse(removed.unread);
    freed = removed.freed;
  } else {
    remove();
  }
  // T3 Code's throwaway branch, under the name start saw or the one T3 Code gave it since. T3 Code sets no upstream on it, so a branch
  // with one is someone's own and stays, as do the CedarLoom branch and a branch whose commits origin lacks. branch -D refuses one checked out elsewhere.
  for (const name of new Set([job.t3Branch, shown.thread.branch ?? null])) {
    if (!name || name === job.branch) continue;
    // for-each-ref also lists refs below the name, so the exact name is picked out.
    const ref = git(job.repo, 'for-each-ref', '--format=%(refname)%00%(upstream)', `refs/heads/${name}`).split('\n').find((line) => line.startsWith(`refs/heads/${name}\0`));
    if (ref !== `refs/heads/${name}\0`) continue;
    if (Number(git(job.repo, 'rev-list', '--count', `refs/heads/${name}`, '--not', '--remotes=origin')) !== 0) continue;
    // A branch checked out in another worktree stays; the refs and the job state still go.
    try { git(job.repo, 'branch', '-D', '--', name); } catch { /* kept */ }
  }
  // One transaction; --no-deref deletes a symbolic ref itself, never its target.
  const refs = git(job.repo, 'for-each-ref', '--format=%(refname)', checkpointRefs(job.thread));
  if (refs) gitWith(refs.split('\n').map((ref) => `delete ${ref}\n`).join(''), job.repo, 'update-ref', '--no-deref', '--stdin');
  rmSync(join(jobsDir(), id), { recursive: true, force: true });
  return { job: id, removed: true, ...freed };
}

const [command, ...rest] = process.argv.slice(2);
try {
  const out = command === 'start' ? start(rest)
    : command === 'status' ? status(rest[0] ?? '')
    : command === 'stop' ? stop(rest[0] ?? '')
    : command === 'cleanup' ? cleanup(rest[0] ?? '')
    : (() => { throw new Error('usage: t3code.mts start|status|stop|cleanup'); })();
  // Text from T3 Code or the worker could steer the terminal: JSON escapes for the characters JSON.stringify leaves raw.
  console.log(JSON.stringify(out).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => c.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')));
  if ('removed' in out && !out.removed) process.exitCode = 1;
} catch (e) {
  // Text from git or T3 Code could steer the terminal: control characters go.
  console.error(String((e as Error).message).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
  process.exitCode = 2;
}
