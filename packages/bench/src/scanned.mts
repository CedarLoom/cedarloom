// A bench session on a host whose output names a turn's tokens only when it ends: the usage scan reads them from the session files the
// agent writes as it works.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runGroup } from '@cedarloom/shared/process-group';
import { agent } from '@cedarloom/hosts/agent/contract';
import type { Agent, Worker } from '@cedarloom/hosts/registry';
import { telemetryArgs, telemetryVars } from '@cedarloom/providers/session/otel';
import { MODEL_ID, spent, type Tokens } from '@cedarloom/watcher/bench-lines';
import { requireProgram } from '@cedarloom/shared/lock';
import { type BenchHost, type Doc, type Env, said, type Session, type SessionRun, sumOf, usageOf } from './session.mts';
import { isObject } from '@cedarloom/shared/is-object';

const SCAN = fileURLToPath(new URL('../../monitor/src/scan.mts', import.meta.url));

// How often a run reads its tokens: at its end alone would be too late for the cap.
const SCAN_MS = 30_000;
const execFileAsync = promisify(execFile);

// The usage and token rows of the usage scan's JSON over args, and with --by its groups, in env; throws where it fails.
export async function scanRows(args: string[], env: Env): Promise<{ usage: Doc[]; tokens: Doc[]; groups: Doc[] }> {
  const report = JSON.parse((await execFileAsync(process.execPath, [SCAN, '--json', ...args], { env, maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true })).stdout) as Doc;
  const rows = (kind: string) => { const list = report[kind]; if (!Array.isArray(list)) throw new Error(`the usage scan gave no ${kind}`); return list.filter(isObject); };
  return { usage: rows('usage'), tokens: rows('tokens'), groups: args.includes('--by') ? rows('groups') : [] };
}

// The tokens of a's sessions in clone since since and the models of their own responses, as the usage scan reads them; else why they are
// unread: the scan failed or found no session.
async function tokensOf(a: Agent, clone: string, since: string, env: Env): Promise<{ tokens: Tokens; models: string[] } | string> {
  let rows: Doc[];
  try { rows = (await scanRows(['--since', since, '--agent', a, '--worktree', clone], env)).tokens; } catch (e) { return `the usage scan: ${said(e)}`; }
  if (!rows.length) return 'the usage scan found no session of the run';
  const tokens = rows.map(usageOf).reduce(sumOf, usageOf({}));
  // shortcut: the scan marks no Antigravity subagent, so one on another model is listed too; drop it once the scan marks them.
  const models = rows.flatMap((r) => (r['subagent'] !== true && typeof r['model'] === 'string' && MODEL_ID.test(r['model']) ? [r['model']] : []));
  return { tokens, models: [...new Set(models)] };
}

// Runs worker w on prompt in the run's working folder, with the print arguments the plain provider gives it, and reads its tokens
// with the usage scan every SCAN_MS and once at its end. Past cap, after timeoutMs, when stop is called, or once it ends, its process group is
// killed. error: its usage limit, an exit other than 0, or tokens the scan could not read.
async function session(w: Worker, prompt: string, { cwd, env, cap, timeoutMs, onStop }: SessionRun): Promise<Session> {
  // The scan matches a session by the working folder its agent records, the resolved path.
  const clone = realpathSync(cwd);
  const since = new Date().toISOString();
  const { child, kill, ended } = runGroup(requireProgram(agent(w.agent).program), [...telemetryArgs(w.agent), ...agent(w.agent).args(w, 'print', prompt)], { cwd: clone, env: { ...env, ...telemetryVars(w.agent, env) }, stdio: ['ignore', 'pipe', 'ignore'], timeoutMs });
  // The end of its output, where its last events name a usage limit.
  let output = '', capped = false, timedOut = false, stopped = false, busy = false;
  let read: Awaited<ReturnType<typeof tokensOf>> = 'the usage scan found no session of the run';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => { output = (output + chunk).slice(-(1 << 20)); });
  onStop(() => { stopped = true; kill(); });
  const poll = setInterval(() => {
    if (busy) return;
    busy = true;
    void tokensOf(w.agent, clone, since, env).then((r) => {
      busy = false;
      if (typeof r === 'string') return;
      read = r;
      if (!capped && spent(r.tokens) > cap) { capped = true; kill(); }
    });
  }, SCAN_MS);
  const result = await ended;
  timedOut = result.timedOut;
  const end = result.error?.message ?? result.signal ?? `exit ${result.code}`;
  clearInterval(poll);
  // An interrupted run records nothing, so it reads no more.
  const last = stopped ? read : await tokensOf(w.agent, clone, since, env);
  if (typeof last !== 'string' || typeof read === 'string') read = last;
  const tokens = typeof read === 'string' ? usageOf({}) : read.tokens, idle = spent(tokens) === 0;
  if (!capped && spent(tokens) > cap) capped = true;
  const limited = agent(w.agent).limitOf(output, Date.now()) !== null;
  const error = stopped ? 'interrupted' : limited ? `${w.agent} hit its usage limit` : capped || timedOut ? null : end !== 'exit 0' ? `${agent(w.agent).program} ended: ${end}` : typeof read === 'string' ? `its tokens are unread: ${read}` : null;
  const models = typeof read === 'string' ? [] : read.models;
  // The scan names no account of a Codex or Antigravity session.
  // shortcut: no refused call or question and no tool calls of a Codex or Antigravity run are read, as their output format is not parsed here; add them when it is.
  // shortcut: a signed-out Codex or Antigravity worker is not told apart; it uses no token, as any worker that never began, so its run
  // counts for no configuration, but the suite goes on with the agent; add a halt once its output is known.
  return { tokens, account: null, capped, timedOut, error, halt: !stopped && limited, calls: '', transcript: output, models, ...(!stopped && !limited && !capped && !timedOut && idle && error !== null ? { unmeasured: true as const } : {}), refused: null, asked: null };
}

export const scanned = (facts: Pick<BenchHost, 'needsEffort'> = {}): BenchHost => ({ session, scanned: true, ...facts });
