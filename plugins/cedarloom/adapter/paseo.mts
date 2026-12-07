// The Paseo runtime adapter (docs/adapters/paseo.md): runs one Claude Code agent per job in a Paseo workspace, on a detached git
// worktree set up as the plain adapter does.
// Usage: node paseo.mts start --repo <path> --branch <name> [--base <name>] --brief-file <path> --permission-mode <mode> [--model <model>]
//   [--effort <level>] | status <job> | stop <job> | cleanup <job>
import { execFileSync } from 'node:child_process';
import { BRIEF, program, PROMPT, readJob, readResult, removeJob, RESULT, startJob, stateDir, writeBrief, writeJob, type Result } from './plain.mts';

type Job = { job: string; repo: string; worktree: string; branch: string; workspace: string; agent: string; paseoEnv: Record<string, string>; stopped?: true };
// The fields this adapter reads of `paseo agent inspect --json` (AgentInspect in Paseo's packages/cli/src/commands/agent/inspect.ts).
type Agent = { Status: string; Archived: boolean; PendingPermissions: unknown[] };

// The variables that pick the Paseo daemon (PASEO_HOST, else the home PASEO_HOME or ~/.paseo names): kept from start, so later calls
// reach the same daemon.
const PASEO_VARS = ['PASEO_HOME', 'PASEO_HOST', 'HOME'];
// Set inside a Paseo agent or terminal: they would make the worker a child of the caller's agent, archived with it, or put it in the
// caller's workspace.
const CALLER_VARS = ['PASEO_AGENT_ID', 'PASEO_WORKSPACE_ID'];
const jobsDir = () => stateDir('paseo-adapter');
// Text from git, Paseo or the worker could steer the terminal: control characters go.
const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

// One paseo call with --json: its parsed stdout. Paseo prints {"error": {code, message}} on stderr, after any progress lines, and exits 1;
// the code goes on the thrown error.
function paseo(paseoEnv: Record<string, string>, ...args: string[]): Record<string, unknown> {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !PASEO_VARS.includes(k) && !CALLER_VARS.includes(k))), ...paseoEnv };
  let out: string;
  try {
    out = execFileSync(program('paseo'), [...args, '--json'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? '').trim();
    let body: { code?: unknown; message?: unknown } | undefined;
    try { body = (JSON.parse(stderr.slice(Math.max(0, stderr.search(/^\{$/m)))) as { error?: typeof body }).error; } catch { body = undefined; }
    throw Object.assign(new Error(`paseo ${args.slice(0, 2).join(' ')}: ${String(body?.message ?? (stderr || (e as Error).message))}`), { code: body?.code });
  }
  return JSON.parse(out) as Record<string, unknown>;
}
const id = (printed: Record<string, unknown>, key: string) => {
  const value = printed[key];
  if (typeof value !== 'string' || !value) throw new Error(`paseo printed no ${key}`);
  return value;
};

function start(argv: string[]) {
  return startJob(argv, jobsDir(), [RESULT, BRIEF], ({ job, worktree, repo, branch, brief, values }) => {
    const { 'permission-mode': mode = '', model, effort } = values;
    // Paseo's Claude Code modes are plan, default, acceptEdits, auto and bypassPermissions; it refuses another.
    if (mode === 'dontAsk') throw new Error('Paseo runs Claude Code in no dontAsk mode: set workerPermissionMode to another mode');
    writeBrief(worktree, brief);
    const paseoEnv = Object.fromEntries(PASEO_VARS.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k] as string]])));
    // A workspace of its own for the folder git made: Paseo's own worktrees check out or make a named branch, and a worker needs a
    // detached one.
    const workspace = id(paseo(paseoEnv, 'workspace', 'create', '--isolation', 'local', '--path', worktree, '--title', branch), 'workspaceId');
    try {
      const run = paseo(paseoEnv, 'agent', 'run', '--no-wait', '--workspace', workspace, '--provider', 'claude', '--title', branch, '--mode', mode,
        ...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : ['--thinking', effort]), PROMPT);
      writeJob(jobsDir(), { job, repo, worktree, branch, workspace, agent: id(run, 'agentId'), paseoEnv } satisfies Job);
    } catch (e) {
      // Archiving the workspace archives its agent and leaves the folder, which Paseo did not make; startJob removes it.
      try {
        paseo(paseoEnv, 'workspace', 'archive', workspace);
      } catch (archive) {
        throw new Error(`${(e as Error).message}; archiving Paseo workspace ${workspace} failed too (${(archive as Error).message}): archive it in Paseo`);
      }
      throw e;
    }
  });
}

