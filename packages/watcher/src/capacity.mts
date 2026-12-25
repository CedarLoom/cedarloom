// How many workers this machine takes now (the watcher's worker cap, docs/watcher/start-order.md#worker-cap): measures each agent session's process tree and the machine's free memory, compressor, swap, CPU use (the load average where CPU use cannot be read) and disk, adds the usage terms of account-usage.mts for each candidate of the run's role and decides with admit(), up to host.json's maxWorkers. Past a hard machine-wide threshold, followUpThrottle() pauses running follow-ups until the readings recover. At a job's end, and once it has waited containers.idleMinutes (idleJobs), it stops the containers the job started (endContainers), so they take no memory from the next workers.
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statfsSync, statSync } from 'node:fs';
import { availableParallelism, cpus, freemem, homedir, loadavg, totalmem } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { workerTools } from '@cedarloom/providers/session/registry';
import { burn, nextUsageSamples, PAIR_MIN_MS, parseUsageSamples, pastUsage, snapshotOf, usageNumbers, usageTerms, type Burn, type Candidate, type Usage, type UsageSamples, type UsageTerm } from '@cedarloom/config/account-usage';
import { MAX_WORKERS } from '@cedarloom/config/config';
import type { AccountsConfig } from '@cedarloom/contracts/accounts';
import { readAccounts } from '@cedarloom/config/provider-reads';
import type { AgentUsage, Lines } from '@cedarloom/hosts/agent/contract';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { keepReading } from './day-readings.mts';
const { jobContainers, stopContainers } = workerTools;

// The limit when the machine cannot be read.
const FALLBACK = 2;
// A new worker's memory before MIN_WORKERS workers were sampled.
const SEED = 3 * 2 ** 30;
const MIN_WORKERS = 5;
// Every agent session on the host gives a sample per precheck, so 2000 hold a few dozen prechecks of a busy host.
const KEPT = 2000;
// The swap growth since a reading that holds every start: more than SWAP_RATE for each minute of the span (at least one) and more than SWAP_BURST plus SWAP_DRIFT for each minute, so a long gap between prechecks neither dilutes a squeeze nor holds slow growth. A busy Mac's swap swings by up to about 3 GiB in a minute and 4.3 GiB over a few, and back.
export const SWAP_RATE = 4 * 2 ** 30;
export const SWAP_BURST = 8 * 2 ** 30;
export const SWAP_DRIFT = (4 * 2 ** 30) / 60;
// macOS kern.memorystatus_vm_pressure_level: normal, warn, critical.
export const PRESSURE: Record<number, string> = { 1: 'normal', 2: 'warn', 4: 'critical' };
// shortcut: every Claude Code, Codex, Antigravity, OpenCode or Copilot CLI session on the host is sampled for the memory estimate (chats too), and an npm install, which runs as node, is not; narrow to worker trees once ps can tell them apart. No session takes a slot: the caller's working workers do.
const isSession = (name: string, path: string) => Object.values(HOSTS).some(({ program, otherProcess }) => name === program || (name === otherProcess?.name && path.includes(otherProcess.folder)));

// cores: every core, for the "auto" ceiling and the load.
// cpu: the share of every core's time spent busy over the window readCpu takes, 0 to 1; null when unreadable, so the load average decides.
// free: free memory pages alone (macOS vm_stat Pages free, Linux and Windows freemem); available adds macOS inactive and purgeable pages.
// compressor: RAM occupied by the macOS VM compressor (Pages occupied by compressor); null on Linux.
// swapped: bytes swapped out less bytes swapped in since the machine started, which rises as swap fills; the swap-out counter alone also counts the pages a busy machine cycles through swap.
export type Machine = { available: number; free: number; compressor: number | null; total: number; pressure: number | null; swapped: number; cpu: number | null; load: number; cores: number; diskFree: number };
export type HostConfig = { maxWorkers: number | 'auto'; reservePct: number; compressorPct: number; hardCompressorPct: number; minFreeMiB: number; hardMinFreeMiB: number; holdCpuPct: number; hardCpuPct: number; holdLoadPerCore: number; hardLoadPerCore: number; containerIdleMinutes: number; usage: 'auto' | false };
export const DEFAULTS: HostConfig = { maxWorkers: 'auto', reservePct: 10, compressorPct: 25, hardCompressorPct: 35, minFreeMiB: 64, hardMinFreeMiB: 16, holdCpuPct: 85, hardCpuPct: 98, holdLoadPerCore: 1, hardLoadPerCore: 2, containerIdleMinutes: 60, usage: 'auto' };
// shortcut: a sample names its tree by pid, so a reused pid joins two workers' peaks into one; add the start time if that skews the estimate.
export type Sample = { pid: number; bytes: number; at: number };
// A start reserved before its worker's session tree was sampled: when its start began and its job.
type Reserve = { at: number; job: string };
// swap: the swap readings of the prechecks of the last minute, oldest first, after the newest one older than that; none before the first precheck, which counts as no growth. matched: the session trees that ended a reserve, which end no other.
type MemorySamples = { swap: { swapped: number; at: number }[]; reserves: Reserve[]; matched: number[]; samples: Sample[] };
// A process tree outside the agent sessions, by its first process's program name.
export type Tree = { name: string; bytes: number };
type LimitedBy = 'ceiling' | 'memory' | 'cpu' | 'load' | 'busy' | 'disk' | UsageTerm['by'];
export type Decision = { limit: number; limitedBy: LimitedBy; reason: string; numbers: string[] };
// The last start check, for `status` and `overview`; other: the largest program outside the workers, while memory holds a start.
export type Room = Pick<Decision, 'limit' | 'limitedBy' | 'reason'> & { other: Tree | null };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const MiB = 2 ** 20;
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

const count = (text: string, pattern: RegExp, what: string): number => {
  const n = Number(pattern.exec(text)?.[1] ?? NaN);
  if (!Number.isSafeInteger(n)) throw new Error(`${what} unreadable`);
  return n;
};

// The rows of a `ps -A -o pid=,ppid=,rss=,...` read: pid, parent, resident memory in bytes (rss in KiB) and the rest of the line.
export function psRows(text: string): { pid: number; ppid: number; bytes: number; rest: string }[] {
  const rows = text.split('\n').filter((line) => line.trim()).map((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/.exec(line);
    if (!found) throw new Error('ps output unreadable');
    return { pid: Number(found[1]), ppid: Number(found[2]), bytes: Number(found[3]) * 1024, rest: String(found[4]).trim() };
  });
  if (!rows.length) throw new Error('ps output empty');
  return rows;
}

