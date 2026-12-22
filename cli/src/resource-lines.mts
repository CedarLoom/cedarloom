// What CedarLoom uses on this machine, as the watcher script reads it, in lines.
import { gib } from './values.mts';

// The watcher script's resources: the plugin's packages/watcher/src/resources.mts Resources; the CLI imports no plugin code.
export type Use = { rssBytes: number; cpuPercent: number; processes: number };
export type Resources = {
  machine: { totalBytes: number; usedBytes: number; compressedBytes: number | null; freeBytes?: number; pressure: string | null; load: number; cores: number };
  holds?: { compressedBytes: number; freeBytes: number } | null;
  total: Use;
  components: (Use & { id: string; vmBytes?: number | null; shared?: boolean | null; children: (Use & { id?: string; job?: string; repo?: string; number?: number | null; agent?: string | null; model?: string | null })[] })[];
};
// The watcher script's memory: the plugin's packages/watcher/src/memory-use.mts.
export type MemoryUse = { totalBytes: number; swapBytes: number | null; largest: { pid: number; name: string; bytes: number } | null; warning: string | null };
export const size = (bytes: number) => (bytes >= 2 ** 30 ? gib(bytes) : `${Math.round(bytes / 2 ** 20)} MiB`);
const cpu = (u: Use) => `${u.cpuPercent.toFixed(1)}% CPU`;
export const totalLine = (r: Resources) => `total cedarloom: ${size(r.total.rssBytes)}, ${cpu(r.total)}, ${r.total.processes} processes`;
export const resourceMachineLine = ({ machine: m }: Resources) => `machine: ${gib(m.usedBytes)} of ${gib(m.totalBytes)} used${m.compressedBytes === null ? '' : `, ${gib(m.compressedBytes)} compressed`}${m.pressure === null ? '' : `, pressure ${m.pressure}`}, load ${m.load.toFixed(1)} on ${m.cores} cores`;
// The sandbox runtime's VM size and whether other tools' containers run in it.
export const sandboxNote = (c: Resources['components'][number]) => [c.vmBytes ? `VM ${gib(c.vmBytes)}` : '', c.shared ? 'shared' : ''].filter(Boolean).join(', ');
