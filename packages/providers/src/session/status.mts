// The record of a plain job and what its status prints: whether it runs, its result, why it failed and the session it can be opened in.
import { closeSync, existsSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTAINER_SANDBOXES } from '@cedarloom/contracts/sandbox';
import type { SessionLink, Status } from '@cedarloom/contracts/session';
import { agent } from '@cedarloom/hosts/agent/contract';
import type { Agent } from '@cedarloom/hosts/registry';
import { running } from '@cedarloom/shared/lock';
import { CSWAP_ACCOUNT } from '../accounts/cswap.mts';
import { quoted } from './pinned-env.mts';
import { JOB_ID, readJob } from './process.mts';
import { git, stateDir } from './worker.mts';
import { readResult, RESULT, type Result } from './worker-files.mts';

// A worker's job names its agent, the sandbox it runs in and the account it runs on with its accounts provider, where it runs on one;
// a regenerate job runs regenerate.mts and no agent (script).
// app: the owner/repo a GitHub App's token was minted for at the start, which a continue mints for alone.
// given: the worktree is its caller's (start --worktree), which cleanup keeps: when the job took it (ISO), as the containers its worker
// started there are those created since.
// reads: the folders of earlier flow steps' outputs its worker reads (start --read), which continue gives it again.
export type Job = { job: string; pid: number; started: string; repo: string; worktree: string; gitDir: string; branch: string; given?: string } & ({ agent: Agent; sandbox: string; account?: string; accountsProvider?: string; app?: string; reads?: string[] } | { script: true });
// An OpenCode session id as a shell word may hold it.
const OPENCODE_SESSION = /^ses_[A-Za-z0-9]{1,64}$/;

export const jobsDir = () => stateDir('session/plain');
// A job's temporary folder, the worker's TMPDIR: the usage scan finds the sessions of the external reviewers it starts there.
export const tempOf = (id: string) => join(jobsDir(), id, 'tmp');

// One entry per Claude Code run in output (the job's output.jsonl), from its result object: its session id (null when it names none or
// no UUID),
// and whether the run ended its turn while a subagent still ran, which the session then stopped (subagent_stats).
type ResultObject = { type?: unknown; session_id?: unknown; subagent_stats?: { killed?: { system?: unknown } } } | null;
export const runsOf = (output: string) => output.split('\n').flatMap((line) => {
  let v: ResultObject;
  try { v = JSON.parse(line) as ResultObject; } catch { return []; }
  if (v?.type !== 'result') return [];
  // Only a session id of Claude Code's form reaches --resume: the worker's output names it.
  return [{ session: typeof v.session_id === 'string' && JOB_ID.test(v.session_id) ? v.session_id : null, stopped: Number(v.subagent_stats?.killed?.system) > 0 }];
});

// Whether output holds an Antigravity result object with a denied file read: its mode let the worker read no file, as agy's default
// mode does in a headless run.
const deniedReads = (output: string) => output.split('\n').some((line) => {
  let v: { denied_actions?: unknown } | null;
  try { v = JSON.parse(line) as { denied_actions?: unknown } | null; } catch { return false; }
  return Array.isArray(v?.denied_actions) && v.denied_actions.some((a) => (a as { action?: unknown } | null)?.action === 'read_file');
});

// The file in the job folder that run writes once the CLI's last run ended with the result file, before it waits out LINGER_MS.
export const GRACE = 'grace';

// The worker's own session id and shell command to open it, from output.jsonl: Claude Code's session_id from its result object,
// Codex's thread_id from its thread.started event, OpenCode's sessionID from its first event, null for Antigravity, regenerate jobs,
// or before the output names one. A Codex worker in a container keeps its session and key in the container's CODEX_HOME, which the
// host's Codex cannot resume: null.
function sessionOf(id: string, job: Job): SessionLink | null {
  if ('script' in job || job.agent === 'antigravity' || (job.agent === 'codex' && CONTAINER_SANDBOXES.includes(job.sandbox))) return null;
  let output = '';
  try {
    output = readFileSync(join(jobsDir(), id, 'output.jsonl'), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  if (job.agent === 'claude') {
    const sid = runsOf(output).findLast((r) => r.session !== null)?.session ?? null;
    // shortcut: a job on an extension's account gets no link, as its wrap runs extension code on each status; give it one once its
    // owner asks to open such a session from the app.
    if (job.accountsProvider?.includes('/')) return null;
    const acc = typeof job.account === 'string' && CSWAP_ACCOUNT.test(job.account) ? job.account : undefined;
    return sid ? { id: sid, open: `cd ${quoted(job.worktree)} && ${acc ? `cswap run ${acc} -- --resume ${sid}` : `claude --resume ${sid}`}` } : null;
  }
  if (job.agent === 'codex') {
    for (const line of output.split('\n')) {
      let v: { type?: unknown; thread_id?: unknown } | null;
      try { v = JSON.parse(line) as { type?: unknown; thread_id?: unknown } | null; } catch { continue; }
      if (v?.type === 'thread.started' && typeof v.thread_id === 'string' && JOB_ID.test(v.thread_id)) {
        return { id: v.thread_id, open: `cd ${quoted(job.worktree)} && codex resume ${v.thread_id}` };
      }
    }
    return null;
  }
  for (const line of output.split('\n')) {
    let v: { sessionID?: unknown } | null;
    try { v = JSON.parse(line) as { sessionID?: unknown } | null; } catch { continue; }
    if (typeof v?.sessionID === 'string' && OPENCODE_SESSION.test(v.sessionID)) {
      return { id: v.sessionID, open: `cd ${quoted(job.worktree)} && opencode --session ${v.sessionID}` };
    }
  }
  return null;
}

// A worker job's status names its session link, its sandbox and the repository it started from.
export function status(id: string): Status {
  const job = readJob<Job>(jobsDir(), id);
  const out = statusOf(id, job);
  const session = sessionOf(id, job);
  return 'script' in job ? { ...out, session: null } : { ...out, session, sandbox: job.sandbox, repo: job.repo };
}

function statusOf(id: string, job: Job): Status {
  // A run that only waits for the processes its CLI left (endLingering) reports the result; cleanup and continue still refuse it.
  if (running(job) && !existsSync(join(jobsDir(), id, GRACE))) return { job: id, status: 'running', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null };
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
    const runs = runsOf(output);
    const limit = agent(job.agent).limitOf(output, at);
    if (limit) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: `the worker stopped at the ${job.agent} usage limit`, limit: { agent: job.agent, resetsAt: limit.resetsAt === null ? null : new Date(limit.resetsAt).toISOString() } };
    if (deniedReads(output)) return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason: 'refused start: the agent denied the worker its file reads, as its permission mode allows none in a headless run', refused: true };
    // Its last two runs, the first and run's one resume, each ended that way.
    const reason = runs.length > 1 && runs.at(-1)?.stopped && runs.at(-2)?.stopped ? 'the worker ended its turn while a subagent still ran, also after its one resume, and the session stopped the subagent' : `the worker ended without ${RESULT}`;
    return { job: id, status: 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result: null, reason };
  }
  return { job: id, status: result.reason === null ? 'done' : 'failed', worktree: job.worktree, temp: tempOf(id), branch: job.branch, result };
}
