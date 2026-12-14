import type { UsageReading, UsageReport } from './cedarloom.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** An account's use of a window against its usage line, in percent; near once it is within the near points of the line. */
export interface UsageMeter {
  pct: number;
  line: number;
  resetsAt: string | null;
  near: boolean;
}

/** An account of a host with its 5-hour and 7-day use against their lines. */
export interface AccountUsage {
  host: string;
  account: number;
  fiveHour: UsageMeter;
  sevenDay: UsageMeter;
}

/**
 * Each account's 5-hour and 7-day use against its lines, in the report's order; near within `nearPoints` of a line or past
 * it. A window whose reset passed by `now` holds no use, as a reading taken before it may be the last one while the watcher
 * is down. `now` in milliseconds.
 */
export const usageMeters = ({ hosts }: UsageReport, nearPoints: number, now: number): AccountUsage[] => {
  const meter = ({ pct, resetsAt }: UsageReport['hosts'][number]['accounts'][number]['fiveHour'], line: number) => {
    const reset = resetsAt !== null && Date.parse(resetsAt) <= now;
    const use = reset ? 0 : pct;
    return { pct: use, line, resetsAt: reset ? null : resetsAt, near: use >= line - nearPoints };
  };
  return hosts.flatMap(({ host, accounts }) =>
    accounts.map(({ account, fiveHour, sevenDay, lines }) => ({
      host,
      account,
      fiveHour: meter(fiveHour, lines.fiveHour),
      sevenDay: meter(sevenDay, lines.weekly),
    })),
  );
};

/**
 * `past` with each host's reading of `report` added once, by its time, keeping the readings of the 24 hours before each
 * host's last one, oldest first.
 */
export const usagePast = (past: readonly UsageReading[], { hosts }: UsageReport): UsageReading[] => {
  const known = new Set(past.map(({ host, at }) => `${host} ${at}`));
  const added = hosts
    .filter(({ host, readAt }) => !known.has(`${host} ${readAt}`))
    .map(({ host, readAt, accounts }) => ({
      host,
      at: readAt,
      fiveHour: accounts.map(({ account, fiveHour: { pct } }) => ({ account, pct })),
    }));
  const all = [...past, ...added];
  const last = new Map<string, number>();
  for (const { host, at } of all) last.set(host, Math.max(last.get(host) ?? -Infinity, Date.parse(at)));
  return all
    .filter(({ host, at }) => Date.parse(at) >= (last.get(host) ?? 0) - DAY_MS)
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
};
