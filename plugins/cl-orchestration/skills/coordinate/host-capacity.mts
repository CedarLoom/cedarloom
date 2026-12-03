// How many workers this machine takes now (orca.md, Host limit): measures each agent session's process tree and the machine's free memory, swap, load and disk, adds the usage terms of account-usage.mts and decides with admit(), up to host.json's maxWorkers.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem, homedir, loadavg, totalmem } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { burn, nextUsageSamples, parseUsageSamples, snapshotOf, usageOf, usageTerms, type Burn, type Usage, type UsageTerm } from './account-usage.mts';

// The most workers host.json's maxWorkers may allow, and the clamp of "auto".
export const HARD_MAX = 64;
// The limit when the machine cannot be read.
export const FALLBACK = 2;
// A new worker's memory before MIN_WORKERS workers were sampled.
export const SEED = 3 * 2 ** 30;
const MIN_WORKERS = 5;
// Every agent session on the host gives a sample per precheck, so 2000 hold a few dozen prechecks of a busy host.
const KEPT = 2000;
// shortcut: a start reserved within RAMP_MS counts one estimate against available memory, since its worker has not grown yet; measure the started workers' own trees if starts still swap.
export const RAMP_MS = 15 * 60_000;
// The swap growth since a reading that holds every start: more than SWAP_RATE for each minute of the span (at least one) and more than SWAP_BURST plus SWAP_DRIFT for each minute, so a long gap between prechecks neither dilutes a squeeze nor holds slow growth. A busy Mac's swap swings by up to about 3 GiB in a minute and 4.3 GiB over a few, and back.
export const SWAP_RATE = 4 * 2 ** 30;
export const SWAP_BURST = 8 * 2 ** 30;
export const SWAP_DRIFT = (4 * 2 ** 30) / 60;
// macOS kern.memorystatus_vm_pressure_level: normal, warn, critical.
const PRESSURE: Record<number, string> = { 1: 'normal', 2: 'warn', 4: 'critical' };
// shortcut: every claude or codex session on the host is sampled for the memory estimate (chats and bots too), and an npm install, which runs as node, is not; narrow to worker trees once ps can tell them apart. No session takes a slot: the worker jobs do (precheck.mjs workerJobs).
const AGENTS = ['claude', 'codex'];

// cores: performance cores, or every core where the platform names none, for the ceiling; allCores: every core, for the load.
// swapped: bytes swapped out less bytes swapped in since the machine started, which rises as swap fills; the swap-out counter alone also counts the pages a busy machine cycles through swap.
export type Machine = { available: number; total: number; pressure: number | null; swapped: number; load: number; cores: number; allCores: number; diskFree: number };
// projects: host.json's cap of one project's workers, by project name.
export type HostConfig = { maxWorkers: number | 'auto'; reservePct: number; usage: 'auto' | false; weeklyReservePct: number; projects: Record<string, number> };
export const DEFAULTS: HostConfig = { maxWorkers: 'auto', reservePct: 10, usage: 'auto', weeklyReservePct: 10, projects: {} };
// A project's name, the <project> of its bot cl-<project>, read as a repository name is (approval.mjs), and an issue as <owner/repo>#<n>.
export const PROJECT = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
export const ISSUE = /^[\w.-]+\/[\w.-]+#\d+$/;
// shortcut: a sample names its tree by pid, so a reused pid joins two workers' peaks into one; add the start time if that skews the estimate.
export type Sample = { pid: number; bytes: number; at: number };
// swap: the swap readings of the prechecks of the last minute, oldest first, after the newest one older than that; none before the first precheck, which counts as no growth. admitted: when each recent start was reserved.
export type MemorySamples = { swap: { swapped: number; at: number }[]; admitted: number[]; samples: Sample[] };
export type LimitedBy = 'ceiling' | 'memory' | 'load' | 'disk' | UsageTerm['by'];
// ownUsage: the usage terms alone, which depend on the start's model and agent, allow no start beside the working workers.
export type Decision = { limit: number; limitedBy: LimitedBy; reason: string; numbers: string[]; ownUsage: boolean };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

