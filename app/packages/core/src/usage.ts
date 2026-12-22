import type { UsageReading, UsageReport } from './capacity.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Which share of a window the app shows: the part used, or the part left. */
export type UsageShows = 'used' | 'left';

/** A used percent as `shows` gives it, rounded to `digits` decimals; the part left is never below 0. */
export const shownPct = (used: number, shows: UsageShows, digits = 0): number => {
  const unit = 10 ** digits;
  const rounded = Math.round(used * unit);
  return (shows === 'left' ? Math.max(0, 100 * unit - rounded) : rounded) / unit;
};

/** An account's use of a window against its usage line, in percent; near once it is within the near points of the line. */
export interface UsageMeter {
  pct: number;
  line: number;
  resetsAt: string | null;
  near: boolean;
}

/** An account of an agent with its 5-hour and 7-day use against their lines. */
export interface AccountUsage {
  agent: string;
  account: number;
  fiveHour: UsageMeter;
  sevenDay: UsageMeter;
}

/**
 * A window's use against its line; near within `nearPoints` of the line or past it. A window whose reset passed by `now`
 * holds no use, as a reading taken before it may be the last one while the watcher is down. `now` in milliseconds.
 */
export const usageMeter = (
  { pct, resetsAt }: { pct: number; resetsAt: string | null },
  line: number,
  nearPoints: number,
  now: number,
): UsageMeter => {
  const reset = resetsAt !== null && Date.parse(resetsAt) <= now;
  const use = reset ? 0 : pct;
  return { pct: use, line, resetsAt: reset ? null : resetsAt, near: use >= line - nearPoints };
};

/** Each account's 5-hour and 7-day use against its lines, in the report's order, as `usageMeter` gives them. */
export const usageMeters = ({ agents }: UsageReport, nearPoints: number, now: number): AccountUsage[] => {
  const meter = (window: UsageReport['agents'][number]['accounts'][number]['fiveHour'], line: number) =>
    usageMeter(window, line, nearPoints, now);
  return agents.flatMap(({ agent, accounts }) =>
    accounts.map(({ account, fiveHour, sevenDay, lines }) => ({
      agent,
      account,
      fiveHour: meter(fiveHour, lines.fiveHour),
      sevenDay: meter(sevenDay, lines.weekly),
    })),
  );
};

/**
 * `past` with each agent's reading of `report` added once, by its time, keeping the readings of the 24 hours before each
 * agent's last one, oldest first.
 */
export const usagePast = (past: readonly UsageReading[], { agents }: UsageReport): UsageReading[] => {
  const known = new Set(past.map(({ agent, at }) => `${agent} ${at}`));
  const added = agents
    .filter(({ agent, readAt }) => !known.has(`${agent} ${readAt}`))
    .map(({ agent, readAt, accounts }) => ({
      agent,
      at: readAt,
      fiveHour: accounts.map(({ account, fiveHour: { pct } }) => ({ account, pct })),
    }));
  const all = [...past, ...added];
  const last = new Map<string, number>();
  for (const { agent, at } of all) last.set(agent, Math.max(last.get(agent) ?? -Infinity, Date.parse(at)));
  return all
    .filter(({ agent, at }) => Date.parse(at) >= (last.get(agent) ?? 0) - DAY_MS)
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
};
