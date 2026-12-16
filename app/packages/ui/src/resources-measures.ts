import type { components } from './openapi.d.ts';

type Resources = components['schemas']['Resources'];
type Component = Resources['components'][number];

/** A part of the machine's memory bar. */
export type Part = 'sandbox' | 'workers' | 'cedarloom' | 'others' | 'free';

// The components in the order the table lists them.
const ORDER = ['sandbox', 'workers', 'app', 'other', 'watcher'] as const;

/** The components in the table's order, each with its share of CedarLoom's memory, from 0 to 1. */
export const byComponent = ({ total, components }: Resources): { component: Component; share: number }[] =>
  ORDER.flatMap((id) => components.filter((component) => component.id === id)).map((component) => ({
    component,
    share: total.rssBytes === 0 ? 0 : component.rssBytes / total.rssBytes,
  }));

/**
 * The machine's memory as the bar's parts, each with its bytes and its width in percent: the sandbox runtime, the workers,
 * the rest of CedarLoom, the other apps and the free memory. A part above zero is at least `least` percent wide, its room
 * taken from the widest part, so the widths add up to 100.
 */
export const memoryBar = (
  { machine, total, components }: Resources,
  least = 1,
): { part: Part; bytes: number; width: number }[] => {
  const used = (id: Component['id']): number => components.find((component) => component.id === id)?.rssBytes ?? 0;
  const parts: [Part, number][] = [
    ['sandbox', used('sandbox')],
    ['workers', used('workers')],
    ['cedarloom', Math.max(0, total.rssBytes - used('sandbox') - used('workers'))],
    ['others', Math.max(0, machine.usedBytes - total.rssBytes)],
    ['free', Math.max(0, machine.totalBytes - machine.usedBytes)],
  ];
  const sum = parts.reduce((all, [, bytes]) => all + bytes, 0);
  const widths = parts.map(([, bytes]) => (bytes === 0 ? 0 : Math.max(least, (bytes / sum) * 100)));
  const widest = widths.indexOf(Math.max(...widths));
  widths[widest] = (widths[widest] ?? 0) - (widths.reduce((all, width) => all + width, 0) - 100);
  return parts.map(([part, bytes], index) => ({ part, bytes, width: widths[index] ?? 0 }));
};

type Reading = components['schemas']['ResourcesPast']['past'][number];

const HOUR = 3_600_000;

/** A reading as the memory chart draws it: its hours from the chart's left edge and the bytes of each part. */
export type DayPoint = { at: string; x: number; sandbox: number; workers: number; cedarloom: number; used: number };

/**
 * A reading as the compressor and free memory chart draws it: its hours from the left edge and each reading in bytes,
 * null where absent.
 */
export type GatePoint = { at: string; x: number; compressed: number | null; free: number | null };

/** An unrecorded interval along the 24-hour chart axis, in hours from the left edge (`0` to `24`). */
export type GapSpan = { from: number; to: number };

/** Recording start timestamp and every unrecorded span along the 24-hour chart axis. */
export type HistoryGaps = { startedAt: string | null; gaps: GapSpan[] };

// The readings of the 24 hours before `now`, oldest first, each mapped by `point` (null skips it), in runs that a gap
// of more than `gap` hours between readings breaks. A reading after `now` shows at `now`.
const dayRuns = <P extends { at: string }>(
  past: readonly Reading[],
  now: number,
  gap: number,
  point: (reading: Reading, x: number) => P | null,
): P[][] =>
  past
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .reduce<P[][]>((runs, reading) => {
      const x = Math.min(24, 24 - (now - Date.parse(reading.at)) / HOUR);
      if (x < 0) return runs;
      const mapped = point(reading, x);
      if (mapped === null) return runs;
      const run = runs.at(-1);
      const last = run?.at(-1);
      if (last !== undefined && Date.parse(reading.at) === Date.parse(last.at)) return runs;
      // The times, not the chart's rounded hours, tell a gap: an exact half hour stays joined.
      if (run === undefined || last === undefined || Date.parse(reading.at) - Date.parse(last.at) > gap * HOUR)
        runs.push([mapped]);
      else run.push(mapped);
      return runs;
    }, []);

const interiorGap = (prev: readonly { x: number }[] | undefined, next: readonly { x: number }[]): GapSpan[] => {
  const from = prev?.at(-1)?.x;
  const to = next[0]?.x;
  return from !== undefined && to !== undefined && to > from ? [{ from, to }] : [];
};

/**
 * The earliest recorded timestamp and every interval without samples along `[0, 24]`: before the first sample if past
 * `gap` hours, between consecutive runs, and after the last sample if more than `gap` hours before `now`.
 */
export const historyGaps = (runs: readonly (readonly { at: string; x: number }[])[], gap: number): HistoryGaps => {
  const first = runs[0]?.[0];
  const last = runs.at(-1)?.at(-1);
  if (first === undefined || last === undefined) return { startedAt: null, gaps: [] };
  const gaps: GapSpan[] = [
    ...(first.x > gap ? [{ from: 0, to: first.x }] : []),
    ...runs.slice(1).flatMap((run, index) => interiorGap(runs[index], run)),
    ...(24 - last.x > gap ? [{ from: last.x, to: 24 }] : []),
  ];
  return { startedAt: first.at, gaps };
};

/**
 * The readings of the 24 hours before `now`, in runs that a gap of more than `gap` hours between readings breaks: each
 * reading's hours from 24 hours before `now`, the memory of the sandbox runtime, of the workers and of the rest of
 * CedarLoom, and the machine's used memory. A reading after `now` shows at `now`.
 */
export const memoryDay = (past: readonly Reading[], now: number, gap: number): DayPoint[][] =>
  dayRuns(past, now, gap, ({ at, machine, components }, x) => {
    const bytes = (id: string): number => components[id]?.rssBytes ?? 0;
    const all = Object.keys(components).reduce((sum, id) => sum + bytes(id), 0);
    return {
      at,
      x,
      sandbox: bytes('sandbox'),
      workers: bytes('workers'),
      cedarloom: all - bytes('sandbox') - bytes('workers'),
      used: machine.usedBytes,
    };
  });

/**
 * The compressor and free memory readings of the 24 hours before `now`, in runs that a gap of more than `gap` hours
 * breaks; readings without either figure are left out.
 */
export const gateDay = (past: readonly Reading[], now: number, gap: number): GatePoint[][] =>
  dayRuns(past, now, gap, ({ at, machine: { compressedBytes, freeBytes } }, x) => {
    const compressed = compressedBytes ?? null;
    const free = freeBytes ?? null;
    return compressed === null && free === null ? null : { at, x, compressed, free };
  });
