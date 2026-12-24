// What CedarLoom uses on this machine (docs/watcher/index.md#resources): one process-table read, each process counted once in the most
// specific component that claims it, with the machine's memory and load around it.
import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, type Gate, gatesOf, keepCpu, machineOf, PRESSURE, psRows, readHost, readings, system, type Readings } from './capacity.mts';
import { executable } from '@cedarloom/shared/git';
import { workerTools } from '@cedarloom/providers/session/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
const { engine, jobContainers } = workerTools;

// A process of `ps -A -o pid=,ppid=,rss=,%cpu=,command=` (rss in KiB).
type Row = { pid: number; ppid: number; bytes: number; cpu: number; command: string };
// A job of jobs.json the watcher has not handled: its id and worktree name its processes.
type JobOf = { job: string; repo: string; number: number | null; agent: string | null; model: string | null; started: string; worktree: string | null };
type Use = { rssBytes: number; cpuPercent: number; processes: number };
type Component =
  | Use & { id: 'workers'; children: (Use & Omit<JobOf, 'worktree'>)[] }
  | Use & { id: 'watcher'; children: (Use & { id: 'supervisor' | 'run' | 'children' })[] }
  | Use & { id: 'app' | 'other'; children: [] }
  | Use & { id: 'sandbox'; vmBytes: number | null; shared: boolean | null; children: [] };
// The jobs' running containers and whether another container runs beside them, from the container engine.
type Containers = { ids: string[]; shared: boolean };
type Holds = { compressedBytes: number; freeBytes: number };
export type Resources = { at: string; machine: { totalBytes: number; usedBytes: number; compressedBytes: number | null; freeBytes: number; pressure: string | null; load: number; cores: number; diskFreeBytes: number; diskTotalBytes: number }; holds: Holds | null; gates: Gate[] | null; total: Use; components: Component[] };

export const parseProcesses = (text: string): Row[] => psRows(text).map(({ rest, ...row }) => {
  const found = /^(\d+(?:\.\d+)?)\s+(\S.*)$/.exec(rest);
  if (!found) throw new Error('ps output unreadable');
  return { ...row, cpu: Number(found[1]), command: String(found[2]) };
});

const base = (path: string) => path.split('/').at(-1) ?? '';
const name = (command: string) => base(command.split(' ')[0] ?? '');
// What a process runs: its program, or for node what follows it and its options (those that take a value with it). A shell command that
// only names a path runs none of it.
const script = (command: string) => {
  const exe = command.split(' ')[0] ?? '';
  return base(exe).startsWith('node') ? command.slice(exe.length).replace(/^(\s+(--import|--require|-r|--loader|--experimental-loader)\s+\S+|\s+-\S+)*\s*/, '') : exe;
};
// Podman's machine VM and its network proxy: vfkit, krunkit, qemu or gvproxy from Podman's install or with Podman in their arguments.
const isVm = (command: string) => (['vfkit', 'krunkit', 'gvproxy'].includes(name(command)) || name(command).startsWith('qemu-system-')) && command.includes('podman');
// The process of macOS' Virtualization framework that holds a vfkit VM's memory; launchd starts it, so no parent links it to vfkit.
const isVmService = (command: string) => name(command) === 'com.apple.Virtualization.VirtualMachine';
const isApp = (command: string) => /^(\S*\/)?cedarloom-app(\s|$)|^\S*\/@cedarloom\/app\//.test(script(command));
// The folder of the packages: in a built plugin inside the plugin's folder, in a checkout beside plugins/.
const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
// A CedarLoom process outside the other components: a script of this plugin (plugin: its folder, ending in a separator) or its packages, or the cedarloom command.
const isOther = (command: string, plugin: string) => [plugin, PACKAGES].some((folder) => script(command).startsWith(folder)) || /^(\S*\/)?cedarloom(\s|$)|^\S*\/@cedarloom\/cli\//.test(script(command));
// The VM's configured memory: vfkit and krunkit take --memory, qemu -m, in MiB.
const vmBytes = (command: string) => { const mib = /(?:--memory|\s-m)\s+(\d+)/.exec(command)?.[1]; return mib === undefined ? null : Number(mib) * 2 ** 20; };
const inside = (folder: string | undefined, root: string) => folder !== undefined && (folder === root || folder.startsWith(root + sep));

const sum = (rows: Row[]): Use => ({ rssBytes: rows.reduce((s, r) => s + r.bytes, 0), cpuPercent: Math.round(rows.reduce((s, r) => s + r.cpu, 0) * 10) / 10, processes: rows.length });
const total = (uses: Use[]): Use => ({ rssBytes: uses.reduce((s, u) => s + u.rssBytes, 0), cpuPercent: Math.round(uses.reduce((s, u) => s + u.cpuPercent, 0) * 10) / 10, processes: uses.reduce((s, u) => s + u.processes, 0) });