const count = (text: string, pattern: RegExp, what: string): number => {
  const n = Number(pattern.exec(text)?.[1] ?? NaN);
  if (!Number.isSafeInteger(n)) throw new Error(`${what} unreadable`);
  return n;
};

// One sample per agent session, from `ps -A -o pid=,ppid=,rss=,comm=` (rss in KiB): the resident memory of the session's process and all its descendants, its builds and tests included. A session started inside another one counts with the outer tree.
export function parsePs(text: string): { pid: number; bytes: number; codex: boolean }[] {
  const rows = text.split('\n').filter((line) => line.trim()).map((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/.exec(line);
    if (!found) throw new Error('ps output unreadable');
    const [, pid, ppid, kib, comm] = found;
    const name = String(comm).trim().split('/').at(-1) ?? '';
    return { pid: Number(pid), ppid: Number(ppid), bytes: Number(kib) * 1024, agent: AGENTS.includes(name), codex: name === 'codex' };
  });
  if (!rows.length) throw new Error('ps output empty');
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
  return rows.filter((row) => row.agent && !insideAgent(row)).map((root) => {
    let bytes = 0;
    const seen = new Set<number>(), todo = [root];
    for (let row = todo.pop(); row; row = todo.pop()) {
      if (seen.has(row.pid)) continue;
      seen.add(row.pid);
      bytes += row.bytes;
      todo.push(...(children.get(row.pid) ?? []));
    }
    return { pid: root.pid, bytes, codex: root.codex };
  }).filter(({ bytes }) => bytes > 0);
}

// { available, swapped } of `vm_stat`: free, inactive and purgeable pages count as available; swapped is the swap-outs less the swap-ins, in bytes.
export function parseVmStat(text: string): { available: number; swapped: number } {
  const page = count(text, /page size of (\d+) bytes/, 'vm_stat page size');
  if (page <= 0) throw new Error('vm_stat page size unreadable');
  const pages = (name: string) => count(text, new RegExp(`^Pages ${name}:\\s+(\\d+)\\.$`, 'm'), `vm_stat ${name} pages`);
  return { available: (pages('free') + pages('inactive') + pages('purgeable')) * page, swapped: (count(text, /^Swapouts:\s+(\d+)\.$/m, 'vm_stat swapouts') - count(text, /^Swapins:\s+(\d+)\.$/m, 'vm_stat swapins')) * page };
}

// { pressure, cores } of `sysctl -n kern.memorystatus_vm_pressure_level hw.perflevel0.logicalcpu`; cores is null where the second name is missing (a Mac without performance levels).
export function parseSysctl(text: string): { pressure: number; cores: number | null } {
  const found = /^(\d+)\n(?:(\d+)\n?)?$/.exec(text);
  const pressure = Number(found?.[1]), cores = found?.[2] === undefined ? null : Number(found[2]);
  if (!(pressure in PRESSURE) || (cores !== null && cores < 1)) throw new Error('sysctl output unreadable');
  return { pressure, cores };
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
  const top = known(doc ?? null, ['maxWorkers', 'memory', 'usage', 'projects'], '');
  const memory = known(top['memory'], ['reservePct'], 'memory.'), usage = known(top['usage'], ['enabled', 'weeklyReservePct'], 'usage.');
  const share = (v: unknown, at: string) => { if (v === undefined) return 10; if (!whole(v) || v > 90) throw new Error(`host.json ${at} must be a whole number from 0 to 90`); return v; };
  const max = top['maxWorkers'];
  if (!(max === undefined || max === 'auto' || (whole(max) && max >= 1 && max <= HARD_MAX))) throw new Error(`host.json maxWorkers must be "auto" or a whole number from 1 to ${HARD_MAX}`);
  if (!(usage['enabled'] === undefined || usage['enabled'] === 'auto' || usage['enabled'] === false)) throw new Error('host.json usage.enabled must be "auto" or false');
  const projects: Record<string, number> = {};
  for (const [name, cap] of Object.entries(known(top['projects'], Object.keys(isObject(top['projects']) ? top['projects'] : {}), 'projects.'))) {
    const at = `projects.${name}.`, { maxWorkers: most } = known(cap ?? null, ['maxWorkers'], at);
    if (!PROJECT.test(name) || !(whole(most) && most >= 1 && most <= HARD_MAX)) throw new Error(`host.json ${at}maxWorkers must be a whole number from 1 to ${HARD_MAX} under a project name`);
    // An own property also for a name such as __proto__.
    Object.defineProperty(projects, name, { value: most, enumerable: true, writable: true, configurable: true });
  }
  return { maxWorkers: max ?? 'auto', reservePct: share(memory['reservePct'], 'memory.reservePct'), usage: usage['enabled'] ?? 'auto', weeklyReservePct: share(usage['weeklyReservePct'], 'usage.weeklyReservePct'), projects };
}