// From `ps -A -o pid=,ppid=,rss=,comm=` (rss in KiB). sessions: one sample per agent session, the resident memory of the session's process and all its descendants, its builds and tests included; a session started inside another one counts with the outer tree. other: the largest tree outside the sessions, null when none holds memory. Such a tree starts at a process whose parent is the system's first process (ppid 0, as launchd or init) or not listed, and leaves out every agent session inside it.
// shortcut: on Linux a desktop user's processes descend from systemd --user, which other then names; descend past it if a Linux host needs the name.
export function parsePs(text: string): { sessions: { pid: number; bytes: number }[]; other: Tree | null } {
  const rows = psRows(text).map(({ rest: path, ...row }) => {
    const name = path.split('/').at(-1) ?? '';
    return { ...row, agent: isSession(name, path), name };
  });
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const children = new Map<number, typeof rows>();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const insideAgent = (row: (typeof rows)[number]) => {
    const seen = new Set<number>();
    for (let up = byPid.get(row.ppid); up && !seen.has(up.pid); up = byPid.get(up.ppid)) {
      if (up.agent) return true;
      seen.add(up.pid);
    }
    return false;
  };
  // The memory of root's tree, without the trees of the rows skip names.
  const tree = (root: (typeof rows)[number], skip: (row: (typeof rows)[number]) => boolean) => {
    let bytes = 0;
    const seen = new Set<number>(), todo = [root];
    for (let row = todo.pop(); row; row = todo.pop()) {
      if (seen.has(row.pid) || skip(row)) continue;
      seen.add(row.pid);
      bytes += row.bytes;
      todo.push(...(children.get(row.pid) ?? []));
    }
    return bytes;
  };
  const sessions = rows.filter((row) => row.agent && !insideAgent(row)).map((root) => ({ pid: root.pid, bytes: tree(root, () => false) })).filter(({ bytes }) => bytes > 0);
  const first = (row: (typeof rows)[number] | undefined) => row !== undefined && row.ppid === 0;
  const other = rows.filter((row) => row.ppid !== 0 && (first(byPid.get(row.ppid)) || !byPid.has(row.ppid)))
    .map((root) => ({ name: root.name, bytes: tree(root, (row) => row.agent) }))
    .reduce<Tree | null>((top, t) => (t.bytes > (top?.bytes ?? 0) ? t : top), null);
  return { sessions, other };
}

// { available, free, compressor, swapped } of `vm_stat`: free, inactive and purgeable pages count as available; free is free pages alone; compressor is pages occupied by the VM compressor; swapped is the swap-outs less the swap-ins, in bytes.
export function parseVmStat(text: string): { available: number; free: number; compressor: number; swapped: number } {
  const page = count(text, /page size of (\d+) bytes/, 'vm_stat page size');
  if (page <= 0) throw new Error('vm_stat page size unreadable');
  const pages = (name: string) => count(text, new RegExp(`^Pages ${name}:\\s+(\\d+)\\.$`, 'm'), `vm_stat ${name} pages`);
  const free = pages('free');
  return {
    available: (free + pages('inactive') + pages('purgeable')) * page,
    free: free * page,
    compressor: pages('occupied by compressor') * page,
    swapped: (count(text, /^Swapouts:\s+(\d+)\.$/m, 'vm_stat swapouts') - count(text, /^Swapins:\s+(\d+)\.$/m, 'vm_stat swapins')) * page,
  };
}

// The memory pressure level that `sysctl -n kern.memorystatus_vm_pressure_level` prints.
export function parseSysctl(text: string): number {
  const pressure = Number(/^(\d+)\n?$/.exec(text)?.[1]);
  if (!(pressure in PRESSURE)) throw new Error('sysctl output unreadable');
  return pressure;
}

// host.json: every field optional; anything else throws.
export function parseHost(text: string | null): HostConfig {
  if (text === null) return DEFAULTS;
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('host.json is no JSON'); }
  const known = (v: unknown, keys: string[], at: string): Record<string, unknown> => {
    if (v === undefined) return {};
    if (!isObject(v)) throw new Error(`host.json ${at || 'itself'} is no object`);
    const other = Object.keys(v).find((k) => !keys.includes(k));
    if (other !== undefined) throw new Error(`host.json names no setting ${at}${other}`);
    return v;
  };
  const top = known(doc ?? null, ['maxWorkers', 'memory', 'cpu', 'load', 'containers', 'usage'], '');
  const memory = known(top['memory'], ['reservePct', 'compressorPct', 'hardCompressorPct', 'minFreeMiB', 'hardMinFreeMiB'], 'memory.');
  const cpu = known(top['cpu'], ['holdPct', 'hardPct'], 'cpu.');
  const load = known(top['load'], ['holdPerCore', 'hardPerCore'], 'load.');
  const containers = known(top['containers'], ['idleMinutes'], 'containers.');
  const usage = known(top['usage'], ['enabled'], 'usage.');
  const int = (v: unknown, min: number, max: number, fallback: number, at: string) => {
    if (v === undefined) return fallback;
    if (!whole(v) || v < min || v > max) throw new Error(`host.json ${at} must be a whole number from ${min} to ${max}`);
    return v;
  };
  const ratio = (v: unknown, fallback: number, at: string) => {
    if (v === undefined) return fallback;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.1 || v > 20) throw new Error(`host.json ${at} must be a number from 0.1 to 20`);
    return v;
  };
  const max = top['maxWorkers'];
  if (!(max === undefined || max === 'auto' || (whole(max) && max >= 1 && max <= MAX_WORKERS))) throw new Error(`host.json maxWorkers must be "auto" or a whole number from 1 to ${MAX_WORKERS}`);
  if (!(usage['enabled'] === undefined || usage['enabled'] === 'auto' || usage['enabled'] === false)) throw new Error('host.json usage.enabled must be "auto" or false');
  const reservePct = int(memory['reservePct'], 0, 90, DEFAULTS.reservePct, 'memory.reservePct');
  const compressorPct = int(memory['compressorPct'], 1, 90, DEFAULTS.compressorPct, 'memory.compressorPct');
  const hardCompressorPct = int(memory['hardCompressorPct'], 1, 95, DEFAULTS.hardCompressorPct, 'memory.hardCompressorPct');
  if (hardCompressorPct < compressorPct) throw new Error('host.json memory.hardCompressorPct must be at least memory.compressorPct');
  const minFreeMiB = int(memory['minFreeMiB'], 0, 65536, DEFAULTS.minFreeMiB, 'memory.minFreeMiB');
  const hardMinFreeMiB = int(memory['hardMinFreeMiB'], 0, 65536, DEFAULTS.hardMinFreeMiB, 'memory.hardMinFreeMiB');
  if (hardMinFreeMiB > minFreeMiB) throw new Error('host.json memory.hardMinFreeMiB must be at most memory.minFreeMiB');
  const holdCpuPct = int(cpu['holdPct'], 10, 100, DEFAULTS.holdCpuPct, 'cpu.holdPct');
  const hardCpuPct = int(cpu['hardPct'], 10, 100, DEFAULTS.hardCpuPct, 'cpu.hardPct');
  if (hardCpuPct < holdCpuPct) throw new Error('host.json cpu.hardPct must be at least cpu.holdPct');
  const holdLoadPerCore = ratio(load['holdPerCore'], DEFAULTS.holdLoadPerCore, 'load.holdPerCore');
  const hardLoadPerCore = ratio(load['hardPerCore'], DEFAULTS.hardLoadPerCore, 'load.hardPerCore');
  if (hardLoadPerCore < holdLoadPerCore) throw new Error('host.json load.hardPerCore must be at least load.holdPerCore');
  return { maxWorkers: max ?? 'auto', reservePct, compressorPct, hardCompressorPct, minFreeMiB, hardMinFreeMiB, holdCpuPct, hardCpuPct, holdLoadPerCore, hardLoadPerCore, containerIdleMinutes: int(containers['idleMinutes'], 1, 10080, DEFAULTS.containerIdleMinutes, 'containers.idleMinutes'), usage: usage['enabled'] ?? 'auto' };
}

