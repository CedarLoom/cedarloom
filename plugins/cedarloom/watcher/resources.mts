// What CedarLoom uses on this machine (docs/watcher/index.md#resources): one process-table read, each process counted once in the most
// specific component that claims it, with the machine's memory and load around it.
import { execFileSync } from 'node:child_process';
import { isAbsolute, resolve, sep } from 'node:path';
import { machineOf, PRESSURE, readings, system, type Readings } from './capacity.mts';
import { executable } from '../core/git.mts';
import { FOLDER_LABELS } from '../providers/session/plain.mts';

// A process of `ps -A -o pid=,ppid=,rss=,%cpu=,command=` (rss in KiB).
type Row = { pid: number; ppid: number; bytes: number; cpu: number; command: string };
// A job of jobs.json the watcher has not handled: its id and worktree name its processes.
export type JobOf = { job: string; repo: string; number: number | null; agent: string | null; model: string | null; started: string; worktree: string | null };
export type Use = { rssBytes: number; cpuPercent: number; processes: number };
export type Worker = Use & Omit<JobOf, 'worktree'>;
export type Component =
  | Use & { id: 'workers'; children: Worker[] }
  | Use & { id: 'watcher'; children: (Use & { id: 'supervisor' | 'run' | 'children' })[] }
  | Use & { id: 'app' | 'other'; children: [] }
  | Use & { id: 'sandbox'; vmBytes: number | null; shared: boolean | null; children: [] };
export type Machine = { totalBytes: number; usedBytes: number; compressedBytes: number | null; pressure: string | null; load: number; cores: number };
export type Resources = { at: string; machine: Machine; total: Use; components: Component[] };

export function parseProcesses(text: string): Row[] {
  const rows = text.split('\n').filter((line) => line.trim()).map((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+(?:[.,]\d+)?)\s+(\S.*)$/.exec(line);
    if (!found) throw new Error('ps output unreadable');
    const [, pid, ppid, kib, cpu, command] = found;
    return { pid: Number(pid), ppid: Number(ppid), bytes: Number(kib) * 1024, cpu: Number(String(cpu).replace(',', '.')), command: String(command).trim() };
  });
  if (!rows.length) throw new Error('ps output empty');
  return rows;
}

const base = (path: string) => path.split('/').at(-1) ?? '';
const name = (command: string) => base(command.split(' ')[0] ?? '');
// What a process runs: its program, or for node the script it runs. A shell command that only names a path runs none of it.
const script = (command: string) => { const [exe = '', ...args] = command.split(' '); return base(exe).startsWith('node') ? args.find((a) => a && !a.startsWith('-')) ?? '' : exe; };
// The sandbox runtime: Podman's machine VM and its network proxy on macOS, and the container monitors whose trees hold the containers on Linux.
const isSandbox = (command: string) => ['vfkit', 'krunkit', 'gvproxy', 'conmon'].includes(name(command)) || (name(command).startsWith('qemu-system-') && command.includes('podman'));
const isApp = (command: string) => base(script(command)) === 'cedarloom-app' || script(command).includes('/@cedarloom/app/');
// A CedarLoom process outside the other components: a script of this plugin (plugin: its folder, ending in a separator) or the cedarloom command.
const isOther = (command: string, plugin: string) => script(command).startsWith(plugin) || base(script(command)) === 'cedarloom' || script(command).includes('/@cedarloom/cli/');
// The VM's configured memory: vfkit and krunkit take --memory, qemu -m, in MiB.
const vmBytes = (command: string) => { const mib = /(?:--memory|\s-m)\s+(\d+)/.exec(command)?.[1]; return mib === undefined ? null : Number(mib) * 2 ** 20; };

const sum = (rows: Row[]): Use => ({ rssBytes: rows.reduce((s, r) => s + r.bytes, 0), cpuPercent: Math.round(rows.reduce((s, r) => s + r.cpu, 0) * 10) / 10, processes: rows.length });
const total = (uses: Use[]): Use => ({ rssBytes: uses.reduce((s, u) => s + u.rssBytes, 0), cpuPercent: Math.round(uses.reduce((s, u) => s + u.cpuPercent, 0) * 10) / 10, processes: uses.reduce((s, u) => s + u.processes, 0) });

