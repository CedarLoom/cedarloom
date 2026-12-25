// Runaway memory on this machine (docs/watcher/index.md#resources): the swap in use, the process that holds the most memory, and the
// warning for `cedarloom status` and `doctor`. A process's memory counts what the system compressed or swapped out: resident memory
// alone hides exactly the process that fills the swap. No poll reads it, as macOS' top takes half a second, and more under load.
import { readdirSync, readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { system, systemStarted } from './capacity.mts';

type Holder = { pid: number; name: string; bytes: number };
// swapBytes, largest: null where this system gives none.
type MemoryUse = { totalBytes: number; swapBytes: number | null; largest: Holder | null };

const UNITS: Record<string, number> = { B: 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 };
const bytesOf = (number = '', unit = '') => Number(number) * (UNITS[unit] ?? NaN);

// The swap in use of `sysctl -n vm.swapusage`: "total = 3072.00M  used = 1491.00M  free = 1581.00M  (encrypted)".
export function parseSwapUsage(text: string): number {
  const [, number, unit] = /\bused = (\d+(?:\.\d+)?)([BKMGT])\b/.exec(text) ?? [];
  if (number === undefined) throw new Error('sysctl vm.swapusage unreadable');
  return bytesOf(number, unit);
}

// The first process of `top -l 1 -o mem -stats pid,mem,command` but the kernel (process 0), which nobody can quit: the rows follow the
// header, as "89583  3748M krunkit".
export function parseTop(text: string): Holder {
  const lines = text.split('\n');
  const rows = lines.slice(lines.findIndex((line) => line.startsWith('PID')) + 1).map((line) => /^\s*(\d+)\s+(\d+(?:\.\d+)?)([BKMGT])[+-]?\s+(\S.*)$/.exec(line));
  const [, pid, number, unit, name] = rows.find((row) => row !== null && Number(row[1]) !== 0) ?? [];
  if (name === undefined) throw new Error('top output unreadable');
  return { pid: Number(pid), name: name.trim(), bytes: bytesOf(number, unit) };
}

// The bytes of each kB line of /proc/meminfo or /proc/<pid>/status; a kernel thread has no Vm line.
export const kilobytes = (text: string) => new Map(text.split('\n').flatMap((line): [string, number][] => {
  const [, field, kB] = /^(\w+):\s+(\d+) kB$/.exec(line) ?? [];
  return field === undefined ? [] : [[field, Number(kB) * 1024]];
}));

const linuxLargest = () => readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).reduce<Holder | null>((top, pid) => {
  let status: string;
  // A process that ended since the listing.
  try { status = readFileSync(`/proc/${pid}/status`, 'utf8'); } catch { return top; }
  const held = kilobytes(status);
  const bytes = (held.get('VmRSS') ?? 0) + (held.get('VmSwap') ?? 0);
  return bytes > (top?.bytes ?? 0) ? { pid: Number(pid), name: /^Name:\s+(.+)$/m.exec(status)?.[1] ?? pid, bytes } : top;
}, null);

async function read(): Promise<MemoryUse> {
  const totalBytes = totalmem();
  if (process.platform === 'darwin') {
    const swapBytes = parseSwapUsage(system('sysctl', ['-n', 'vm.swapusage']));
    // A machine short of memory is where top is slow: the swap warns without it.
    // Its limit runs on while status reads the rest without a pause, which takes up to 40 seconds.
    let largest: Holder | null = null;
    try { largest = parseTop(await systemStarted('top', ['-l', '1', '-n', '2', '-o', 'mem', '-stats', 'pid,mem,command'], 60_000)); } catch (e) { console.error(`warning: largest process not read: ${(e as Error).message}`); }
    return { totalBytes, swapBytes, largest };
  }
  if (process.platform === 'linux') {
    const memory = kilobytes(readFileSync('/proc/meminfo', 'utf8'));
    return { totalBytes, swapBytes: (memory.get('SwapTotal') ?? 0) - (memory.get('SwapFree') ?? 0), largest: linuxLargest() };
  }
  return { totalBytes, swapBytes: null, largest: null };
}

const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
// The warning once the swap in use is larger than the memory or one process holds more than half of it, with that process and the next
// step; null below both.
export function memoryWarning({ totalBytes, swapBytes, largest }: MemoryUse): string | null {
  const swapped = swapBytes !== null && swapBytes > totalBytes;
  const hogged = largest !== null && largest.bytes > totalBytes / 2;
  if (!swapped && !hogged) return null;
  return [
    ...(swapped ? [`${gib(swapBytes)} of swap in use, more than the ${gib(totalBytes)} of memory`] : []),
    ...(largest ? [`${largest.name} (process ${largest.pid}) holds ${gib(largest.bytes)}, ${hogged ? `more than half of the ${gib(totalBytes)} of memory` : 'the most of all processes'}`] : []),
    largest ? `quit or restart ${largest.name}, and update it if its memory grows again` : 'quit the programs you do not need',
  ].join('; ');
}

// `memory`: the machine's memory use and its warning.
export const memory = async () => { const use = await read(); return { ...use, warning: memoryWarning(use) }; };