// worker-memory.json; a missing, empty or corrupt file gives null, so the estimate falls back to the seed.
function parseMemorySamples(text: string | null): MemorySamples | null {
  let doc: unknown;
  try { doc = JSON.parse(text ?? ''); } catch { return null; }
  if (!isObject(doc)) return null;
  const { swap, reserves, matched, samples } = doc;
  if (!Array.isArray(swap) || !swap.every((r: unknown) => isObject(r) && Number.isSafeInteger(r['swapped']) && whole(r['at'])) || !Array.isArray(reserves) || !reserves.every((r: unknown) => isObject(r) && whole(r['at']) && typeof r['job'] === 'string') || !Array.isArray(matched) || !matched.every(whole) || !Array.isArray(samples)) return null;
  if (!samples.every((s: unknown) => isObject(s) && whole(s['pid']) && whole(s['bytes']) && s['bytes'] > 0 && whole(s['at']))) return null;
  return { swap: swap as MemorySamples['swap'], reserves: reserves as Reserve[], matched, samples: samples as Sample[] };
}

// A new worker's memory: the 90th percentile (nearest rank) of each sampled session's peak; before MIN_WORKERS sessions, the seed.
export function estimate(samples: Sample[]): { bytes: number; workers: number; from: 'samples' | 'seed' } {
  const peaks = new Map<number, number>();
  for (const { pid, bytes } of samples) peaks.set(pid, Math.max(peaks.get(pid) ?? 0, bytes));
  const sorted = [...peaks.values()].sort((a, b) => a - b);
  if (sorted.length < MIN_WORKERS) return { bytes: SEED, workers: sorted.length, from: 'seed' };
  return { bytes: sorted[Math.ceil(0.9 * sorted.length) - 1] ?? SEED, workers: sorted.length, from: 'samples' };
}

type Term = { value: number; by: LimitedBy; reason: string };
const pct = (share: number) => `${Math.round(share * 100)}%`;
// The CPU reason past pctLine, or with CPU use unreadable the load past perCore x cores; empty below them. The load average counts
// waiting threads, I/O wait and VM threads too (a busy Mac shows twice its cores with a third of them busy), so it only stands in.
function cpuOver(m: Machine, pctLine: number, perCore: number): string[] {
  if (m.cpu !== null) return m.cpu * 100 > pctLine ? [`cpu ${pct(m.cpu)} busy, above ${pctLine}%`] : [];
  const limit = perCore * m.cores;
  return m.load >= limit ? [`load ${m.load.toFixed(1)} at or above ${perCore === 1 ? `${m.cores} cores` : `${limit.toFixed(1)} (${perCore}x ${m.cores} cores)`}`] : [];
}
// The memory reasons at a pair of limits: the compressor at or above compressorPct of the memory, free memory at or below minFreeMiB.
function memoryOver(m: Machine, compressorPct: number, minFreeMiB: number): string[] {
  const limit = (compressorPct / 100) * m.total;
  return [
    ...(m.compressor !== null && m.compressor >= limit ? [`compressor ${gib(m.compressor)} at or above ${gib(limit)} (${compressorPct}% of ${gib(m.total)})`] : []),
    ...(m.free <= minFreeMiB * MiB ? [`free memory ${gib(m.free)} at or below ${minFreeMiB} MiB`] : []),
  ];
}
// Critical memory pressure, which holds every start and pauses the follow-ups.
const pressed = (m: Machine): string[] => (m.pressure !== null && m.pressure >= 4 ? [`memory pressure ${PRESSURE[m.pressure]}`] : []);

// Swap growth over what the time since the last reading allows; no earlier reading, shrinking swap or a counter that restarted counts as no growth.
function swapOver(m: Machine, last: number | null, lastAt: number | null, now: number): { swap: string; over: string[] } {
  if (last === null || lastAt === null) return { swap: 'no earlier swap reading', over: [] };
  const minutes = Math.max(0, (now - lastAt) / 60_000);
  const grown = Math.max(0, m.swapped - last);
  const allowed = Math.min(SWAP_RATE * Math.max(1, minutes), SWAP_BURST + SWAP_DRIFT * minutes);
  const swap = `swap grew ${gib(grown)} in ${minutes.toFixed(1)} min`;
  return { swap, over: grown > allowed ? [`${swap}, over ${gib(allowed)}`] : [] };
}
// Swap growth counts from the newest reading at least a minute old, else the oldest, so prechecks seconds apart still see a minute's growth.
const swapBase = (swap: MemorySamples['swap'], at: number): MemorySamples['swap'][number] | null =>
  swap.toReversed().find((r) => at - r.at >= 60_000) ?? swap[0] ?? null;
