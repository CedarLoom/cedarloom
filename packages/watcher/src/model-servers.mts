// Model-server routing for the watcher (docs/providers/models.md#model-servers): a routine job whose level lists an `opencode`
// candidate `<server>/<model>` runs as a local OpenCode worker against that model server, which serves the model alone. A server is
// the built-in Colab model server (colab, docs/providers/colab.md) or an extension's model server the user config's modelServers names
// by its OpenCode provider id.
// - Planning (`planRoutine`) checks eligibility with no side effect: no server starts while a job is only being admitted.
// - Provisioning (`provisionRoutine`) runs right before a start: a server that answers takes the job, a starting one holds it, and
//   a start that failed sends routine jobs to the level's other models for SERVER_COOLDOWN_MS.
// - One routine job uses a server at a time; a server stops on the first poll with no routine job running on it or waiting for it.
//   An extension's server this watcher started is recorded on disk until its down answers, so a restart, a server left out of or
//   re-pointed in modelServers, and `cedarloom stop` still stop it.
// - Hard guard: elevated and critical jobs (and Claude-only, fix, retry, judge, continued and capped roles) never run on a model server.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Risk } from '@cedarloom/shared/ranks';
import { running as alive, startTime } from '@cedarloom/shared/lock';
import { escaped, watcherEnv } from '@cedarloom/shared/child';
import { stateFolder } from '@cedarloom/shared/state';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import type { Agent } from '@cedarloom/hosts/registry';
import { COLAB_SERVER, colabFolder } from '@cedarloom/providers/model/registry';
import { exec, live, message, type Poll } from './common.mts';

const COLAB = 'colab';
const SERVER_COOLDOWN_MS = 30 * 60_000;
// An extension's server that still answers starting this long after its up gives up the start, as the Colab server's own start does.
const START_MS = 60 * 60_000;
// After a down that failed, the next is tried this much later, so a broken extension does not hold every poll for its time limit.
const STOP_RETRY_MS = 5 * 60_000;
const BRIDGE = fileURLToPath(new URL('../../extensions/src/model.mts', import.meta.url));

export type AnyCandidate = { agent: Agent; model: string; effort?: string };
// The user config's modelServers: an extension's model server, <extension id>/<provider>, by OpenCode provider id.
export type Servers = Readonly<Record<string, string>>;

export type ServerPool = {
  // The extension's model server, <extension id>/<provider>, or null for the Colab server.
  ref: string | null;
  // Up or starting, so the first idle poll stops it.
  up: boolean;
  // The job using the server, or null when idle.
  activeJob: string | null;
  // The start in progress: since when, the model it starts where this watcher asked for it, and the Colab server's `up` process, or null.
  starting: { since: number; model?: string; process?: { pid: number; started: string } } | null;
  // The routine jobs this poll held for the server while it starts: kept on the pool, which every repository's copy of the poll shares.
  waiting: number;
  // Until when no start is tried after a failed one.
  unavailableUntil: number;
  lastError: string | null;
  // Until when no down is tried after a failed one.
  stopRetryAt: number;
};
// Each configured server's pool by its OpenCode provider id, and a server that left the config or was re-pointed while up by
// <id>@<ref> until it stops. A pool object has no prototype, so no provider id reaches Object's own keys.
export type ServerPools = Record<string, ServerPool>;
export const noPools = (): ServerPools => Object.create(null) as ServerPools;

export const emptyPool = (ref: string | null = null, up = false): ServerPool => ({ ref, up, activeJob: null, starting: null, waiting: 0, unavailableUntil: 0, lastError: null, stopRetryAt: 0 });

// The extension servers this watcher started and no down stopped yet, as { id, ref }, in a file of their own.
const upFile = () => join(stateFolder(process.env), 'model', 'servers.json');
export function serversUp(): { id: string; ref: string }[] {
  try {
    const list = JSON.parse(readFileSync(upFile(), 'utf8')) as unknown;
    return Array.isArray(list) ? list.filter((e): e is { id: string; ref: string } => typeof e?.id === 'string' && typeof e?.ref === 'string') : [];
  } catch { return []; }
}
function remember(id: string, ref: string, up: boolean): void {
  const list = [...serversUp().filter((e) => e.id !== id || e.ref !== ref), ...(up ? [{ id, ref }] : [])];
  mkdirSync(join(stateFolder(process.env), 'model'), { recursive: true, mode: 0o700 });
  writeFileAtomic(upFile(), JSON.stringify(list), { mode: 0o600 });
}