// Whether command names path as a whole path, not the start of a longer name: a reused slot's .../1 is the start of .../10.
const names = (command: string, path: string) => {
  for (let at = command.indexOf(path); at >= 0; at = command.indexOf(path, at + 1)) if (/^(?:$|[\s/'"])/.test(command.slice(at + path.length, at + path.length + 1))) return true;
  return false;
};

// The components of the process table, in this order; the first that claims a process keeps it, with its descendants not claimed yet:
// workers (per job, each process whose command names the job's id or worktree or whose working folder, cwd, is in its worktree), the
// watcher (its supervisor and run process alone, then their other descendants: gh, git), the app server, the sandbox runtime (Podman's
// VM, the Virtualization service while it is the only one, and the container monitors of the jobs' containers) and the other CedarLoom
// processes. A job's real: its worktree's real path, as working folders are reported. self: the reading process and the one that
// started it, left out with their descendants.
export function attribute(rows: Row[], c: { jobs: (JobOf & { real?: string | null })[]; supervisor: number | null; run: number | null; plugin: string; self: number[]; cwd: Map<number, string>; containers: Containers | null }): Component[] {
  const children = new Map<number, Row[]>();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const claimed = new Set<number>();
  const claim = (roots: Row[], deep = true): Row[] => {
    const got: Row[] = [];
    for (const todo = [...roots]; todo.length;) {
      const row = todo.pop()!;
      if (claimed.has(row.pid)) continue;
      claimed.add(row.pid);
      got.push(row);
      if (deep) todo.push(...(children.get(row.pid) ?? []));
    }
    return got;
  };
  claim(rows.filter((r) => c.self.includes(r.pid)));
  const ofJob = (j: JobOf & { real?: string | null }) => (r: Row) => r.command.includes(j.job) || (j.worktree !== null && isAbsolute(j.worktree) && (names(r.command, j.worktree) || [j.worktree, j.real].some((w) => w && inside(c.cwd.get(r.pid), w))));
  const workers = c.jobs.map((j) => ({ j, rows: claim(rows.filter(ofJob(j))) })).filter(({ rows: mine }) => mine.length)
    .map(({ j: { job, repo, number, agent, model, started }, rows: mine }) => ({ job, repo, number, agent, model, started, ...sum(mine) }));
  const own = (pid: number | null) => claim(rows.filter((r) => r.pid === pid), false);
  const supervisor = own(c.supervisor), run = own(c.run);
  const helpers = claim([...supervisor, ...run].flatMap((r) => children.get(r.pid) ?? []));
  const watcher = [{ id: 'supervisor' as const, ...sum(supervisor) }, { id: 'run' as const, ...sum(run) }, { id: 'children' as const, ...sum(helpers) }];
  const app = claim(rows.filter((r) => isApp(r.command)));
  const vm = rows.filter((r) => isVm(r.command));
  // shortcut: with several Virtualization services (another tool's VM beside Podman's), none counts; tell them apart if that case matters.
  const services = rows.filter((r) => isVmService(r.command));
  const monitors = rows.filter((r) => name(r.command) === 'conmon' && (c.containers?.ids ?? []).some((id) => r.command.includes(id)));
  const sandbox = claim([...vm, ...(vm.some((r) => name(r.command) === 'vfkit') && services.length === 1 ? services : []), ...monitors]);
  const other = claim(rows.filter((r) => isOther(r.command, c.plugin)));
  return [
    { id: 'workers', ...total(workers), children: workers },
    { id: 'watcher', ...total(watcher), children: watcher },
    { id: 'app', ...sum(app), children: [] },
    { id: 'sandbox', ...sum(sandbox), vmBytes: vm.map((r) => vmBytes(r.command)).find((b) => b !== null) ?? null, shared: sandbox.length ? c.containers?.shared ?? null : null, children: [] },
    { id: 'other', ...sum(other), children: [] },
  ];
}

// The working folder of each process this user can read: /proc on Linux, lsof elsewhere.
export function processCwds(): Map<number, string> {
  if (process.platform === 'linux') return new Map(readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).flatMap((pid): [number, string][] => { try { return [[Number(pid), readlinkSync(`/proc/${pid}/cwd`)]]; } catch { return []; } }));
  return parseCwds(system('lsof', ['-n', '-w', '-d', 'cwd', '-F', 'pn']));
}

// `lsof -F pn` output: a p line per process, then its n line. In the C locale lsof writes a byte outside ASCII as \xNN, decoded here.
export function parseCwds(text: string): Map<number, string> {
  const found = new Map<number, string>();
  let pid = NaN;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n')) found.set(pid, Buffer.from(line.slice(1).replace(/\\x([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8'));
  }
  return found;
}

// The jobs' running Podman containers (jobContainers, by their folder labels) and whether another one runs; null without podman on
// PATH or when a listing fails, as nothing then tells whose they are.
function podmanContainers(worktrees: string[]): Containers | null {
  const podman = executable('podman');
  if (!podman) return null;
  try {
    const ours = jobContainers(worktrees, ['podman']);
    if (ours.kept.length) return null;
    const ids = ours.containers.filter((x) => x.running).map((x) => x.id);
    return { ids, shared: engine(podman, ['ps', '-q', '--no-trunc']).split('\n').filter(Boolean).some((id) => !ids.includes(id)) };
  } catch { return null; }
}

