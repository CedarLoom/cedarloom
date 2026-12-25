import { expect, it } from 'vitest';
import { mergeResourceHistory, type ResourceReading } from './resources-history.ts';

const sample = (at: string, usedBytes: number, compressedBytes: number | null, freeBytes: number): ResourceReading => ({
  at,
  machine: {
    usedBytes,
    compressedBytes,
    freeBytes,
    pressure: 'normal',
  },
  components: { sandbox: { rssBytes: 100, cpuPercent: 5 } },
});

const live = (at: string, usedBytes: number, compressedBytes: number | null, freeBytes: number) => ({
  at,
  machine: {
    totalBytes: 1000,
    usedBytes,
    compressedBytes,
    freeBytes,
    pressure: 'normal' as const,
    load: 1,
    cores: 4,
    diskFreeBytes: 400,
    diskTotalBytes: 1000,
  },
  holds: null,
  gates: null,
  total: { rssBytes: 150, cpuPercent: 12, processes: 3 },
  components: [
    { id: 'sandbox' as const, rssBytes: 100, cpuPercent: 10, processes: 1, vmBytes: null, shared: null },
    { id: 'app' as const, rssBytes: 50, cpuPercent: 2, processes: 2 },
  ],
});

it('resources history line merges kept, watcher and live readings oldest first, deduplicated and capped at 24 hours', () => {
  const merged = mergeResourceHistory(
    [sample('2026-12-14T08:00:00.000Z', 100, 10, 50), sample('2026-12-15T06:00:00.000Z', 200, 20, 40)],
    [sample('2026-12-15T04:00:00.000Z', 180, 18, 45), sample('2026-12-15T06:00:00.000Z', 210, 21, 39)],
    live('2026-12-15T12:00:00.000Z', 250, 25, 30),
  );
  expect(merged).toEqual([
    sample('2026-12-15T04:00:00.000Z', 180, 18, 45),
    sample('2026-12-15T06:00:00.000Z', 210, 21, 39),
    {
      at: '2026-12-15T12:00:00.000Z',
      machine: { usedBytes: 250, compressedBytes: 25, freeBytes: 30, pressure: 'normal' },
      components: {
        sandbox: { rssBytes: 100, cpuPercent: 10 },
        app: { rssBytes: 50, cpuPercent: 2 },
      },
    },
  ]);
});

it('resources history line returns empty when no samples exist, and the live reading alone without them', () => {
  expect(mergeResourceHistory([], [])).toEqual([]);
  expect(mergeResourceHistory([], [], live('2026-12-15T12:00:00.000Z', 250, null, 30))).toEqual([
    {
      at: '2026-12-15T12:00:00.000Z',
      machine: { usedBytes: 250, compressedBytes: null, freeBytes: 30, pressure: 'normal' },
      components: {
        sandbox: { rssBytes: 100, cpuPercent: 10 },
        app: { rssBytes: 50, cpuPercent: 2 },
      },
    },
  ]);
});
