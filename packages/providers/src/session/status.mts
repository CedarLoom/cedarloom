// The record of a plain job and what its status prints: whether it runs, its result, why it failed and the session it can be opened in.
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONTAINER_SANDBOXES } from '@cedarloom/contracts/sandbox';
import type { SessionLink, Status } from '@cedarloom/contracts/session';
import { agent } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import { requireProgram, running, startTime } from '@cedarloom/shared/lock';
import { othersInGroup, signalGroup } from '@cedarloom/shared/process-group';
import { quoted } from './pinned-env.mts';
import { readJob } from './process.mts';
import { srt } from '../sandbox/registry.mts';
import { endLeftovers, git, stateDir, transcriptTime } from './worker.mts';
import { readResult, RESULT, type Result } from './worker-files.mts';

// A worker's job names its agent, the sandbox it runs in and the account it runs on with its accounts provider, where it runs on one;
// a regenerate job runs regenerate.mts and no agent (script).
// app: the owner/repo a GitHub App's token was minted for at the start, which a continue mints for alone.
// given: the worktree is its caller's (start --worktree), which cleanup keeps: when the job took it (ISO), as the containers its worker
// started there are those created since.
// reads: the folders of earlier flow steps' outputs its worker reads (start --read), which continue gives it again.
// resume: the program and arguments that open the worker's session on its account, from its accounts provider's wrap at the start, with
// ANY_SESSION for the session's id.
export type Job = { job: string; pid: number; started: string; repo: string; worktree: string; gitDir: string; branch: string; given?: string } & ({ agent: Agent; sandbox: string; account?: string; accountsProvider?: string; resume?: string[]; app?: string; reads?: string[] } | { script: true });

// Stands for a session's id in a job's resume, in the form of one, as the start's wrap runs before the worker has a session.
export const ANY_SESSION = '00000000-0000-0000-0000-000000000000';

export const jobsDir = () => stateDir('session/plain');
// A job's temporary folder, the worker's TMPDIR: the usage scan finds the sessions of the external reviewers it starts there.
export const tempOf = (id: string) => join(jobsDir(), id, 'tmp');

// Whether output holds an Antigravity result event with a denied file read: its mode let the worker read no file, as agy's default
// mode does in a headless run.
export const deniedReads = (output: string) => output.split('\n').some((line) => {
  let v: { event?: unknown; result?: { denied_actions?: unknown } | null } | null;
  try { v = JSON.parse(line) as typeof v; } catch { return false; }
  const denied = v?.event === 'result' ? v.result?.denied_actions : undefined;
  return Array.isArray(denied) && denied.some((a) => (a as { action?: unknown } | null)?.action === 'read_file');
});

// The file in the job folder that run writes once the CLI's last run ended with the result file, before it waits out LINGER_MS.
export const GRACE = 'grace';

