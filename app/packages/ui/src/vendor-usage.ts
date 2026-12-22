import { type AccountUsage, type UsageReport, usageMeters } from '@cedarloom/core';

/** An agent's use at a glance: its best account, whether it is near a line or at one, and every account. */
export interface VendorUsage {
  agent: string;
  best: AccountUsage;
  tone: 'ok' | 'near' | 'limited';
  /** When the first account is free again, by the resets of its windows at their lines; null unless limited or unknown. */
  until: string | null;
  /** Every account, the most room first. */
  accounts: AccountUsage[];
}

/** The room an account has left: the smaller gap of its two windows to their lines; none at or past a line. */
export const room = ({ fiveHour, sevenDay }: AccountUsage): number =>
  Math.min(fiveHour.line - fiveHour.pct, sevenDay.line - sevenDay.pct);

// When the first account is free again: the later reset of its windows at their lines; null where none is known. Each
// account of a limited agent is at a line.
const freeAt = (accounts: readonly AccountUsage[]): string | null => {
  const frees = accounts.flatMap(({ fiveHour, sevenDay }) => {
    const resets = [fiveHour, sevenDay].filter(({ pct, line }) => pct >= line).map(({ resetsAt }) => resetsAt);
    return resets.every((reset): reset is string => reset !== null) ? [resets.reduce((a, b) => (a > b ? a : b))] : [];
  });
  return frees.reduce<string | null>((first, free) => (first === null || free < first ? free : first), null);
};

/** Each agent of the report with the account that has the most room, as the accounts provider picks it; `now` in milliseconds. */
export const vendorUsage = (report: UsageReport, nearPoints: number, now: number): VendorUsage[] => {
  const meters = usageMeters(report, nearPoints, now);
  return report.agents.flatMap(({ agent }) => {
    const accounts = meters.filter((meter) => meter.agent === agent).toSorted((a, b) => room(b) - room(a));
    const best = accounts[0];
    if (best === undefined) return [];
    let tone: VendorUsage['tone'] = 'ok';
    if (room(best) <= 0) tone = 'limited';
    else if (best.fiveHour.near || best.sevenDay.near) tone = 'near';
    return [{ agent, best, tone, until: tone === 'limited' ? freeAt(accounts) : null, accounts }];
  });
};
