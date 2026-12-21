// Model-server routing for the watcher (docs/providers/models.md#model-servers): a routine job whose level lists an `opencode`
// candidate `<server>/<model>` runs as a local OpenCode worker against that model server, which serves the model alone. A server is
// the built-in Colab model server (colab, docs/providers/colab.md) or an extension's model server the user config's modelServers names
// by its OpenCode provider id.
// - Planning (`planRoutine`) checks eligibility with no side effect: no server starts while a job is only being admitted.
// - Provisioning (`provisionRoutine`) runs right before a start: a server that answers takes the job, a starting one holds it, and
//   a start that failed sends routine jobs to the level's other models for SERVER_COOLDOWN_MS.
// - One routine job uses a server at a time; a server stops on the first poll with no routine job running on it or waiting for it.
// - Hard guard: elevated and critical jobs (and Claude-only, fix, retry, judge, continued and capped roles) never run on a model server.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Risk } from '../core/flow.mts';
import { running as alive, startTime } from '../core/lock.mts';
import { escaped, watcherEnv } from '../core/policy.mts';
import type { Agent } from '../providers/agent/contract.mts';
import { COLAB_SERVER, colabFolder } from '../providers/model/registry.mts';
import { exec, message } from './common.mts';

export const COLAB = 'colab';
export const SERVER_COOLDOWN_MS = 30 * 60_000;
// An extension's server that still answers starting this long after its up gives up the start, as the Colab server's own start does.
export const START_MS = 60 * 60_000;
const BRIDGE = fileURLToPath(new URL('../extensions/model.mts', import.meta.url));

export type AnyCandidate = { agent: Agent; model: string; effort?: string };
// The user config's modelServers: an extension's model server, <extension id>/<provider>, by OpenCode provider id.
export type Servers = Readonly<Record<string, string>>;

export type ServerPool = {
  // Up or starting, so the first idle poll stops it.
  up: boolean;
  // The job using the server, or null when idle.
  activeJob: string | null;
  // The start in progress: since when, and the Colab server's `up` process, or null.
  starting: { since: number; process?: { pid: number; started: string } } | null;
  // The routine jobs this poll held for the server while it starts: kept on the pool, which every repository's copy of the poll shares.
  waiting: number;
  // Until when no start is tried after a failed one.
  unavailableUntil: number;
  lastError: string | null;
};
// Each configured server's pool by its OpenCode provider id.
export type ServerPools = Record<string, ServerPool>;

export const emptyPool = (up = false): ServerPool => ({ up, activeJob: null, starting: null, waiting: 0, unavailableUntil: 0, lastError: null });

// The server a build candidate runs on: its OpenCode provider id where that is colab or a key of servers, else null.
export function serverOf(candidate: { agent: string; model: string }, servers: Servers): string | null {
  if (candidate.agent !== 'opencode') return null;
  const id = candidate.model.slice(0, Math.max(candidate.model.indexOf('/'), 0));
  return id === COLAB || Object.hasOwn(servers, id) ? id : null;
}

// The candidates that run on no model server, which local capacity and the pick weigh.
export function hostedCandidates<C extends AnyCandidate>(candidates: readonly C[], servers: Servers): C[] {
  return candidates.filter((c) => serverOf(c, servers) === null);
}

// ok: the server answers with the model; wait: it is starting, and the job holds; false: it did not start.
export type EnsureResult = { ok: true } | { ok: 'wait'; reason: string } | { ok: false; reason: string };

export type PlanInput = {
  risk: Risk;
  candidates: readonly AnyCandidate[];
  servers: Servers;
  pools: ServerPools;
  // The servers a live job runs on.
  busy: ReadonlySet<string>;
  // Keeps special roles off every server (the Claude-only analysis, red fixes, critical work, retries, judges, continueLimited, capped worktrees).
  noModelServer?: boolean;
  now?: number;
};

export type PlanDecision =
  | { eligible: true; candidate: AnyCandidate; server: string; fallbackCandidates: AnyCandidate[] }
  | { eligible: false; fallbackCandidates: AnyCandidate[]; reason: string };