// The workers the memory above the reserve takes beside the pending starts.
const memoryRoom = (m: Machine, config: HostConfig, memory: { estimate: number; pending: number }): number =>
  Math.max(0, Math.floor((m.available - (config.reservePct / 100) * m.total) / memory.estimate) - memory.pending);
// Whether a busy processor still allows one worker: none at work and none starting, and no hard line passed.
const mayRunAlone = (m: Machine, config: HostConfig, active: number, pending: number): boolean =>
  active === 0 && pending === 0 && !cpuOver(m, config.hardCpuPct, config.hardLoadPerCore).length;

// The free disk a start leaves, as cleanup.diskFloorGB's default.
export const DISK_FLOOR = 20 * 2 ** 30;
// How near a resource is to holding new starts: its use and the use from which it holds them, in percent of the whole, and whether it
// holds them now (hold) or also pauses running follow-ups (hard), as admit and followUpThrottle decide it. by names what holds it, or
// what is nearest to it: its use, a memory condition, or alone, a busy processor that still takes one worker.
export type Gate = { id: 'cpu' | 'memory' | 'disk'; percent: number; limit: number; state: 'ok' | 'hold' | 'hard'; by: 'use' | 'compressor' | 'free' | 'pressure' | 'swap' | 'room' | 'alone' };
// What a start check weighs beside the readings: the workers at work, whether a follow-up is paused, the memory a new worker takes, the
// starts not yet measured, and the last swap reading.
export type Starts = { active: number; paused: boolean; estimate: number; pending: number; lastSwapped: number | null; lastSwappedAt: number | null };
// The gates of this machine, the nearest to its limit first; without CPU use, the load on its cores stands in. starts null: the
// readings alone. Pure.
export function gatesOf(m: Machine, diskTotal: number, config: HostConfig, starts: Starts | null = null, now = Date.now()): Gate[] {
  type Ranked = Gate & { near: number };
  const gate = (id: Gate['id'], percent: number, limit: number, state: Gate['state'], by: Gate['by'] = 'use', near = percent / limit): Ranked => ({ id, percent, limit, state, by, near });
  // A paused follow-up resumes only once no hold line is passed, so until then the resource past one stays red.
  const stateOf = (hard: boolean, hold: boolean, keepsPaused: boolean): Gate['state'] => (hard || (keepsPaused && starts?.paused) ? 'hard' : hold ? 'hold' : 'ok');

  const cpuPercent = m.cpu === null ? (m.load / m.cores) * 100 : m.cpu * 100;
  const cpuLimit = m.cpu === null ? config.holdLoadPerCore * 100 : config.holdCpuPct;
  const busy = cpuOver(m, config.holdCpuPct, config.holdLoadPerCore).length > 0;
  const alone = busy && starts !== null && !starts.paused && mayRunAlone(m, config, starts.active, starts.pending);
  const cpu = gate('cpu', cpuPercent, cpuLimit, stateOf(cpuOver(m, config.hardCpuPct, config.hardLoadPerCore).length > 0, busy && !alone, busy), alone ? 'alone' : 'use');

  const used = (1 - m.available / m.total) * 100, usedLimit = 100 - config.reservePct;
  const compressed = m.compressor === null ? 0 : m.compressor / ((config.compressorPct / 100) * m.total);
  const holds: [Gate['by'], boolean][] = [
    ['pressure', pressed(m).length > 0],
    ['compressor', compressed >= 1],
    ['free', m.free <= config.minFreeMiB * MiB],
    ['swap', starts !== null && swapOver(m, starts.lastSwapped, starts.lastSwappedAt, now).over.length > 0],
    ['use', used >= usedLimit],
    ['room', starts !== null && memoryRoom(m, config, starts) === 0],
  ];
  const held = holds.find(([, holding]) => holding)?.[0];
  const hard = [...pressed(m), ...memoryOver(m, config.hardCompressorPct, config.hardMinFreeMiB)].length > 0;
  const memory = gate('memory', used, usedLimit, stateOf(hard, held !== undefined, memoryOver(m, config.compressorPct, config.minFreeMiB).length > 0),
    held ?? (compressed > used / usedLimit ? 'compressor' : 'use'), Math.max(used / usedLimit, compressed));

  const disk = gate('disk', (1 - m.diskFree / diskTotal) * 100, Math.max(0, 1 - DISK_FLOOR / diskTotal) * 100, m.diskFree <= DISK_FLOOR ? 'hold' : 'ok');
  const rank = { hard: 0, hold: 1, ok: 2 };
  return [cpu, memory, disk].sort((a, b) => rank[a.state] - rank[b.state] || b.near - a.near).map(({ id, percent, limit, state, by }) => ({ id, percent, limit, state, by }));
}
// What gatesOf weighs, from folder's worker-memory.json; jobs: those whose reserved start may still run.
export function startsOf(folder: string, work: { active: number; paused: boolean }, jobs: string[]): Starts {
  const kept = parseMemorySamples(readText(join(folder, 'worker-memory.json'), []));
  const last = swapBase(kept?.swap ?? [], Date.now());
  return { ...work, estimate: estimate(kept?.samples ?? []).bytes, pending: kept?.reserves.filter((r) => jobs.includes(r.job)).length ?? 0, lastSwapped: last?.swapped ?? null, lastSwappedAt: last?.at ?? null };
}
const USAGE_BY: LimitedBy[] = ['usage-5h', 'usage-7d', 'usage-window', 'model-window', 'account', 'usage-lines'];