// The components of the process table: workers (each job's processes, a process whose command names the job's id or worktree, with
// all their descendants), the watcher (its supervisor and run process, then their other descendants: gh, git), the app server, the
// sandbox runtime and the other CedarLoom processes, each with its descendants. The first component that claims a process keeps it.
// self: the process that reads, left out with its descendants.
export function attribute(rows: Row[], c: { jobs: JobOf[]; supervisor: number | null; run: number | null; plugin: string; self: number }): Component[] {
  const children = new Map<number, Row[]>();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  const claimed = new Set<number>();
  // The roots and their descendants not claimed yet, claimed now.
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
  claim(rows.filter((r) => r.pid === c.self));
  const workers = c.jobs.map((j) => ({ ...j, rows: claim(rows.filter((r) => r.command.includes(j.job) || (j.worktree !== null && isAbsolute(j.worktree) && r.command.includes(j.worktree)))) }))
    .filter((j) => j.rows.length).map(({ job, repo, number, agent, model, started, rows: mine }): Worker => ({ job, repo, number, agent, model, started, ...sum(mine) }));
  const own = (pid: number | null) => claim(rows.filter((r) => r.pid === pid), false);
  const supervisor = own(c.supervisor), run = own(c.run);
  const helpers = claim([...supervisor, ...run].flatMap((r) => children.get(r.pid) ?? []));
  const watcher = [{ id: 'supervisor' as const, ...sum(supervisor) }, { id: 'run' as const, ...sum(run) }, { id: 'children' as const, ...sum(helpers) }];
  const app = claim(rows.filter((r) => isApp(r.command)));
  const sandbox = claim(rows.filter((r) => isSandbox(r.command)));
  const other = claim(rows.filter((r) => isOther(r.command, c.plugin)));
  return [
    { id: 'workers', ...total(workers), children: workers },
    { id: 'watcher', ...total(watcher), children: watcher },
    { id: 'app', ...sum(app), children: [] },
    { id: 'sandbox', ...sum(sandbox), vmBytes: sandbox.map((r) => vmBytes(r.command)).find((b) => b !== null) ?? null, shared: null, children: [] },
    { id: 'other', ...sum(other), children: [] },
  ];
}

// Whether a running container is not a job's: its folder label (FOLDER_LABELS) names no job's worktree.
export function sharedBy(listed: { Labels?: Record<string, string> | null }[], worktrees: string[]): boolean {
  const ours = (folder: string) => worktrees.some((w) => resolve(folder) === resolve(w) || resolve(folder).startsWith(resolve(w) + sep));
  return listed.some((c) => !FOLDER_LABELS.some((label) => { const folder = c.Labels?.[label]; return folder !== undefined && isAbsolute(folder) && ours(folder); }));
}

const compressedOf = (vmStat: string) => {
  const page = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1]), pages = Number(/^Pages occupied by compressor:\s+(\d+)\.$/m.exec(vmStat)?.[1]);
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(pages)) throw new Error('vm_stat compressor pages unreadable');
  return page * pages;
};

// The resources now: ps, the machine's readings and, while the sandbox runtime runs, Podman's running containers for shared (null
// without podman on PATH: nothing tells whose its containers are).
export function readResources(c: Omit<Parameters<typeof attribute>[1], 'self'>, read: () => Readings = readings, ps = () => system('ps', ['-A', '-o', 'pid=,ppid=,rss=,%cpu=,command=']), containers = (): { Labels?: Record<string, string> | null }[] | null => { const podman = executable('podman'); return podman ? JSON.parse(execFileSync(podman, ['ps', '--format', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL' })) : null; }): Resources {
  const components = attribute(parseProcesses(ps()), { ...c, self: process.pid });
  const sandbox = components.find((x) => x.id === 'sandbox');
  const listed = sandbox?.processes ? containers() : null;
  if (sandbox?.id === 'sandbox' && listed) sandbox.shared = sharedBy(listed, c.jobs.flatMap((j) => (j.worktree === null ? [] : [j.worktree])));
  const r = read();
  const vmStat = r.platform === 'darwin' ? r.vmStat() : '';
  const m = machineOf({ ...r, vmStat: () => vmStat });
  return {
    at: new Date().toISOString(),
    machine: { totalBytes: m.total, usedBytes: Math.max(0, m.total - m.available), compressedBytes: vmStat ? compressedOf(vmStat) : null, pressure: m.pressure === null ? null : PRESSURE[m.pressure] ?? null, load: m.load, cores: m.cores },
    total: total(components),
    components,
  };
}