// null when Paseo no longer knows the agent.
function inspect(job: Job): Agent | null {
  try {
    return paseo(job.paseoEnv, 'agent', 'inspect', job.agent) as Agent;
  } catch (e) {
    if ((e as { code?: unknown }).code === 'AGENT_NOT_FOUND') return null;
    throw e;
  }
}
// An archived agent runs no more, nor a closed one: Paseo reports a stored agent as closed until it loads it again, after a restart.
const live = (agent: Agent | null): agent is Agent => agent !== null && !agent.Archived && agent.Status !== 'closed';

// Paseo's agent states (AGENT_LIFECYCLE_STATUSES): initializing, idle, running, error, closed; a permission request waits in
// PendingPermissions while the agent runs.
function jobStatus(job: Job, agent: Agent | null) {
  const out = (status: string, result: Result | null, reason?: string) => ({ job: job.job, status, worktree: job.worktree, branch: job.branch, result, ...(reason === undefined ? {} : { reason }) });
  // A fixed text, no request text: the watcher posts the reason publicly, and a tool's input can hold a secret.
  if (live(agent) && agent.PendingPermissions.length) return out('needs-you', null, 'the worker waits for a permission answer in Paseo');
  // initializing, and a state this adapter does not know, count as running.
  if (live(agent) && agent.Status !== 'idle' && agent.Status !== 'error') return out('running', null);
  let result: Result | null;
  try {
    result = readResult(job.worktree);
  } catch (e) {
    return out('failed', null, (e as Error).message);
  }
  if (result) return out(result.reason === null ? 'done' : 'failed', result);
  // An agent stays open after its turn: one idle without a result asked something or stopped early.
  if (live(agent)) return agent.Status === 'idle' ? out('needs-you', null, `the worker waits at its prompt without ${RESULT}`) : out('failed', null, `Paseo reports an error for the worker, which left no ${RESULT}`);
  return job.stopped ? out('stopped', null, `the worker was stopped without ${RESULT}`) : out('failed', null, `the worker ended without ${RESULT}`);
}

function status(jobId: string) {
  const job = readJob<Job>(jobsDir(), jobId);
  return jobStatus(job, inspect(job));
}

function stop(jobId: string) {
  const job = readJob<Job>(jobsDir(), jobId);
  const agent = inspect(job);
  if (!live(agent)) return { job: jobId, stopped: false, reason: 'the worker is not running' };
  // A worker that wrote its result keeps it: its session is archived, and it does not count as stopped.
  const ended = ['done', 'failed'].includes(jobStatus(job, agent).status);
  if (!ended) writeJob(jobsDir(), { ...job, stopped: true });
  // --force interrupts a running turn first; the archived agent keeps its history in Paseo.
  paseo(job.paseoEnv, 'agent', 'archive', job.agent, '--force');
  return ended ? { job: jobId, stopped: false, reason: 'the worker had ended; its session is archived' } : { job: jobId, stopped: true };
}

function cleanup(jobId: string) {
  const job = readJob<Job>(jobsDir(), jobId);
  const agent = inspect(job);
  const { status: now } = jobStatus(job, agent);
  if (now === 'running' || now === 'needs-you') return { job: jobId, removed: false, reason: `the worker is ${now}; stop it first` };
  // Archived before git counts the worktree, so no turn sent to the open agent writes in it after; without --force, Paseo refuses an
  // agent that started a turn since.
  if (live(agent)) paseo(job.paseoEnv, 'agent', 'archive', job.agent);
  const removed = removeJob(jobsDir(), jobId, job);
  if (!removed.removed) return removed;
  // After git removed the worktree, so Paseo's archive finds no folder to remove.
  try {
    paseo(job.paseoEnv, 'workspace', 'archive', job.workspace);
  } catch (e) {
    console.error(plain(`the worktree is removed; archiving Paseo workspace ${job.workspace} failed: ${(e as Error).message}`));
  }
  return removed;
}

const [command, ...rest] = process.argv.slice(2);
try {
  const out = command === 'start' ? start(rest)
    : command === 'status' ? status(rest[0] ?? '')
    : command === 'stop' ? stop(rest[0] ?? '')
    : command === 'cleanup' ? cleanup(rest[0] ?? '')
    : (() => { throw new Error('usage: paseo.mts start|status|stop|cleanup'); })();
  console.log(JSON.stringify(out));
  if ('removed' in out && !out.removed) process.exitCode = 1;
} catch (e) {
  console.error(plain(String((e as Error).message)));
  process.exitCode = 2;
}