// The host limit: the lowest of host.json's ceiling, what memory, load and disk allow beside the working workers, and the usage terms (account-usage.mts). Critical memory pressure, swap growing beyond SWAP_RATE, SWAP_BURST and SWAP_DRIFT allow, CPU use above holdCpuPct (where unreadable, a load at or above holdLoadPerCore x cores) and disk at the floor hold every start, except that with no worker at work (active) and none starting, a processor above its hold line, but not past hardCpuPct (hardLoadPerCore), allows one; warn pressure, which a busy Mac shows most of the time, holds none. Pure. machine null: unreadable, so the limit is at most FALLBACK. working counts the slots held (worker jobs, Orca's and the unfinished runs); active, those of them a worker works in, none of it waiting for its owner or taken, plus a run claimed this poll; others, those of them on another agent than the candidate's, which its usage terms leave out; pending, the reserved starts whose worker's session tree has no sample yet, each of which takes one estimate, since its worker has not grown yet. config null: host.json is invalid, so nothing starts. candidate: the start's agent and model, whose agent's burn is burn; null takes no usage term. lines: each agent's usage lines of the user config.
export function admit(input: { machine: Machine | null; memory: { estimate: number; pending: number; lastSwapped: number | null; lastSwappedAt: number | null }; usage: Usage; burn: Burn; config: HostConfig | null; working: number; active: number; others: number; candidate: Candidate | null; lines: Record<Agent, Lines>; diskFloor: number; now: number }): Decision {
  const { machine: m, memory, usage, working, diskFloor, now } = input;
  const config = input.config ?? DEFAULTS;
  const ceiling = input.config === null ? 0 : Math.min(MAX_WORKERS, config.maxWorkers === 'auto' ? (m?.cores ?? FALLBACK) : config.maxWorkers);
  const terms: Term[] = [{ value: ceiling, by: 'ceiling', reason: input.config === null ? 'host.json is invalid' : `ceiling ${ceiling}${config.maxWorkers === 'auto' ? ' (cores)' : ''}` }];
  const numbers: string[] = [`${working} worker jobs running`, `estimate ${gib(memory.estimate)}`];
  if (!m) terms.push({ value: FALLBACK, by: 'memory', reason: `machine unreadable, at most ${FALLBACK}` });
  else {
    const reserve = (config.reservePct / 100) * m.total;
    const room = memoryRoom(m, config, memory);
    const { swap, over } = swapOver(m, memory.lastSwapped, memory.lastSwappedAt, now);
    const busy = cpuOver(m, config.holdCpuPct, config.holdLoadPerCore);
    // Other programs' processor use must not keep CedarLoom from working at all.
    const alone = mayRunAlone(m, config, input.active, memory.pending);
    const refusals: Term[] = [
      ...[...pressed(m), ...memoryOver(m, config.compressorPct, config.minFreeMiB)].map((reason) => ({ value: working, by: 'memory' as const, reason })),
      ...over.map((reason) => ({ value: working, by: 'memory' as const, reason })),
      ...(alone ? [] : busy.map((reason) => ({ value: working, by: m.cpu === null ? 'load' as const : 'cpu' as const, reason }))),
      ...(m.diskFree <= diskFloor ? [{ value: working, by: 'disk' as const, reason: `free disk ${gib(m.diskFree)} at or below ${gib(diskFloor)}` }] : []),
    ];
    if (alone && busy.length) terms.push({ value: working + 1, by: 'busy', reason: `${busy[0]}; one worker may run although the processor is busy` });
    terms.push(refusals[0] ?? { value: working + room, by: 'memory', reason: `memory for ${room} more (${gib(m.available)} available, ${gib(reserve)} reserve${memory.pending ? `, ${memory.pending} starts not yet measured` : ''})` });
    numbers.push(
      `free ${gib(m.free)}`,
      `available ${gib(m.available)} of ${gib(m.total)}`,
      ...(m.compressor === null ? [] : [`compressor ${gib(m.compressor)}`]),
      `pressure ${m.pressure === null ? 'not read' : PRESSURE[m.pressure]}`,
      swap,
      ...(m.cpu === null ? [] : [`cpu ${pct(m.cpu)} busy`]),
      `load ${m.load.toFixed(1)} of ${m.cores} cores`,
      `disk ${gib(m.diskFree)} free`,
    );
  }
  const u = usageTerms(usage, input.burn, input.candidate, now, input.lines);
  // A usage term counts the candidate agent's workers: the workers on other agents come on top.
  terms.push(...u.terms.map((t) => ({ ...t, value: input.others + t.value })));
  numbers.push(...u.numbers);
  const binding = terms.reduce((low, t) => (t.value < low.value ? t : low));
  return { limit: Math.max(0, binding.value), limitedBy: binding.by, reason: `${binding.by}: ${binding.reason}`, numbers };
}

// Programs by their file, never a bare name; the C locale keeps their numbers plain. Five seconds each by default.
const program = (name: string, folders: string[]) => folders.filter((f) => isAbsolute(f)).map((f) => join(f, name)).find((path) => { try { return statSync(path).isFile(); } catch { return false; } });
const limits = (timeout: number) => ({ encoding: 'utf8', env: { LC_ALL: 'C' }, timeout, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true }) as const;
const run = (path: string, args: string[], timeout: number) => execFileSync(path, args, { ...limits(timeout), stdio: ['ignore', 'pipe', 'ignore'] });
const SYSTEM = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const systemProgram = (name: string) => { const path = program(name, SYSTEM); if (!path) throw new Error(`no ${name}`); return path; };
export const system = (name: string, args: string[], timeout = 5_000) => run(systemProgram(name), args, timeout);
// system, without waiting for the child.
export const systemStarted = async (name: string, args: string[], timeout: number) => (await promisify(execFile)(systemProgram(name), args, limits(timeout))).stdout;