// Phase 1 (no side effect): the first server candidate whose server is free and not cooling down after a failed start.
export function planRoutine({ risk, candidates, servers, pools, busy, noModelServer = false, now = Date.now() }: PlanInput): PlanDecision {
  const fallbackCandidates = hostedCandidates(candidates, servers);
  if (risk !== 'routine' || noModelServer) return { eligible: false, fallbackCandidates, reason: `${risk} work never runs on a model server` };
  let reason = 'routine level lists no model server\'s model';
  for (const candidate of candidates) {
    const server = serverOf(candidate, servers);
    const pool = server === null ? undefined : pools[server];
    if (server === null || !pool) continue;
    if (busy.has(server) || pool.activeJob !== null) reason = `the ${server} model server is busy with another routine job`;
    else if (pool.unavailableUntil > now) reason = pool.lastError ?? `the ${server} model server is unavailable until its cooldown ends`;
    else return { eligible: true, candidate, server, fallbackCandidates };
  }
  return { eligible: false, fallbackCandidates, reason };
}

export type ProvisionResult =
  | { ok: true; candidate: AnyCandidate; server: string }
  | { ok: 'wait'; reason: string }
  | { ok: false; fallbackCandidates: AnyCandidate[]; reason: string };

// Phase 2 (right before startWorker, once every scope, label, trust and fresh risk check passed): starts or reuses the server. A start
// that failed marks the cooldown and sends the job to the level's other models at once.
export function provisionRoutine({
  plan,
  pool,
  ensure,
  now = Date.now(),
  cooldownMs = SERVER_COOLDOWN_MS,
}: {
  plan: Extract<PlanDecision, { eligible: true }>;
  pool: ServerPool;
  ensure: (model: string) => EnsureResult;
  now?: number;
  cooldownMs?: number;
}): ProvisionResult {
  const ensured = ensure(plan.candidate.model.slice(plan.server.length + 1));
  if (ensured.ok === 'wait') return ensured;
  if (!ensured.ok) {
    pool.unavailableUntil = now + cooldownMs;
    pool.lastError = ensured.reason;
    return { ok: false, fallbackCandidates: plan.fallbackCandidates, reason: ensured.reason };
  }
  pool.up = true;
  pool.unavailableUntil = 0;
  pool.lastError = null;
  return { ok: true, candidate: plan.candidate, server: plan.server };
}

// Reconciles the pools at the start of a poll with the configured servers and the running jobs. A new pool is up where upAtFirst says
// so: the Colab server where its record is on disk; an extension's always, as the watcher cannot know whether one an earlier watcher
// started still runs, so its first idle poll stops it. A server that left the config leaves the pools.
export function syncPools(
  pools: ServerPools,
  servers: Servers,
  jobs: readonly { job: string; modelServer?: string; handled?: boolean }[],
  isLive: (job: { job: string; handled?: boolean }) => boolean,
  colabOnDisk: boolean,
): void {
  const ids = [COLAB, ...Object.keys(servers)];
  for (const id of Object.keys(pools)) if (!ids.includes(id)) delete pools[id];
  for (const id of ids) {
    const pool = (pools[id] ??= emptyPool(id !== COLAB || colabOnDisk));
    if (id === COLAB && colabOnDisk) pool.up = true;
    pool.activeJob = jobs.find((j) => j.modelServer === id && !j.handled && isLive(j))?.job ?? null;
    pool.waiting = 0;
  }
}

export type ReapResult =
  | { action: 'none' }
  | { action: 'kept'; reason: string }
  | { action: 'stopped' }
  | { action: 'stop-failed'; reason: string };

// Stops a server on the very first poll where no routine job runs on it and none waits for it.
export function reapIdle({ pool, running, stop }: { pool: ServerPool; running: number; stop: () => { ok: true } | { ok: false; reason: string } }): ReapResult {
  if (!pool.up) return { action: 'none' };
  if (running > 0) return { action: 'kept', reason: 'a routine job runs on it' };
  if (pool.waiting > 0) return { action: 'kept', reason: 'a routine job waits for it' };
  const res = stop();
  if (!res.ok) return { action: 'stop-failed', reason: res.reason };
  pool.up = false;
  pool.activeJob = null;
  pool.starting = null;
  return { action: 'stopped' };
}

// What a failed bridge call printed last on stderr, where it puts its reason, in one line of at most 500 characters.
const why = (e: unknown) => escaped((String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1) ?? '').trim() || message(e)).slice(0, 500);
// The answer of extensions/model.mts to args: an object core's schema for the subcommand holds.
const bridge = (args: string[]) => JSON.parse(exec(process.execPath, [BRIDGE, ...args])) as Record<string, unknown>;

