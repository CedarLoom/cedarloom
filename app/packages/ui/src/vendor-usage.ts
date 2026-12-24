import { type AccountsReport, type AccountUsage, usageMeters } from '@cedarloom/core';

/** An agent's use at a glance: its account with the most room, whether it is near a line or at one, and every account. */
export interface VendorUsage {
  agent: string;
  /** Null while no account in use has a usage window. */
  best: AccountUsage | null;
  tone: 'ok' | 'near' | 'limited' | 'unknown';
  /** When the first account is free again, by the resets of its windows at their lines; null unless limited or unknown. */
  until: string | null;
  /** Every account, or model group of one, the most room first, those without a window last. */
  accounts: AccountUsage[];
  /** Why the agent's reading failed; null where it was read. */
  why: string | null;
}

/** The room an account has left: the smallest gap of its windows to their lines; none at or past a line, null without a window. */
export const room = ({ windows }: AccountUsage): number | null =>
  windows.length === 0 ? null : Math.min(...windows.map(({ line, pct }) => line - pct));

const byRoom = (a: AccountUsage, b: AccountUsage): number => {
  const [left, right] = [room(a), room(b)];
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  return right - left;
};

// When the first account is free again: the later reset of its windows at their lines; null where none is known. Each
// account of a limited agent is at a line.
const freeAt = (accounts: readonly AccountUsage[]): string | null => {
  const frees = accounts.flatMap(({ windows }) => {
    const resets = windows.filter(({ pct, line }) => pct >= line).map(({ resetsAt }) => resetsAt);
    return resets.every((reset): reset is string => reset !== null) ? [resets.reduce((a, b) => (a > b ? a : b))] : [];
  });
  return frees.reduce<string | null>((first, free) => (first === null || free < first ? free : first), null);
};

const toneOf = (best: AccountUsage | null): VendorUsage['tone'] => {
  const left = best === null ? null : room(best);
  if (left === null) return 'unknown';
  if (left <= 0) return 'limited';
  return best?.windows.some(({ near }) => near) === true ? 'near' : 'ok';
};

/** Each agent the user config lists, in the report's order, with its accounts; `now` in milliseconds. */
export const vendorUsage = (report: AccountsReport, nearPoints: number, now: number): VendorUsage[] => {
  const meters = usageMeters(report, nearPoints, now);
  return report.agents
    .filter(({ listed }) => listed)
    .map(({ agent, why }) => {
      const accounts = meters.filter((meter) => meter.agent === agent).toSorted(byRoom);
      // An account switched off takes no start unless it is the active one, so its room is not the agent's.
      const used = accounts.filter(({ active, disabled, windows }) => (active || !disabled) && windows.length > 0);
      const best = used[0] ?? null;
      const tone = toneOf(best);
      return { agent, best, tone, until: tone === 'limited' ? freeAt(used) : null, accounts, why: why ?? null };
    });
};
