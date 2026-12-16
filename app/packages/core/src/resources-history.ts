import type { Resources, ResourcesPast } from './cedarloom.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** One timestamped resource sample as `ResourcesPast.past` stores it. */
export type ResourceReading = ResourcesPast['past'][number];

const readingOf = ({ at, machine, components }: Resources): ResourceReading => ({
  at,
  machine: {
    usedBytes: machine.usedBytes,
    compressedBytes: machine.compressedBytes,
    ...(machine.freeBytes === undefined ? {} : { freeBytes: machine.freeBytes }),
    pressure: machine.pressure,
  },
  components: Object.fromEntries(components.map(({ id, rssBytes, cpuPercent }) => [id, { rssBytes, cpuPercent }])),
});

/**
 * Merges server-kept readings with the readings of `cedarloom resources --since 24h` and the live snapshot `current`,
 * deduplicating by timestamp, keeping the 24 hours before the newest reading, oldest first.
 */
export const mergeResourceHistory = (
  kept: readonly ResourceReading[],
  incoming: readonly ResourceReading[],
  current?: Resources,
): ResourceReading[] => {
  const byTime = new Map<string, ResourceReading>();
  for (const item of kept) byTime.set(item.at, item);
  for (const item of incoming) byTime.set(item.at, item);
  if (current !== undefined) byTime.set(current.at, readingOf(current));
  const ordered = [...byTime.values()].toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = ordered.at(-1);
  if (last === undefined) return [];
  const cutoff = Date.parse(last.at) - DAY_MS;
  return ordered.filter(({ at }) => Date.parse(at) >= cutoff);
};
