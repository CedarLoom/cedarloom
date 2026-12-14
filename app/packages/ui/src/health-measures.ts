import type { components } from './openapi.d.ts';

type Schemas = components['schemas'];
type Check = Schemas['SetupChecks']['checks'][number];
type Watched = Schemas['WatcherOverview'];

/** A count against its cap: a number, `auto` or another word the watcher prints for a cap it sets itself, or none. */
export interface Gauge {
  used: number;
  cap: number | string | null;
}

/** A scope's workers and, where it has them, its open pull requests, each against its cap. */
export interface ScopeLimits {
  scope: string;
  workers: Gauge;
  pulls: Gauge | null;
}

// The statuses that need the owner, failed first, and those that fold away.
const PROBLEMS = ['fail', 'warn'];
const FOLDED = new Set(['pass', 'advice']);

/**
 * The checks as the Health view shows them: the failed then the warning ones; all of them, those first, but the passed
 * ones and advice, which fold away.
 */
export const checkGroups = (checks: readonly Check[]): { problems: Check[]; shown: Check[]; folded: Check[] } => {
  const problems = PROBLEMS.flatMap((status) => checks.filter((check) => check.status === status));
  const others = checks.filter(({ status }) => !PROBLEMS.includes(status) && !FOLDED.has(status));
  return { problems, shown: [...problems, ...others], folded: checks.filter(({ status }) => FOLDED.has(status)) };
};

/**
 * Each scope's workers and open pull requests against their caps, as the watcher counts them: the host's worker cap is
 * the health's, and a worker without a pull request yet counts as open.
 */
export const scopeLimits = ({ health, limits }: Pick<Watched, 'health' | 'limits'>): ScopeLimits[] =>
  limits.map(({ name, workers, maxWorkers, open, starting, maxOpenPullRequests }) => ({
    scope: name,
    workers: { used: workers, cap: maxWorkers ?? (name === 'host' ? health.maxWorkers : null) },
    pulls:
      open === undefined && maxOpenPullRequests === undefined
        ? null
        : { used: (open ?? 0) + (starting ?? 0), cap: maxOpenPullRequests ?? null },
  }));

/** The held starts by the class of their reason, most first, then by class; a bar's share is its count of the most. */
export const heldBars = (
  byReason: Readonly<Record<string, number>>,
): { reason: string; count: number; share: number }[] => {
  const ranked = Object.entries(byReason)
    .filter(([, count]) => count > 0)
    .toSorted(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const most = ranked[0]?.[1] ?? 1;
  return ranked.map(([reason, count]) => ({ reason, count, share: count / most }));
};