// The Colab model server for model: ok where it answers with that model; else its start, run detached so the poll goes on, holds the
// job until it answers, and a start that ended without a server is a failure.
function colabServer(pool: ServerPool, model: string): EnsureResult {
  let status: { up?: boolean; model?: string } = {};
  try { status = JSON.parse(exec(process.execPath, [COLAB_SERVER, 'status'])); } catch (e) { return { ok: false, reason: `colab model server status not read: ${message(e)}` }; }
  if (status.up && status.model === model) { pool.starting = null; return { ok: true }; }
  if (pool.starting?.process && alive(pool.starting.process)) return { ok: 'wait', reason: 'the colab model server is starting' };
  const log = join(colabFolder(process.env), 'up.log');
  if (pool.starting) {
    pool.starting = null;
    let last = '';
    try { last = readFileSync(log, 'utf8').trim().split('\n').at(-1) ?? ''; } catch { /* no log */ }
    return { ok: false, reason: `the colab model server did not start: ${escaped(last) || 'see its log'}` };
  }
  mkdirSync(colabFolder(process.env), { recursive: true, mode: 0o700 });
  const out = openSync(log, 'w', 0o600);
  const child = spawn(process.execPath, [COLAB_SERVER, 'up', '--model', model], { env: watcherEnv(), detached: true, stdio: ['ignore', out, out], windowsHide: true });
  closeSync(out);
  child.unref();
  const started = child.pid ? startTime(child.pid) : null;
  if (!child.pid || !started) return { ok: false, reason: 'the colab model server start did not run' };
  pool.starting = { since: Date.now(), process: { pid: child.pid, started } };
  pool.up = true;
  // Named before up's own write, so a `cedarloom stop` from here on finds the start and ends it.
  writeFileSync(join(colabFolder(process.env), 'up.json'), JSON.stringify(pool.starting.process), { mode: 0o600 });
  return { ok: 'wait', reason: 'the colab model server is starting' };
}

// An extension's model server for model: ok where its status answers up with that model; else its up, which returns once the start
// runs, and the job holds while status answers starting, for at most START_MS.
function extensionServer(pool: ServerPool, id: string, ref: string, model: string): EnsureResult {
  let status: Record<string, unknown>;
  try { status = bridge(['status', ref]); } catch (e) { return { ok: false, reason: `the ${id} model server's status not read: ${why(e)}` }; }
  if (status['state'] === 'up' && status['model'] === model) { pool.starting = null; return { ok: true }; }
  if (pool.starting) {
    if (status['state'] === 'starting' && Date.now() - pool.starting.since < START_MS) return { ok: 'wait', reason: `the ${id} model server is starting` };
    pool.starting = null;
    return { ok: false, reason: `the ${id} model server did not start: ${status['state'] === 'starting' ? `it still starts after ${START_MS / 60_000} minutes` : status['state'] === 'up' ? 'it serves another model' : 'its start ended'}` };
  }
  let res: Record<string, unknown>;
  try { res = bridge(['up', ref, model]); } catch (e) { return { ok: false, reason: `the ${id} model server did not start: ${why(e)}` }; }
  // An up that refused may still have started part of the server, which the first idle poll stops.
  pool.up = true;
  if (res['started'] !== true) return { ok: false, reason: `the ${id} model server did not start: ${escaped(String(res['reason'])).slice(0, 500)}` };
  pool.starting = { since: Date.now() };
  return { ok: 'wait', reason: `the ${id} model server is starting` };
}

// Starts or reuses server id for model.
export function ensureServer(pool: ServerPool, id: string, servers: Servers, model: string): EnsureResult {
  if (id === COLAB) return colabServer(pool, model);
  const ref = servers[id];
  return ref === undefined ? { ok: false, reason: `the ${id} model server is no longer in modelServers` } : extensionServer(pool, id, ref, model);
}

// Stops server id, and a start of it still running.
export function stopServer(id: string, servers: Servers): { ok: true } | { ok: false; reason: string } {
  try {
    if (id === COLAB) { exec(process.execPath, [COLAB_SERVER, 'down']); return { ok: true }; }
    const ref = servers[id];
    if (ref === undefined) return { ok: false, reason: 'it is no longer in modelServers' };
    const res = bridge(['down', ref]);
    return res['stopped'] === true ? { ok: true } : { ok: false, reason: escaped(String(res['reason'])).slice(0, 500) };
  } catch (e) {
    return { ok: false, reason: id === COLAB ? message(e) : why(e) };
  }
}