// The OpenCode provider id of a candidate's or a job's model, which names the model server it runs on where one has that id; null for
// another agent's. A server that left the config still has its job by it.
export const serverIdOf = ({ agent, model }: { agent?: string; model?: string }): string | null =>
  (agent === 'opencode' && model !== undefined ? model.slice(0, Math.max(model.indexOf('/'), 0)) : null);

export const busyServers = ({ jobs, running }: Pick<Poll, 'jobs' | 'running'>): Set<string> =>
  new Set(jobs.filter((j) => !j.handled && running.has(live(j))).flatMap((j) => serverIdOf(j) ?? []));

// The server a build candidate runs on: its OpenCode provider id where that is colab or a key of servers, else null.
export function serverOf(candidate: { agent: string; model: string }, servers: Servers): string | null {
  const id = serverIdOf(candidate);
  return id !== null && (id === COLAB || Object.hasOwn(servers, id)) ? id : null;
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
  // The serverIdOf of each running job (busyServers).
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
    const pool = server !== null && Object.hasOwn(pools, server) ? pools[server] : undefined;
    if (server === null || !pool) continue;
    // A job this poll holds for a starting server keeps the next to another: one job per server, one status read per poll.
    if (busy.has(server) || pool.activeJob !== null || pool.waiting > 0) reason = `the ${server} model server is busy with another routine job`;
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

// Reconciles the pools at the start of a poll with the configured servers, the running jobs and the servers up on disk: the Colab
// server where its record is there (colabOnDisk), an extension's where serversUp lists it (onDisk). A server that left the config or
// was re-pointed while up stays, by <id>@<ref>, until it stops, keeping the job it had, as jobs name only the id; one up on disk that
// the config no longer names joins the same way, and an id pointed back to a ref takes up that ref's pool again.
export function syncPools(
  pools: ServerPools,
  servers: Servers,
  jobs: readonly { job: string; agent?: string; model?: string; handled?: boolean }[],
  isLive: (job: { job: string; handled?: boolean }) => boolean,
  colabOnDisk: boolean,
  onDisk: readonly { id: string; ref: string }[],
): void {
  const refOf = (id: string) => (id === COLAB ? null : Object.hasOwn(servers, id) ? servers[id]! : undefined);
  for (const [key, pool] of Object.entries(pools)) {
    if (key.includes('@') || refOf(key) === pool.ref) continue;
    delete pools[key];
    if (pool.up) pools[`${key}@${pool.ref}`] = pool;
  }
  // A watcher that starts with such a server has started no job yet: the live job on the id, if any, may be the server's own.
  for (const { id, ref } of onDisk) if (refOf(id) !== ref) pools[`${id}@${ref}`] ??= { ...emptyPool(ref, true), activeJob: jobs.find((j) => serverIdOf(j) === id && !j.handled && isLive(j))?.job ?? null };
  for (const id of [COLAB, ...Object.keys(servers)]) {
    const ref = refOf(id)!;
    const retired = `${id}@${ref}`;
    if (!Object.hasOwn(pools, id) && Object.hasOwn(pools, retired)) { pools[id] = pools[retired]!; delete pools[retired]; }
    const pool = (pools[id] ??= emptyPool(ref, id === COLAB ? colabOnDisk : onDisk.some((e) => e.id === id && e.ref === ref)));
    if (id === COLAB && colabOnDisk) pool.up = true;
  }
  for (const [key, pool] of Object.entries(pools)) {
    const id = key.split('@')[0];
    pool.activeJob = jobs.find((j) => (key === id ? serverIdOf(j) === id : j.job === pool.activeJob) && !j.handled && isLive(j))?.job ?? null;
    pool.waiting = 0;
  }
}

export type ReapResult =
  | { action: 'none' }
  | { action: 'kept'; reason: string }
  | { action: 'stopped' }
  | { action: 'stop-failed'; reason: string };

// Stops a server on the very first poll where no routine job runs on it and none waits for it; after a failed down, the next waits
// STOP_RETRY_MS.
export function reapIdle({ pool, running, stop, now = Date.now() }: { pool: ServerPool; running: number; stop: () => { ok: true } | { ok: false; reason: string }; now?: number }): ReapResult {
  if (!pool.up || pool.stopRetryAt > now) return { action: 'none' };
  if (running > 0) return { action: 'kept', reason: 'a routine job runs on it' };
  if (pool.waiting > 0) return { action: 'kept', reason: 'a routine job waits for it' };
  const res = stop();
  if (!res.ok) {
    pool.stopRetryAt = now + STOP_RETRY_MS;
    return { action: 'stop-failed', reason: res.reason };
  }
  pool.stopRetryAt = 0;
  pool.up = false;
  pool.activeJob = null;
  pool.starting = null;
  return { action: 'stopped' };
}

// What a failed bridge call printed last on stderr, where it puts its reason, in one line of at most 500 characters.
const why = (e: unknown) => escaped((String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1) ?? '').trim() || message(e)).slice(0, 500);
// The answer of packages/extensions/src/model.mts to args: an object core's schema for the subcommand holds.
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
  pool.starting = { since: Date.now(), model, process: { pid: child.pid, started } };
  pool.up = true;
  // Named before up's own write, so a `cedarloom stop` from here on finds the start and ends it.
  writeFileSync(join(colabFolder(process.env), 'up.json'), JSON.stringify(pool.starting.process), { mode: 0o600 });
  return { ok: 'wait', reason: 'the colab model server is starting' };
}

