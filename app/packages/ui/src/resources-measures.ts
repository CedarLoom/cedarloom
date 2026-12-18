import type { components } from './openapi.d.ts';

type Resources = components['schemas']['Resources'];
type Component = Resources['components'][number];
type SetupChecks = components['schemas']['SetupChecks'];

/** A part of the machine's memory ring. */
export type Part = 'sandbox' | 'workers' | 'cedarloom' | 'others' | 'free';

/** One arc of the memory ring: its part, bytes, display share in percent (sum 100) and starting offset in percent. */
export type RingSegment = { part: Part; bytes: number; percent: number; offset: number };

/** The machine's memory as the ring gauge shows it: totals, shares and clockwise segments starting at 0. */
export type MemoryRingData = {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  cedarloomBytes: number;
  usedShare: number;
  freeShare: number;
  cedarloomShare: number;
  cedarloomOfUsed: number | null;
  segments: RingSegment[];
};

/** The disk check of `cedarloom doctor` parsed for the compact Disk tile. */
export type DiskReading = {
  status: string;
  free: string | null;
  detail: string | null;
};

/** One tile of the compact top row above the charts: CedarLoom total, CPU with load, and Disk. */
export type ResourceTileData =
  | { id: 'cedarloom'; rssBytes: number; ramShare: number; usedShare: number | null; processes: number }
  | { id: 'cpu'; usedCores: number; cores: number; load: number }
  | { id: 'disk'; disk: DiskReading | null };

/** Compact SVG sizes and estimated desktop height so the overview fits above the 720 px fold at 1280 px wide. */
export type OverviewSizing = {
  chartHeight: number;
  ringSize: number;
  estimatedHeight: number;
};

// Tiebreak order when two components share the same memory, CPU and process counts.
const ORDER = ['sandbox', 'workers', 'watcher', 'app', 'other'] as const;

const compareUse = (a: Component, b: Component): number =>
  b.rssBytes - a.rssBytes ||
  b.cpuPercent - a.cpuPercent ||
  b.processes - a.processes ||
  ORDER.indexOf(a.id) - ORDER.indexOf(b.id);

/** The components sorted by memory then CPU use, each with its share of CedarLoom's memory, from 0 to 1. */
export const byComponent = ({ total, components }: Resources): { component: Component; share: number }[] =>
  components.toSorted(compareUse).map((component) => ({
    component,
    share: total.rssBytes === 0 ? 0 : component.rssBytes / total.rssBytes,
  }));

// The ring's parts in clockwise order: CedarLoom's parts first, then other apps, then free memory.
const memoryParts = ({ machine, total, components }: Resources): [Part, number][] => {
  const used = (id: Component['id']): number => components.find((component) => component.id === id)?.rssBytes ?? 0;
  return [
    ['sandbox', used('sandbox')],
    ['workers', used('workers')],
    ['cedarloom', Math.max(0, total.rssBytes - used('sandbox') - used('workers'))],
    ['others', Math.max(0, machine.usedBytes - total.rssBytes)],
    ['free', Math.max(0, machine.totalBytes - machine.usedBytes)],
  ];
};

// Segment percentages that add up to 100, lifting any nonzero part to at least `least` from the widest part.
const ringPercents = (parts: readonly [Part, number][], least: number): number[] => {
  const sum = parts.reduce((all, [, bytes]) => all + bytes, 0);
  if (sum === 0) return parts.map(() => 0);
  const percents = parts.map(([, bytes]) => (bytes === 0 ? 0 : Math.max(least, (bytes / sum) * 100)));
  const widest = percents.indexOf(Math.max(...percents));
  percents[widest] = (percents[widest] ?? 0) - (percents.reduce((all, value) => all + value, 0) - 100);
  return percents;
};

/**
 * The machine's memory as a ring gauge: totals and shares for used, free and CedarLoom, plus clockwise segments whose
 * percentages add up to 100 and whose offsets chain from 0. A nonzero part gets at least `least` percent from the widest.
 */