// The CPU use window: from this process's newest counter reading at least CPU_MIN_MS old, else its oldest up to CPU_WINDOW_MS old, so a
// watcher's readings minutes apart each span a minute or more and a short burst decides no pause; without one, CPU_SAMPLE_MS measured now.
const CPU_MIN_MS = 60_000;
const CPU_WINDOW_MS = 10 * 60_000;
const CPU_SAMPLE_MS = 500;
type CpuTimes = { at: number; idle: number; total: number };
let cpuSeen: CpuTimes[] = [];
// os.cpus() reads every OS's per-core counters (Linux /proc/stat, where I/O wait counts in no field, macOS host_processor_info, Windows NtQuerySystemInformation).
const cpuTimes = (): CpuTimes => cpus().reduce((sum, { times: t }) => ({ at: sum.at, idle: sum.idle + t.idle, total: sum.total + t.user + t.nice + t.sys + t.idle + t.irq }), { at: Date.now(), idle: 0, total: 0 });
// The busy share of every core between two counter readings; null when no time passed or the counters went back.
export function cpuBusy(from: CpuTimes, to: CpuTimes): number | null {
  const total = to.total - from.total, idle = to.idle - from.idle;
  return total > 0 && idle >= 0 && idle <= total ? 1 - idle / total : null;
}
const readCpu = (): number | null => {
  try {
    let to = cpuTimes();
    const seen = cpuSeen.filter((c) => to.at - c.at <= CPU_WINDOW_MS);
    let from = seen.toReversed().find((c) => to.at - c.at >= CPU_MIN_MS) ?? seen[0];
    if (!from || to.at - from.at < CPU_SAMPLE_MS) {
      from = to;
      // The readers run synchronously, so the sample blocks this thread for its window.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, CPU_SAMPLE_MS);
      to = cpuTimes();
    }
    const base = from;
    cpuSeen = [...seen.filter((c) => c.at >= base.at), to];
    return cpuBusy(from, to);
  } catch { return null; }
};

// Keeps the counters now for a later CPU use window, without a wait for one, and gives no CPU use.
export const keepCpu = (): null => {
  try { const now = cpuTimes(); cpuSeen = [...cpuSeen.filter((c) => now.at - c.at <= CPU_WINDOW_MS), now]; } catch { /* the next window has no such start */ }
  return null;
};

// The raw readings of this machine: one ps call, on macOS one vm_stat and one sysctl call, and the usage readers of the given agents.
export type Readings = { platform: string; ps: () => string; vmStat: () => string; sysctl: () => string; procVmstat: () => string; usage: (agents: Agent[]) => AgentUsage[]; total: number; free: number; cpu: number | null; load: number; parallelism: number; diskFree: number; diskTotal: number };
export const readings = (accounts?: AccountsConfig, cpu: () => number | null = readCpu): Readings => {
  const disk = statfsSync(homedir());
  return {
    platform: process.platform,
    ps: () => system('ps', ['-A', '-o', 'pid=,ppid=,rss=,comm=']),
    vmStat: () => system('vm_stat', []),
    sysctl: () => system('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']),
    procVmstat: () => readFileSync('/proc/vmstat', 'utf8'),
    usage: (agents) => readAccounts(agents, accounts),
    total: totalmem(),
    free: freemem(),
    cpu: cpu(),
    load: loadavg()[0] ?? NaN,
    parallelism: availableParallelism(),
    diskFree: disk.bavail * disk.bsize,
    diskTotal: disk.blocks * disk.bsize,
  };
};

// The machine's state from its readings; throws on any reading it cannot trust.
export function machineOf(r: Readings): Machine {
  const sane = (n: number, what: string) => { if (!(Number.isFinite(n) && n >= 0)) throw new Error(`${what} unreadable`); return n; };
  const base = { total: sane(r.total, 'total memory'), load: sane(r.load, 'load average'), diskFree: sane(r.diskFree, 'free disk') };
  const cores = Math.max(1, sane(r.parallelism, 'cores'));
  // A broken CPU reading falls back to the load average, never holds by itself.
  const cpu = typeof r.cpu === 'number' && r.cpu >= 0 && r.cpu <= 1 ? r.cpu : null;
  if (r.platform === 'darwin') return { ...base, ...parseVmStat(r.vmStat()), pressure: parseSysctl(r.sysctl()), cpu, cores };
  // shortcut: Linux reads no pressure level and takes swap pages as 4 KiB; read /proc/pressure/memory and the page size when workers run on large-page Linux machines.
  if (r.platform === 'linux') {
    const vm = r.procVmstat();
    const free = sane(r.free, 'free memory');
    return { ...base, available: free, free, compressor: null, pressure: null, swapped: (count(vm, /^pswpout (\d+)$/m, '/proc/vmstat pswpout') - count(vm, /^pswpin (\d+)$/m, '/proc/vmstat pswpin')) * 4096, cpu, cores };
  }
  // shortcut: Windows reads no swap, so swap growth holds no start there; read the page file's use once workers run on Windows hosts.
  // Windows reports no load average, so without CPU use nothing would hold a start: the machine counts as unreadable.
  if (r.platform === 'win32') {
    if (cpu === null) throw new Error('cpu use unreadable');
    const free = sane(r.free, 'free memory');
    return { ...base, available: free, free, compressor: null, pressure: null, swapped: 0, cpu, cores };
  }
  throw new Error(`no readings on ${r.platform}`);
}

// Whether running follow-ups pause past a hard machine-wide threshold, or paused follow-ups resume once every reading recovers below
// the start-hold thresholds (hysteresis between hard and hold prevents flapping). Pure. Unreadable machine: pauses none and resumes the
// paused ones, since nothing would tell when to.
export function followUpThrottle(machine: Machine | null, config: HostConfig | null, followUps: { job: string; paused?: boolean }[]): { action: 'pause' | 'resume' | 'none'; jobs: string[]; reason: string | null } {
  if (!machine) {
    const jobs = followUps.filter((f) => f.paused).map((f) => f.job);
    return jobs.length ? { action: 'resume', jobs, reason: 'machine unreadable' } : { action: 'none', jobs: [], reason: null };
  }
  const cfg = config ?? DEFAULTS;
  const hard = [
    ...pressed(machine),
    ...memoryOver(machine, cfg.hardCompressorPct, cfg.hardMinFreeMiB),
    ...cpuOver(machine, cfg.hardCpuPct, cfg.hardLoadPerCore),
  ];
  if (hard.length) {
    const jobs = followUps.filter((f) => !f.paused).map((f) => f.job);
    return { action: jobs.length ? 'pause' : 'none', jobs, reason: hard.join(', ') };
  }
  const recovered = !memoryOver(machine, cfg.compressorPct, cfg.minFreeMiB).length
    && !cpuOver(machine, cfg.holdCpuPct, cfg.holdLoadPerCore).length;
  if (recovered) {
    const jobs = followUps.filter((f) => f.paused).map((f) => f.job);
    if (!jobs.length) return { action: 'none', jobs: [], reason: null };
    const summary = [`free ${gib(machine.free)}`, ...(machine.compressor === null ? [] : [`compressor ${gib(machine.compressor)}`]), ...(machine.cpu === null ? [] : [`cpu ${pct(machine.cpu)} busy`]), `load ${machine.load.toFixed(1)} of ${machine.cores} cores`].join(', ');
    return { action: 'resume', jobs, reason: summary };
  }
  return { action: 'none', jobs: [], reason: null };
}