// The machine's readings but its CPU use, which the history does not keep, so no half second passes for it; the watcher's next window starts at the counters kept.
export const withoutCpu = (): Readings => readings(undefined, keepCpu);

// The resources now: one ps read, the working folders, the machine's readings, the gate's memory hold thresholds and how near each
// resource is to its limit (null when host.json is invalid or unreadable) and, while a Podman VM or a container monitor runs, the jobs' containers. self defaults to the reading
// process and the one that started it; the watcher's own reading passes none.
export function readResources(c: Pick<Parameters<typeof attribute>[1], 'jobs' | 'supervisor' | 'run' | 'plugin'> & { self?: number[] | undefined; folder?: string | undefined }, read: () => Readings = readings, ps = () => system('ps', ['-A', '-o', 'pid=,ppid=,rss=,%cpu=,command=']), cwd = processCwds, containers = podmanContainers): Resources {
  const rows = parseProcesses(ps());
  const worktrees = c.jobs.flatMap((j) => (j.worktree === null ? [] : [j.worktree]));
  const runtime = rows.some((r) => isVm(r.command) || name(r.command) === 'conmon');
  const real = (path: string) => { try { return realpathSync.native(path); } catch { return null; } };
  const jobs = c.jobs.map((j) => ({ ...j, real: j.worktree === null ? null : real(j.worktree) }));
  const components = attribute(rows, { ...c, jobs, self: c.self ?? [process.pid, process.ppid], cwd: worktrees.length ? cwd() : new Map(), containers: runtime ? containers(worktrees) : null });
  const now = read();
  const m = machineOf(now);
  const host = c.folder ? readHost(c.folder) : DEFAULTS;
  return {
    at: new Date().toISOString(),
    machine: { totalBytes: m.total, usedBytes: Math.max(0, m.total - m.available), compressedBytes: m.compressor, freeBytes: m.free, pressure: m.pressure === null ? null : PRESSURE[m.pressure] ?? null, load: m.load, cores: m.cores, diskFreeBytes: m.diskFree, diskTotalBytes: now.diskTotal },
    holds: host ? { compressedBytes: Math.round((host.compressorPct / 100) * m.total), freeBytes: host.minFreeMiB * 2 ** 20 } : null,
    gates: host ? gatesOf(m, now.diskTotal, host) : null,
    total: total(components),
    components,
  };
}

// One line of the 24-hour history in resources.jsonl: when, the machine's memory and pressure, and each component's memory and CPU.
export type Reading = { at: string; machine: { usedBytes: number; compressedBytes?: number | null; freeBytes?: number; pressure: string | null }; components: Record<string, { rssBytes: number; cpuPercent: number }> };
const HISTORY_MS = 24 * 3_600_000, HISTORY_BYTES = 2 ** 20;
const readingOf = (r: Resources): Reading => ({ at: r.at, machine: { usedBytes: r.machine.usedBytes, compressedBytes: r.machine.compressedBytes, freeBytes: r.machine.freeBytes, pressure: r.machine.pressure }, components: Object.fromEntries(r.components.map((c) => [c.id, { rssBytes: c.rssBytes, cpuPercent: c.cpuPercent }])) });

const historyLines = (file: string) => {
  try { return readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
};
// NaN for a line that is not a reading (cut off by a crash, edited), so the filters drop it and the next write repairs the file.
const atOf = (line: string) => { try { return Date.parse((JSON.parse(line) as Reading).at); } catch { return NaN; } };

// Appends reading to file, without the lines older than 24 hours before its time, then without the oldest until the file holds less
// than 1 MiB. Written to a file beside it and renamed, so a reader never sees half a line.
export function keepReading(file: string, reading: Reading) {
  const from = Date.parse(reading.at) - HISTORY_MS;
  const lines = [...historyLines(file).filter((line) => atOf(line) >= from), JSON.stringify(reading)];
  let bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  while (bytes >= HISTORY_BYTES && lines.length) bytes -= Buffer.byteLength(lines.shift() ?? '') + 1;
  writeFileAtomic(file, lines.map((line) => `${line}\n`).join(''));
}

// A poll's reading kept in file: one that fails to read or write costs the poll nothing but one warning.
export function keepPoll(file: string, read: () => Resources, warn: (line: string) => void) {
  try { keepReading(file, readingOf(read())); } catch (e) { warn(`resources not kept in ${file}: ${(e as Error).message}`); }
}

// The readings of file at or after since (an ISO time), oldest first.
export const pastReadings = (file: string, since: string): Reading[] => historyLines(file).filter((line) => atOf(line) >= Date.parse(since)).map((line) => JSON.parse(line) as Reading);