export const memoryRing = (resources: Resources, least = 1): MemoryRingData => {
  const { machine, total } = resources;
  const parts = memoryParts(resources);
  const percents = ringPercents(parts, least);
  let offset = 0;
  const segments = parts.map(([part, bytes], index): RingSegment => {
    const percent = percents[index] ?? 0;
    const segment = { part, bytes, percent, offset };
    offset += percent;
    return segment;
  });
  const freeBytes = Math.max(0, machine.totalBytes - machine.usedBytes);
  return {
    totalBytes: machine.totalBytes,
    usedBytes: machine.usedBytes,
    freeBytes,
    cedarloomBytes: total.rssBytes,
    usedShare: Math.min(1, machine.usedBytes / machine.totalBytes),
    freeShare: Math.min(1, freeBytes / machine.totalBytes),
    cedarloomShare: Math.min(1, total.rssBytes / machine.totalBytes),
    cedarloomOfUsed: machine.usedBytes === 0 ? null : Math.min(1, total.rssBytes / machine.usedBytes),
    segments,
  };
};

// Matches `free disk 12 GiB`, `free disk 12 GiB, at or below the floor of 20 GiB` and `free disk 168.5 GiB in /path`.
const FREE_DISK = /^free disk\s+([0-9]+(?:\.[0-9]+)?\s+[A-Za-z]+)(?:(?:,\s*|\s+)(.+))?$/i;

const diskReading = (setup: SetupChecks | null): DiskReading | null => {
  const check = setup?.checks.find(({ id }) => id === 'disk');
  if (check === undefined) return null;
  const trimmed = check.text.trim();
  const match = FREE_DISK.exec(trimmed);
  if (match === null) return { status: check.status, free: null, detail: trimmed === '' ? null : trimmed };
  const detail = match[2]?.trim() ?? '';
  return { status: check.status, free: match[1] ?? null, detail: detail === '' ? null : detail };
};

/** The three compact tiles in one row above the charts: CedarLoom total, CPU with machine load, and Disk. */
export const resourceTiles = (
  { machine, total }: Resources,
  setup: SetupChecks | null,
): readonly [ResourceTileData, ResourceTileData, ResourceTileData] => [
  {
    id: 'cedarloom',
    rssBytes: total.rssBytes,
    ramShare: total.rssBytes / machine.totalBytes,
    usedShare: machine.usedBytes === 0 ? null : total.rssBytes / machine.usedBytes,
    processes: total.processes,
  },
  { id: 'cpu', usedCores: total.cpuPercent / 100, cores: machine.cores, load: machine.load },
  { id: 'disk', disk: diskReading(setup) },
];

// Vertical budget (px) at a 1280 px desktop viewport: shell header + tabs (145), compact tiles row (64), two gaps (16),
// overview heading + card chrome (56), and breakdown heading + table header (48) + rows (27 px each, plus Total row).
const FOLD_BUDGET = 700;
const OVERVIEW_BASE = 145 + 64 + 16 + 56 + 48;
const ROW_HEIGHT = 27;
const MIN_CHART = 104;
const MAX_CHART = 128;

/** Compact chart and ring sizes chosen so the overview (tiles, ring, 24 h chart and component breakdown) fits above 720 px at 1280 px wide. */
export const overviewSizing = (componentCount: number): OverviewSizing => {
  const fixed = OVERVIEW_BASE + (componentCount + 1) * ROW_HEIGHT;
  const chartHeight = Math.min(MAX_CHART, Math.max(MIN_CHART, FOLD_BUDGET - fixed));
  const ringSize = Math.min(124, chartHeight);
  return { chartHeight, ringSize, estimatedHeight: fixed + chartHeight };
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
 * The compressor and free memory readings of the last 24 hours before `now`, in runs that a gap of more than `gap` hours
 * breaks; readings without either figure are left out.
 */
export const gateDay = (past: readonly Reading[], now: number, gap: number): GatePoint[][] =>
  dayRuns(past, now, gap, ({ at, machine: { compressedBytes, freeBytes } }, x) => {
    const compressed = compressedBytes ?? null;
    const free = freeBytes ?? null;
    return compressed === null && free === null ? null : { at, x, compressed, free };
  });
