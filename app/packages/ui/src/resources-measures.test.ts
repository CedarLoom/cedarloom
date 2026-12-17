import { expect, it } from 'vitest';
import {
  byComponent,
  gateDay,
  historyGaps,
  memoryDay,
  memoryRing,
  overviewSizing,
  resourceTiles,
} from './resources-measures.ts';

const use = (rssBytes: number, cpuPercent = 0, processes = 1) => ({ rssBytes, cpuPercent, processes });
// 100 bytes of RAM, 60 used: CedarLoom 40, of it the sandbox 30, the workers 9.5 and the watcher 0.5.
const resources = {
  at: '2026-12-15T19:42:00.300Z',
  machine: {
    totalBytes: 100,
    usedBytes: 60,
    compressedBytes: null,
    freeBytes: 10,
    pressure: null,
    load: 2.5,
    cores: 4,
  },
  holds: null,
  total: use(40, 120, 9),
  components: [
    { id: 'watcher' as const, ...use(0.5, 4, 2), children: [] },
    { id: 'workers' as const, ...use(9.5, 60, 4), children: [] },
    { id: 'app' as const, ...use(0, 0, 0) },
    { id: 'other' as const, ...use(0, 5, 1) },
    { id: 'sandbox' as const, ...use(30, 51, 2), vmBytes: null, shared: null },
  ],
};

it('resources memory ring gives used, free and CedarLoom shares with clockwise segments summing to 100', () => {
  expect(memoryRing(resources)).toEqual({
    totalBytes: 100,
    usedBytes: 60,
    freeBytes: 40,
    cedarloomBytes: 40,
    usedShare: 0.6,
    freeShare: 0.4,
    cedarloomShare: 0.4,
    cedarloomOfUsed: 40 / 60,
    segments: [
      { part: 'sandbox', bytes: 30, percent: 30, offset: 0 },
      { part: 'workers', bytes: 9.5, percent: 9.5, offset: 30 },
      { part: 'cedarloom', bytes: 0.5, percent: 1, offset: 39.5 },
      { part: 'others', bytes: 20, percent: 20, offset: 40.5 },
      { part: 'free', bytes: 40, percent: 39.5, offset: 60.5 },
    ],
  });
});

it('resources tiles builds one row of CedarLoom total, CPU with load, and parsed disk check', () => {
  expect(
    resourceTiles(resources, {
      checks: [
        { id: 'gh', status: 'pass', text: 'gh: logged in' },
        { id: 'disk', status: 'fail', text: 'free disk 12 GiB, at or below the floor of 20 GiB' },
      ],
    }),
  ).toEqual([
    { id: 'cedarloom', rssBytes: 40, ramShare: 0.4, usedShare: 40 / 60, processes: 9 },
    { id: 'cpu', usedCores: 1.2, cores: 4, load: 2.5 },
    { id: 'disk', disk: { status: 'fail', free: '12 GiB', detail: 'at or below the floor of 20 GiB' } },
  ]);

  expect(
    resourceTiles(resources, { checks: [{ id: 'disk', status: 'pass', text: 'free disk 168.5 GiB in /home' }] })[2],
  ).toEqual({
    id: 'disk',
    disk: { status: 'pass', free: '168.5 GiB', detail: 'in /home' },
  });

  expect(resourceTiles(resources, null)[2]).toEqual({ id: 'disk', disk: null });
});

it('resources breakdown sorts components by memory then CPU use with their share of CedarLoom', () => {
  expect(byComponent(resources).map(({ component: { id }, share }) => [id, share])).toEqual([
    ['sandbox', 0.75],
    ['workers', 0.2375],
    ['watcher', 0.0125],
    ['other', 0],
    ['app', 0],
  ]);
});

it('resources fold keeps the overview above the 720 px desktop fold and tightens charts for more rows', () => {
  const typical = overviewSizing(5);
  expect(typical.estimatedHeight).toBeLessThanOrEqual(720);
  expect(typical.chartHeight).toBe(128);
  expect(typical.ringSize).toBe(124);

  const crowded = overviewSizing(10);
  expect(crowded.chartHeight).toBeLessThan(typical.chartHeight);
  expect(crowded.chartHeight).toBe(104);
});