// Reads host.json from folder, returning DEFAULTS when absent and null when invalid or unreadable.
export function readHost(folder: string): HostConfig | null {
  try {
    let text: string | null = null;
    try { text = readFileSync(join(folder, 'host.json'), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    return parseHost(text);
  } catch { return null; }
}

// Reads host.json and the machine's memory, compressor, swap, CPU use, load and disk without ps or usage readers. Never throws.
export function measureMachine(folder: string, read: () => Readings = readings): { config: HostConfig | null; machine: Machine | null } {
  const config = readHost(folder);
  let machine: Machine | null = null;
  try { machine = machineOf(read()); } catch { /* unreadable machine */ }
  return { config, machine };
}

// Reads the machine's memory, compressor, swap, CPU use, load and disk once; null when unreadable.
export function readMachine(read: () => Readings = readings): Machine | null {
  try { return machineOf(read()); } catch { return null; }
}

// taken: the agent sessions' samples; other: the largest process tree outside them (parsePs).
export type Measured = { config: HostConfig | null; machine: Machine | null; taken: { pid: number; bytes: number }[]; other: Tree | null; usage: Usage; notes: string[] };

const readText = (file: string, notes: string[]) => {
  try { return readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') notes.push(`${file} unreadable`);
    return null;
  }
};

// The readings that take time (host.json, the machine, ps and the usage of agents), taken before the host lock. Never throws: what fails is noted.
export function measure(folder: string, agents: Agent[], read: () => Readings = readings): Measured {
  const notes: string[] = [];
  let config: HostConfig | null = null, r: Readings | null = null, machine: Machine | null = null, taken: Measured['taken'] = [], other: Tree | null = null;
  const hostText = () => {
    try { return readFileSync(join(folder, 'host.json'), 'utf8'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error(`host.json unreadable (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
    }
  };
  try { config = parseHost(hostText()); } catch (e) { notes.push((e as Error).message); }
  try { r = read(); machine = machineOf(r); } catch (e) { notes.push(`measuring failed: ${(e as Error).message}`); }
  try { if (r) ({ sessions: taken, other } = parsePs(r.ps())); } catch (e) { notes.push(`no memory samples: ${(e as Error).message}`); }
  const usage: Usage = (config ?? DEFAULTS).usage === false ? { state: 'off', why: 'usage.enabled is false' }
    : { state: 'on', agents: r ? r.usage(agents) : agents.map((agent) => ({ agent, reader: 'capacity.mts', state: 'unknown', why: 'measuring failed' })) };
  return { config, machine, taken, other, usage, notes };
}

const save = (file: string, value: unknown, notes: string[]) => {
  try {
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, `${JSON.stringify(value)}\n`);
  } catch (e) { notes.push(`${file} not saved (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`); }
};

const usageSamples = (folder: string, notes: string[]): UsageSamples => parseUsageSamples(readText(join(folder, 'usage-samples.json'), notes)) ?? {};
// Keeps each agent's reading in usage-samples.json, paired with its own workers (byAgent) for its burn, and each one kept, at least
// PAIR_MIN_MS after the last, in the 24-hour history of usage.jsonl. Off or unknown usage writes nothing and keeps the last reading.
function keepUsage(folder: string, usage: Usage, byAgent: Partial<Record<Agent, number>>, at: number, notes: string[]) {
  if (usage.state !== 'on') return;
  const next = usageSamples(folder, notes);
  let changed = false;
  for (const h of usage.agents) {
    const snapshot = snapshotOf(h, byAgent[h.agent] ?? 0, at);
    if (!snapshot) continue;
    const samples = nextUsageSamples(next[h.agent] ?? { reading: null, samples: [] }, snapshot);
    if (samples.reading !== snapshot) continue;
    next[h.agent] = samples;
    changed = true;
    const file = join(folder, 'usage.jsonl');
    try { keepReading(file, pastUsage(h.agent, snapshot)); } catch (e) { notes.push(`${file} not saved (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`); }
  }
  if (changed) save(join(folder, 'usage-samples.json'), next, notes);
}
// The poll's own usage reading, so the history has no hole while no start asks for one: of the agents whose kept reading is PAIR_MIN_MS
// old, at most once in that time, as an agent whose reader gives no windows never has one. Returns what failed.
let usageAsked = -Infinity;
export function pollUsage(folder: string, agents: Agent[], byAgent: Partial<Record<Agent, number>>, read: (agents: Agent[]) => AgentUsage[], now = Date.now()): string[] {
  const notes: string[] = [];
  if (now - usageAsked < PAIR_MIN_MS || (readHost(folder) ?? DEFAULTS).usage === false) return notes;
  const kept = usageSamples(folder, notes);
  const due = agents.filter((a) => now - (kept[a]?.reading?.at ?? -Infinity) >= PAIR_MIN_MS);
  if (!due.length) return notes;
  usageAsked = now;
  keepUsage(folder, { state: 'on', agents: read(due) }, byAgent, now, notes);
  return notes;
}

// The decision of the host-limit precheck from what measure() read and the files of the host lock folder, whose samples, swap counter and usage readings it saves. byAgent: the working workers on each agent, which that agent's usage sample counts. lines: each agent's usage lines of the user config. candidates: the run's role in the order its start tries them (account-usage.mts routed()); the first one that fits is the start's, and the limit is its own, else the last one's. jobs: the jobs whose workers may still run, whose reserves count. Never throws. A start it admits is charged to memory only once reserved (reserved()). A line held by memory names the largest process tree outside the sessions, for the owner to free.
export function capacity<C extends Candidate>(input: { folder: string; working: number; active: number; byAgent: Partial<Record<Agent, number>>; lines: Record<Agent, Lines>; diskFloor: number; candidates: C[]; jobs: string[] }, measured: Measured, now: () => number = Date.now): Room & { fits: boolean; line: string; candidate: C | null } {
  const { folder, working, active, byAgent, lines, diskFloor, candidates, jobs } = input;
  const { config, machine, taken, other, usage } = measured;
  const notes = [...measured.notes];
  const memoryFile = join(folder, 'worker-memory.json');
  const memoryText = readText(memoryFile, notes), parsed = parseMemorySamples(memoryText);
  if (memoryText !== null && !parsed) notes.push('worker-memory.json empty or corrupt, estimate from the seed');
  const kept = parsed ?? { swap: [], reserves: [], matched: [], samples: [] };
  const at = now();
  // A reserve ends once a session tree first sampled at or after its start stands for its worker, or once its job no longer runs. Each tree stands for one reserve, the oldest first, also across prechecks (matched).
  // shortcut: a chat started after a reserve can stand for its worker; link the tree to the worker by its working folder if that admits too many.
  const firsts = new Map<number, number>();
  for (const s of [...kept.samples, ...taken.map(({ pid }) => ({ pid, at }))]) firsts.set(s.pid, Math.min(firsts.get(s.pid) ?? Infinity, s.at));
  const trees = [...firsts].filter(([pid]) => !kept.matched.includes(pid)).sort((a, b) => a[1] - b[1]);
  const matched = kept.matched.filter((pid) => firsts.has(pid));
  const reserves = kept.reserves.filter((r) => jobs.includes(r.job)).sort((a, b) => a.at - b.at).filter((r) => {
    const i = trees.findIndex(([, first]) => first >= r.at);
    if (i >= 0) matched.push(...trees.splice(i, 1).map(([pid]) => pid));
    return i < 0;
  });
  const usageKept = usageSamples(folder, notes);
  const guess = estimate(kept.samples);
  const base = swapBase(kept.swap, at);
  const tried: { c: C | null; d: Decision }[] = [];
  for (const c of candidates.length ? candidates : [null]) {
    const d = admit({ machine, memory: { estimate: guess.bytes, pending: reserves.length, lastSwapped: base?.swapped ?? null, lastSwappedAt: base?.at ?? null }, usage, burn: burn(c ? (usageKept[c.agent]?.samples ?? []) : []), config, working, active, others: c ? Object.entries(byAgent).reduce((sum, [h, n]) => sum + (h === c.agent ? 0 : n ?? 0), 0) : 0, candidate: c, lines, diskFloor, now: at });
    tried.push({ c, d });
    // Only a usage term differs between candidates: past any other, the next one is held alike.
    if (working < d.limit || !USAGE_BY.includes(d.limitedBy)) break;
  }
  const { c: chosen, d: decision } = tried.at(-1) as { c: C | null; d: Decision };
  const fits = working < decision.limit;
  const swap = machine ? [...kept.swap.filter((r) => base !== null && r.at >= base.at), { swapped: machine.swapped, at }] : kept.swap;
  const samples = [...kept.samples, ...taken.map(({ pid, bytes }) => ({ pid, bytes, at }))].slice(-KEPT);
  // A matched tree is kept while its samples are: one whose samples aged out can no longer look new.
  save(memoryFile, { swap, reserves, matched: matched.filter((pid) => samples.some((s) => s.pid === pid)), samples }, notes);
  keepUsage(folder, usage, byAgent, at, notes);
  const named = (c: Candidate | null) => (c ? `${c.agent} ${c.model}` : 'any model');
  // A term other than usage is the same for every candidate: its line leads with that cause, without an agent and model.
  const decisions = USAGE_BY.includes(decision.limitedBy) ? `host: ${tried.map(({ c, d }) => `${named(c)}: limit ${d.limit}${working < d.limit ? '' : ', full'}; ${d.reason}`).join('; ')}` : decision.reason;
  const held = !fits && decision.limitedBy === 'memory' ? other : null;
  const largest = held ? [`largest process tree outside the workers: ${held.name} (${gib(held.bytes)})`] : [];
  const line = `${decisions}; ${[...decision.numbers, ...largest, ...usageNumbers(usage)].join(', ')}, ${taken.length} agent sessions measured, estimate from ${guess.from === 'seed' ? 'the seed' : `${guess.workers} sampled sessions (p90)`}${notes.length ? `; ${notes.join('; ')}` : ''}`;
  return { limit: decision.limit, fits, limitedBy: decision.limitedBy, reason: decision.reason, other: held, line, candidate: fits ? chosen : null };
}

// Charges a reserved start of job, begun at at, to memory until its worker's session tree is sampled (capacity()): called under the host lock once its prompt file exists.
export function reserved(folder: string, at: number, job: string): void {
  const file = join(folder, 'worker-memory.json');
  const kept = parseMemorySamples(readText(file, [])) ?? { swap: [], reserves: [], matched: [], samples: [] };
  save(file, { ...kept, reserves: [...kept.reserves, { at, job }] }, []);
}

// At a job's end, stops the running containers its worktree's tools started (jobContainers): only those whose folder label is in the
// worktree CedarLoom made for the job, on the user config's containerEngine, else on Podman and Docker where on PATH, where an engine
// that does not answer (such as Docker Desktop not running) is no failure. A finished worker's app containers would hold memory no
// worker uses until the job's cleanup removes them. Returns those it stopped and a line for each it did not.
export function endContainers(worktree: string, containerEngine: string | null): { stopped: string[]; kept: string[] } {
  if (containerEngine !== null) return stopContainers(jobContainers([worktree], [containerEngine]));
  return stopContainers({ ...jobContainers([worktree]), kept: [] });
}

// The jobs that have waited idleMinutes (for an answer, their usage limit or set aside), each once until it works again: their running
// containers stop (endContainers), and the worker's dev container tools start them again when it works on. idle: each job's first
// poll waiting, Infinity once returned; a job that works or is gone leaves it.
export function idleJobs(jobs: { job: string; runs: boolean }[], idle: Map<string, number>, now: number, idleMinutes: number): string[] {
  const due: string[] = [];
  for (const { job, runs } of jobs) {
    const since = idle.get(job);
    if (runs) idle.delete(job);
    else if (since === undefined) idle.set(job, now);
    else if (now - since >= idleMinutes * 60_000) { idle.set(job, Infinity); due.push(job); }
  }
  for (const job of idle.keys()) if (!jobs.some((j) => j.job === job)) idle.delete(job);
  return due;
}