// An extension's model server for model: ok where its status answers up with that model. While it answers starting, the job holds,
// for at most START_MS; a start this watcher did not ask for, as one an earlier watcher asked for, is adopted. Else its up, which
// returns once the start runs and serves model, also on a server up with another one.
function extensionServer(pool: ServerPool, id: string, ref: string, model: string): EnsureResult {
  let status: Record<string, unknown>;
  try { status = bridge(['status', ref]); } catch (e) { return { ok: false, reason: `the ${id} model server's status not read: ${why(e)}` }; }
  if (status['state'] === 'up' && status['model'] === model) { pool.starting = null; return { ok: true }; }
  if (status['state'] === 'starting') {
    pool.up = true;
    pool.starting ??= { since: Date.now() };
    if (Date.now() - pool.starting.since < START_MS) return { ok: 'wait', reason: `the ${id} model server is starting` };
    pool.starting = null;
    return { ok: false, reason: `the ${id} model server did not start: it still starts after ${START_MS / 60_000} minutes` };
  }
  const asked = pool.starting;
  pool.starting = null;
  if (asked && (status['state'] === 'down' || asked.model === model)) return { ok: false, reason: `the ${id} model server did not start: ${status['state'] === 'down' ? 'its start ended' : 'it serves another model'}` };
  // Recorded before up runs, so an up that fails part-way is stopped too.
  pool.up = true;
  remember(id, ref, true);
  let res: Record<string, unknown>;
  try { res = bridge(['up', ref, model]); } catch (e) { return { ok: false, reason: `the ${id} model server did not start: ${why(e)}` }; }
  if (res['started'] !== true) return { ok: false, reason: `the ${id} model server did not start: ${escaped(String(res['reason'])).slice(0, 500)}` };
  pool.starting = { since: Date.now(), model };
  return { ok: 'wait', reason: `the ${id} model server is starting` };
}

// Starts or reuses server id, the pool's, for model.
export function ensureServer(pool: ServerPool, id: string, model: string): EnsureResult {
  return pool.ref === null ? colabServer(pool, model) : extensionServer(pool, id, pool.ref, model);
}

// Stops server id at ref (null: the Colab server), and a start of it still running.
export function stopServer(id: string, ref: string | null): { ok: true } | { ok: false; reason: string } {
  try {
    if (ref === null) { exec(process.execPath, [COLAB_SERVER, 'down']); return { ok: true }; }
    const res = bridge(['down', ref]);
    if (res['stopped'] !== true) return { ok: false, reason: escaped(String(res['reason'])).slice(0, 500) };
    remember(id, ref, false);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: ref === null ? message(e) : why(e) };
  }
}