// Readings of 2026-12-15 to 12:00 UTC: one older than a day, two 20 minutes apart, then one after a 40-minute gap. The
// sandbox, the workers and the watcher hold `bytes`.
const reading = (at: string, [sandbox, workers, watcher]: number[], used: number) => ({
  at,
  machine: { usedBytes: used, pressure: null },
  components: {
    sandbox: { rssBytes: sandbox ?? 0, cpuPercent: 0 },
    workers: { rssBytes: workers ?? 0, cpuPercent: 0 },
    watcher: { rssBytes: watcher ?? 0, cpuPercent: 0 },
  },
});
const past = [
  reading('2026-12-14T11:30:00.000Z', [9, 9, 9], 99),
  reading('2026-12-15T06:00:00.000Z', [30, 10, 2], 60),
  reading('2026-12-15T06:20:00.000Z', [31, 12, 2], 62),
  reading('2026-12-15T07:00:00.000Z', [0, 5, 1], 40),
];

it('the memory chart keeps the last 24 hours and breaks its runs at a gap of more than half an hour', () => {
  expect(memoryDay(past, Date.parse('2026-12-15T12:00:00.000Z'), 0.5)).toEqual([
    [
      { at: '2026-12-15T06:00:00.000Z', x: 18, sandbox: 30, workers: 10, cedarloom: 2, used: 60 },
      { at: '2026-12-15T06:20:00.000Z', x: 18 + 1 / 3, sandbox: 31, workers: 12, cedarloom: 2, used: 62 },
    ],
    [{ at: '2026-12-15T07:00:00.000Z', x: 19, sandbox: 0, workers: 5, cedarloom: 1, used: 40 }],
  ]);
});

const gateReading = (at: string, compressedBytes?: number | null, freeBytes?: number) => ({
  at,
  machine: {
    usedBytes: 60,
    ...(compressedBytes === undefined ? {} : { compressedBytes }),
    ...(freeBytes === undefined ? {} : { freeBytes }),
    pressure: null,
  },
  components: {},
});

it('the compressor and free memory chart keeps the last 24 hours, breaks over half-hour gaps and skips readings without them', () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  expect(gateDay(past, now, 0.5)).toEqual([]);
  const withGate = [
    gateReading('2026-12-14T11:30:00.000Z', 8, 2),
    gateReading('2026-12-15T06:00:00.000Z', 6, 3),
    gateReading('2026-12-15T06:20:00.000Z', 7, 2.5),
    gateReading('2026-12-15T06:30:00.000Z'),
    gateReading('2026-12-15T07:00:00.000Z', null, 4),
  ];
  expect(gateDay(withGate, now, 0.5)).toEqual([
    [
      { at: '2026-12-15T06:00:00.000Z', x: 18, compressed: 6, free: 3 },
      { at: '2026-12-15T06:20:00.000Z', x: 18 + 1 / 3, compressed: 7, free: 2.5 },
    ],
    [{ at: '2026-12-15T07:00:00.000Z', x: 19, compressed: null, free: 4 }],
  ]);
});

it('resources history line orders unsorted samples over a full day into one continuous run with no gaps', () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  // One sample every 30 minutes across the entire 24-hour window, shuffled out of order.
  const fullDay = Array.from({ length: 49 }, (_, index) =>
    reading(new Date(now - (48 - index) * 30 * 60_000).toISOString(), [10, 5, 1], 50 + (index % 5)),
  ).toReversed();
  const runs = memoryDay(fullDay, now, 0.5);
  expect(runs).toHaveLength(1);
  expect(runs[0]).toHaveLength(49);
  expect(runs[0]?.[0]?.x).toBe(0);
  expect(runs[0]?.at(-1)?.x).toBe(24);
  expect(historyGaps(runs, 0.5)).toEqual({ startedAt: '2026-12-14T12:00:00.000Z', gaps: [] });
});

it('resources history gaps marks leading, interior and trailing hours without samples and reports when recording started', () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  const runs = memoryDay(past, now, 0.5);
  expect(historyGaps(runs, 0.5)).toEqual({
    startedAt: '2026-12-15T06:00:00.000Z',
    gaps: [
      { from: 0, to: 18 },
      { from: 18 + 1 / 3, to: 19 },
      { from: 19, to: 24 },
    ],
  });

  // A single latest sample at now leaves the preceding 24 hours as one leading gap.
  const lone = memoryDay([reading('2026-12-15T11:55:00.000Z', [2, 1, 0], 60)], now, 0.5);
  expect(historyGaps(lone, 0.5)).toEqual({
    startedAt: '2026-12-15T11:55:00.000Z',
    gaps: [{ from: 0, to: 24 - 5 / 60 }],
  });
});