// The worker's own session id and shell command to open it, from output.jsonl as its agent reads it (session): null for an agent without
// one, a container worker whose session this machine's CLI cannot open, a regenerate job, a worker on an account whose job names no resume, or
// before the output names one.
function sessionOf(id: string, job: Job): SessionLink | null {
  if ('script' in job) return null;
  const { program, session } = agent(job.agent);
  if (!session || (!session.container && CONTAINER_SANDBOXES.includes(job.sandbox))) return null;
  let output = '';
  try {
    output = readFileSync(join(jobsDir(), id, 'output.jsonl'), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  const sid = session.id(output);
  if (sid === null) return null;
  const command = job.account === undefined ? [program, ...session.open(sid)].join(' ') : job.resume?.map((arg) => quoted(arg.replaceAll(ANY_SESSION, sid))).join(' ');
  return command === undefined ? null : { id: sid, open: `cd ${quoted(job.worktree)} && ${command}` };
}

// Ends the process group a runner killed alone left, with srt and the CLI in it: on Linux the namespace goes with it. Its id may be
// another's by now, so only a group with a process that names the job's settings file, as srt does, is the worker's. A bare job id would
// also match this call's own arguments, and ps rewrites what is not ASCII in the path before it.
function endGroup(id: string, pid: number) {
  if (startTime(pid, { excludeExited: true }) !== null || !othersInGroup(pid)) return;
  const listed = execFileSync(requireProgram('ps'), ['-A', '-ww', '-o', 'pgid=', '-o', 'command='], { env: { LC_ALL: 'C' }, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  if (!listed.split('\n').some((line) => line.trim().startsWith(`${pid} `) && line.includes(`${id}/srt.json`))) return;
  signalGroup(pid, 'SIGKILL');
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (const until = Date.now() + 5_000; othersInGroup(pid);) {
    if (Date.now() > until) throw new Error('it did not end in 5 seconds');
    Atomics.wait(wait, 0, 0, 100);
  }
}

// Ends what an ended job's worker left: under srt its sandbox's processes, then those that left its process group (endLeftovers). A
// container's end with it. Only once the job's runner ended.
export function endLeft(id: string, job: Job) {
  endSandbox(id, job);
  if (!('sandbox' in job && CONTAINER_SANDBOXES.includes(job.sandbox))) endLeftovers(join(jobsDir(), id), 'script' in job ? 'regenerate.log' : 'worker.log');
}

// Ends what an ended srt job's worker left, before its worktree is read or its end reported. The runner does so after each run of the CLI;
// this holds for one that was killed or could not. The group first, then what left it (SandboxProvider end). Throws an error marked
// mayRun where a process may still run.
function endSandbox(id: string, job: Job) {
  if (!('sandbox' in job) || job.sandbox !== 'srt') return;
  const dir = join(jobsDir(), id);
  // Written before each run: without it no sandbox ran for the job.
  if (!existsSync(join(dir, 'srt.json'))) return;
  try { endGroup(id, job.pid); } catch (e) { throw Object.assign(new Error(`srt: a process of the worker's group ${job.pid} may still run: ${(e as Error).message}`, { cause: e }), { mayRun: true }); }
  srt.end?.(dir);
}

// When the running worker's agent last put anything out: the last write of output.jsonl or, where later, of its transcripts, which a
// subagent writes too; null for neither.
function lastOutputOf(id: string, job: Job): string | null {
  if ('script' in job) return null;
  const output = statSync(join(jobsDir(), id, 'output.jsonl'), { throwIfNoEntry: false });
  return [transcriptTime(job.agent, job.worktree), output?.size ? output.mtime.toISOString() : null].filter((at) => at !== null).sort().at(-1) ?? null;
}

// A worker job's status names its session link, its sandbox and the repository it started from. A dry run ends nothing the worker left.
export function status(id: string, dryRun = false): Status {
  const job = readJob<Job>(jobsDir(), id);
  const out = statusOf(id, job, dryRun);
  const session = sessionOf(id, job);
  return 'script' in job ? { ...out, session: null } : { ...out, session, sandbox: job.sandbox, repo: job.repo };
}

function statusOf(id: string, job: Job, dryRun: boolean): Status {
  // A run that only waits for the processes its CLI left (endLingering) reports the result; cleanup and continue still refuse it.
  if (running(job) && !existsSync(join(jobsDir(), id, GRACE))) return { job: id, status: 'running', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, lastOutput: lastOutputOf(id, job) };
  // Its runner carries the job's temp folder too, so endLeft waits for its end.
  if (!dryRun) { if (running(job)) endSandbox(id, job); else endLeft(id, job); }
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
    const { limitOf, turns } = agent(job.agent);
    const runs = turns?.(output) ?? [];
    const limit = limitOf(output, at);
    if (limit) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: `the worker stopped at the ${job.agent} usage limit`, limit: { agent: job.agent, resetsAt: limit.resetsAt === null ? null : new Date(limit.resetsAt).toISOString() } };
    if (deniedReads(output)) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: 'refused start: the agent denied the worker its file reads, as its permission mode allows none in a headless run', refused: true };
    // Its last two runs, the first and run's one resume, each ended that way.
    const reason = runs.length > 1 && runs.at(-1)?.stopped && runs.at(-2)?.stopped ? 'the worker ended its turn while a subagent still ran, also after its one resume, and the session stopped the subagent' : `the worker ended without ${RESULT}`;
    return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason };
  }
  return { job: id, status: result.reason === null ? 'done' : 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result };
}