// worker-memory.json; a missing, empty or corrupt file gives null, so the estimate falls back to the seed.
export function parseMemorySamples(text: string | null): MemorySamples | null {
  let doc: unknown;
  try { doc = JSON.parse(text ?? ''); } catch { return null; }
  if (!isObject(doc)) return null;
  const { swap, admitted, samples } = doc;
  if (!Array.isArray(swap) || !swap.every((r: unknown) => isObject(r) && Number.isSafeInteger(r['swapped']) && whole(r['at'])) || !Array.isArray(admitted) || !admitted.every(whole) || !Array.isArray(samples)) return null;
  if (!samples.every((s: unknown) => isObject(s) && whole(s['pid']) && whole(s['bytes']) && (s['bytes'] as number) > 0 && whole(s['at']))) return null;
  return { swap: swap as MemorySamples['swap'], admitted, samples: samples as Sample[] };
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

// The host limit: the lowest of host.json's ceiling, what memory, load and disk allow beside the working workers, and the usage terms (account-usage.mts). Critical memory pressure, swap growing beyond SWAP_RATE, SWAP_BURST and SWAP_DRIFT allow, a load at or above every core and disk at the floor hold every start; warn pressure, which a busy Mac shows most of the time, holds none. Pure. machine null: unreadable, so the limit is at most FALLBACK. working counts the worker jobs, Orca's and the unfinished runs; pending, the starts reserved within RAMP_MS. config null: host.json is invalid, so nothing starts. model: the start's model, codex for a Codex start, or null for the agent's default.
export function admit(input: { machine: Machine | null; memory: { estimate: number; pending: number; lastSwapped: number | null; lastSwappedAt: number | null }; usage: Usage; burn: Burn; config: HostConfig | null; working: number; model: string | null; diskFloor: number; now: number }): Decision {
  const { machine: m, memory, usage, working, diskFloor, now } = input;
  const config = input.config ?? DEFAULTS;
  const ceiling = input.config === null ? 0 : Math.min(HARD_MAX, config.maxWorkers === 'auto' ? (m?.cores ?? FALLBACK) : config.maxWorkers);
  const terms: Term[] = [{ value: ceiling, by: 'ceiling', reason: input.config === null ? 'host.json is invalid' : `ceiling ${ceiling}${config.maxWorkers === 'auto' ? ' (performance cores)' : ''}` }];
  const numbers: string[] = [`${working} worker jobs running`, `estimate ${gib(memory.estimate)}`];
  if (!m) terms.push({ value: FALLBACK, by: 'memory', reason: `machine unreadable, at most ${FALLBACK}` });
  else {
    const reserve = (config.reservePct / 100) * m.total;
    const room = Math.max(0, Math.floor((m.available - reserve) / memory.estimate) - memory.pending);
    // No earlier reading, shrinking swap or a counter that restarted counts as no growth.
    const { lastSwapped: last, lastSwappedAt: lastAt } = memory;
    const minutes = last === null || lastAt === null ? null : Math.max(0, (now - lastAt) / 60_000);
    const grown = last === null || minutes === null ? 0 : Math.max(0, m.swapped - last);
    const allowed = minutes === null ? Infinity : Math.min(SWAP_RATE * Math.max(1, minutes), SWAP_BURST + SWAP_DRIFT * minutes);
    const swap = minutes === null ? 'no earlier swap reading' : `swap grew ${gib(grown)} in ${minutes.toFixed(1)} min`;
    const refusals: Term[] = [
      ...(m.pressure !== null && m.pressure >= 4 ? [{ value: working, by: 'memory' as const, reason: `memory pressure ${PRESSURE[m.pressure]}` }] : []),
      ...(grown > allowed ? [{ value: working, by: 'memory' as const, reason: `${swap}, over ${gib(allowed)}` }] : []),
      ...(m.load >= m.allCores ? [{ value: working, by: 'load' as const, reason: `load ${m.load.toFixed(1)} at or above ${m.allCores} cores` }] : []),
      ...(m.diskFree <= diskFloor ? [{ value: working, by: 'disk' as const, reason: `free disk ${gib(m.diskFree)} at or below ${gib(diskFloor)}` }] : []),
    ];
    terms.push(refusals[0] ?? { value: working + room, by: 'memory', reason: `memory for ${room} more (${gib(m.available)} available, ${gib(reserve)} reserve${memory.pending ? `, ${memory.pending} recent starts` : ''})` });
    numbers.push(`available ${gib(m.available)} of ${gib(m.total)}`, `pressure ${m.pressure === null ? 'not read' : PRESSURE[m.pressure]}`, swap, `load ${m.load.toFixed(1)} of ${m.allCores} cores`, `disk ${gib(m.diskFree)} free`);
  }
  const u = usageTerms(usage, input.burn, config.weeklyReservePct, input.model, now);
  terms.push(...u.terms);
  numbers.push(...u.numbers);
  const binding = terms.reduce((low, t) => (t.value < low.value ? t : low));
  return { limit: Math.max(0, binding.value), limitedBy: binding.by, reason: [u.lead, `${binding.by}: ${binding.reason}`].filter(Boolean).join('; '), numbers, ownUsage: u.terms.some((t) => t.value <= working) };
}

// A start the host could not take yet: its project (<project>), its issue, when it was first and last asked for, and its project's running workers then.
export type Want = { project: string; issue: string; first: number; last: number; running: number };
// The pick sweep runs every 30 minutes: a want not asked for again within about two sweeps is gone.
export const WANT_TTL_MS = 65 * 60_000;

// wants.json; a missing, empty or corrupt file gives no wants.
export function parseWants(text: string | null): Want[] | null {
  let doc: unknown;
  try { doc = JSON.parse(text ?? ''); } catch { return null; }
  if (!isObject(doc) || !Array.isArray(doc['wants'])) return null;
  const valid = doc['wants'].every((w: unknown) => isObject(w) && typeof w['project'] === 'string' && PROJECT.test(w['project']) && typeof w['issue'] === 'string' && ISSUE.test(w['issue']) && whole(w['first']) && whole(w['last']) && whole(w['running']));
  return valid ? (doc['wants'] as Want[]) : null;
}

// The fair share of the free slots: each free slot in turn goes to the project with ready work and the fewest running workers, counting the slots dealt before it; a tie goes to the oldest want. A project at its host.json cap gets none, and a project alone with ready work gets every slot. Pure. wants: the kept ones, which this start renews; running: its project's workers now. Returns whether this start takes a slot, the wants to keep, and why.
export function share(input: { wants: Want[]; project: string; issue: string; running: number; free: number; caps: Record<string, number>; now: number }): { fits: boolean; wants: Want[]; reason: string } {
  const { project, issue, running, free, caps, now } = input;
  const live = (w: Want) => w.last <= now && now - w.last <= WANT_TTL_MS;
  const mine = input.wants.find((w) => w.project === project && w.issue === issue && live(w));
  const wants = [
    ...input.wants.filter((w) => live(w) && !(w.project === project && w.issue === issue)).map((w) => (w.project === project ? { ...w, running } : w)),
    { project, issue, first: mine?.first ?? now, last: now, running },
  ];
  const capOf = (name: string) => (Object.hasOwn(caps, name) ? caps[name] : undefined);
  const cap = capOf(project);
  if (cap !== undefined && running >= cap) return { fits: false, wants, reason: `${project} runs ${running} of its host.json cap ${cap}` };
  if (free < 1) return { fits: false, wants, reason: 'no free slot' };
  // Per project: its running workers at its latest want, and its wants' first times, oldest first.
  const projects = new Map<string, { running: number; last: number; firsts: number[] }>();
  for (const w of wants) {
    const p = projects.get(w.project) ?? { running: w.running, last: w.last, firsts: [] };
    if (w.last > p.last) Object.assign(p, { running: w.running, last: w.last });
    p.firsts.push(w.first);
    projects.set(w.project, p);
  }
  for (const p of projects.values()) p.firsts.sort((a, b) => a - b);
  for (let slot = 0; slot < free; slot++) {
    const next = [...projects.entries()]
      .filter(([name, p]) => p.firsts.length > 0 && !(capOf(name) !== undefined && p.running >= (capOf(name) as number)))
      .sort(([, a], [, b]) => a.running - b.running || (a.firsts[0] as number) - (b.firsts[0] as number))[0];
    if (!next) break;
    if (next[0] === project) return { fits: true, wants, reason: `slot ${slot + 1} of ${free} free goes to ${project}, ${running} running` };
    next[1].running += 1;
    next[1].firsts.shift();
  }
  return { fits: false, wants, reason: `${free} free ${free === 1 ? 'slot goes' : 'slots go'} to projects with fewer running workers or older wants` };
}

// Programs by their file, never a bare name; the C locale keeps their numbers plain. Five seconds each.
const program = (name: string, folders: string[]) => folders.filter((f) => isAbsolute(f)).map((f) => join(f, name)).find((path) => { try { return statSync(path).isFile(); } catch { return false; } });
const run = (path: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(path, args, { encoding: 'utf8', env: { LC_ALL: 'C', ...env }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true });
const SYSTEM = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const system = (name: string, args: string[]) => { const path = program(name, SYSTEM); if (!path) throw new Error(`no ${name}`); return run(path, args); };

// The raw readings of this machine: one ps call, on macOS one vm_stat and one sysctl call, and one `cswap list --json` (null when cswap is not installed).
export type Readings = { platform: string; ps: () => string; vmStat: () => string; sysctl: () => string; procVmstat: () => string; cswap: () => string | null; total: number; free: number; load: number; parallelism: number; diskFree: number };
export const readings = (): Readings => {
  const disk = statfsSync(homedir());
  return {
    platform: process.platform,
    ps: () => system('ps', ['-A', '-o', 'pid=,ppid=,rss=,comm=']),
    vmStat: () => system('vm_stat', []),
    // A Mac without hw.perflevel0 prints the pressure level and fails on the second name: its output still counts.
    sysctl: () => { try { return system('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level', 'hw.perflevel0.logicalcpu']); } catch (e) { const out = (e as { stdout?: unknown }).stdout; if (typeof out === 'string' && out) return out; throw e; } },
    procVmstat: () => readFileSync('/proc/vmstat', 'utf8'),
    // cswap is a user tool: found in PATH's absolute folders, it reads its accounts under HOME.
    cswap: () => { const path = program('cswap', (process.env['PATH'] ?? '').split(delimiter)); return path ? run(path, ['list', '--json'], { HOME: homedir() }) : null; },
    total: totalmem(),
    free: freemem(),
    load: loadavg()[0] ?? NaN,
    parallelism: availableParallelism(),
    diskFree: disk.bavail * disk.bsize,
  };
};

// The machine's state from its readings; throws on any reading it cannot trust.
export function machineOf(r: Readings): Machine {
  const sane = (n: number, what: string) => { if (!(Number.isFinite(n) && n >= 0)) throw new Error(`${what} unreadable`); return n; };
  const base = { total: sane(r.total, 'total memory'), load: sane(r.load, 'load average'), diskFree: sane(r.diskFree, 'free disk') };
  const cores = Math.max(1, sane(r.parallelism, 'cores'));
  if (r.platform === 'darwin') { const { pressure, cores: performance } = parseSysctl(r.sysctl()); return { ...base, ...parseVmStat(r.vmStat()), pressure, cores: performance ?? cores, allCores: cores }; }
  // shortcut: Linux reads no pressure level, counts every core as a performance core and takes swap pages as 4 KiB; read /proc/pressure/memory, /sys/devices/cpu_core/cpus and the page size when bots run on hybrid or large-page Linux machines.
  if (r.platform === 'linux') {
    const vm = r.procVmstat();
    return { ...base, available: sane(r.free, 'free memory'), pressure: null, swapped: (count(vm, /^pswpout (\d+)$/m, '/proc/vmstat pswpout') - count(vm, /^pswpin (\d+)$/m, '/proc/vmstat pswpin')) * 4096, cores, allCores: cores };
  }
  throw new Error(`no readings on ${r.platform}`);
}

export type Measured = { config: HostConfig | null; machine: Machine | null; taken: { pid: number; bytes: number; codex: boolean }[]; usage: Usage; notes: string[] };

const readText = (file: string, notes: string[]) => {
  try { return readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') notes.push(`${file} unreadable`);
    return null;
  }
};

// The readings that take time (host.json, the machine, ps and cswap), taken before the host lock. Never throws: what fails is noted.
export function measure(folder: string, read: () => Readings = readings): Measured {
  const notes: string[] = [];
  let config: HostConfig | null = null, r: Readings | null = null, machine: Machine | null = null, taken: Measured['taken'] = [];
  const hostText = () => {
    try { return readFileSync(join(folder, 'host.json'), 'utf8'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error(`host.json unreadable (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
    }
  };
  try { config = parseHost(hostText()); } catch (e) { notes.push((e as Error).message); }
  try { r = read(); machine = machineOf(r); } catch (e) { notes.push(`measuring failed: ${(e as Error).message}`); }
  try { if (r) taken = parsePs(r.ps()); } catch (e) { notes.push(`no memory samples: ${(e as Error).message}`); }
  const usage = usageOf((config ?? DEFAULTS).usage, () => (r ? r.cswap() : null));
  return { config, machine, taken, usage, notes };
}

const save = (file: string, value: unknown, notes: string[]) => {
  const temp = `${file}.${randomUUID()}`;
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(temp, `${JSON.stringify(value)}\n`, { flag: 'wx' });
    renameSync(temp, file);
  } catch (e) { notes.push(`${file} not saved (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`); }
};

// The decision of the host-limit precheck from what measure() read and the files of the host lock folder, whose samples, swap counter, usage reading and, for a start that may reserve (wants), wants it saves. Never throws. A start it admits is charged to memory, and its want dropped, only once reserved (reserved()). running: the start's project's workers, part of working.
export function capacity(input: { folder: string; working: number; diskFloor: number; model: string | null; project: string; issue: string; running: number; wants: boolean }, measured: Measured, now: () => number = Date.now): { limit: number; fits: boolean; limitedBy: LimitedBy; line: string } {
  const { folder, working, diskFloor, model, project, issue, running } = input;
  const { config, machine, taken, usage } = measured;
  const notes = [...measured.notes];
  const memoryFile = join(folder, 'worker-memory.json'), usageFile = join(folder, 'usage-samples.json');
  const memoryText = readText(memoryFile, notes), parsed = parseMemorySamples(memoryText);
  if (memoryText !== null && !parsed) notes.push('worker-memory.json empty or corrupt, estimate from the seed');
  const kept = parsed ?? { swap: [], admitted: [], samples: [] };
  const at = now();
  const admitted = kept.admitted.filter((t) => t <= at && at - t < RAMP_MS);
  const usageKept = parseUsageSamples(readText(usageFile, notes)) ?? { reading: null, samples: [] };
  const guess = estimate(kept.samples);
  // Swap growth counts from the newest reading at least a minute old, else the oldest, so prechecks seconds apart still see a minute's growth.
  const base = [...kept.swap].reverse().find((r) => at - r.at >= 60_000) ?? kept.swap[0] ?? null;
  const decision = admit({ machine, memory: { estimate: guess.bytes, pending: admitted.length, lastSwapped: base?.swapped ?? null, lastSwappedAt: base?.at ?? null }, usage, burn: burn(usageKept.samples), config, working, model, diskFloor, now: at });
  const swap = machine ? [...kept.swap.filter((r) => base !== null && r.at >= base.at), { swapped: machine.swapped, at }] : kept.swap;
  save(memoryFile, { swap, admitted, samples: [...kept.samples, ...taken.map(({ pid, bytes }) => ({ pid, bytes, at }))].slice(-KEPT) }, notes);
  // Off or unknown usage writes no burn sample and keeps the last reading.
  // Codex sessions use no account: the burn's worker count leaves out every one ps sees, Codex chats too, so the burn errs high, toward fewer starts.
  const snapshot = snapshotOf(usage, Math.max(0, working - taken.filter((t) => t.codex).length), at);
  if (snapshot) save(usageFile, nextUsageSamples(usageKept, snapshot), notes);
  const wantsFile = join(folder, 'wants.json'), wantsText = readText(wantsFile, notes), keptWants = parseWants(wantsText);
  if (wantsText !== null && !keptWants) notes.push('wants.json empty or corrupt, no wants kept');
  // A start held by its own usage (its model's window, an account, Claude's usage where a Codex start would pass) could not use a slot: it keeps no want, so it holds none from another project.
  const own = working >= decision.limit && decision.ownUsage;
  const others = (keptWants ?? []).filter((w) => !(w.project === project && w.issue === issue));
  const dealt = own ? { fits: false, wants: others, reason: 'no want, as this start\'s own usage holds it' } : share({ wants: keptWants ?? [], project, issue, running, free: decision.limit - working, caps: (config ?? DEFAULTS).projects, now: at });
  if (input.wants) save(wantsFile, { wants: dealt.wants }, notes);
  const fits = dealt.fits;
  const line = `host: limit ${decision.limit}${working < decision.limit ? '' : ', full'}; ${decision.reason}; share: ${dealt.reason}; ${decision.numbers.join(', ')}, ${taken.length} agent sessions measured, estimate from ${guess.from === 'seed' ? 'the seed' : `${guess.workers} sampled sessions (p90)`}${notes.length ? `; ${notes.join('; ')}` : ''}`;
  return { limit: decision.limit, fits, limitedBy: decision.limitedBy, line };
}

// Charges a reserved start to memory for RAMP_MS and drops its want, its project's other wants counting one more running worker: called under the host lock once its prompt file exists.
export function reserved(folder: string, at: number, project: string, issue: string): void {
  const file = join(folder, 'worker-memory.json');
  const kept = parseMemorySamples(readText(file, [])) ?? { swap: [], admitted: [], samples: [] };
  save(file, { ...kept, admitted: [...kept.admitted, at] }, []);
  const wantsFile = join(folder, 'wants.json');
  const wants = parseWants(readText(wantsFile, [])) ?? [];
  save(wantsFile, { wants: wants.filter((w) => !(w.project === project && w.issue === issue)).map((w) => (w.project === project ? { ...w, running: w.running + 1 } : w)) }, []);
}
