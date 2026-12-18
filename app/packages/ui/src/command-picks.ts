import type { Picks } from './command-rank.ts';

const STORED = 'cedarloom.palette.picks';

// The most recent picks kept; older ones drop out.
const KEEP = 50;

const isPick = (value: unknown): value is Picks[string] =>
  typeof value === 'object' &&
  value !== null &&
  'count' in value &&
  'last' in value &&
  Number.isInteger(value.count) &&
  Number(value.count) >= 1 &&
  Number.isFinite(value.last);

/** The picks this browser kept; anything else in their place reads as none. */
export const readPicks = (storage: Pick<Storage, 'getItem'>): Picks => {
  let stored: unknown;
  try {
    stored = JSON.parse(storage.getItem(STORED) ?? '{}');
  } catch {
    // Storage another tab or the owner edited into no JSON holds no picks.
    return {};
  }
  if (typeof stored !== 'object' || stored === null) return {};
  return Object.fromEntries(Object.entries(stored).filter(([, pick]) => isPick(pick)));
};

/** The picks with one more of id at now, the oldest dropped past the kept number. */
export const withPick = (picks: Picks, id: string, now: number): Picks => {
  const next = { ...picks, [id]: { count: (picks[id]?.count ?? 0) + 1, last: now } };
  return Object.fromEntries(
    Object.entries(next)
      .toSorted(([, a], [, b]) => b.last - a.last)
      .slice(0, KEEP),
  );
};

/** Keeps the picks in this browser; ignores storage errors so pick history never blocks a command. */
export const keepPicks = (storage: Pick<Storage, 'setItem'>, picks: Picks): void => {
  try {
    storage.setItem(STORED, JSON.stringify(picks));
  } catch {
    // Browser storage may be full or disabled; picks stay in memory for this session.
  }
};

/** The ids of the picks, newest first. */
export const recentIds = (picks: Picks): string[] =>
  Object.entries(picks)
    .toSorted(([, a], [, b]) => b.last - a.last)
    .map(([id]) => id);
