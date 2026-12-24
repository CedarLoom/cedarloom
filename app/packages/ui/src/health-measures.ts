import type { components } from './openapi.d.ts';

type Watched = components['schemas']['WatcherOverview'];

// The statuses of a check that ran, worst first, then skipped; any other status the app does not know shows after them.
const RANKED = ['fail', 'warn', 'skipped'];
// Passed checks and advice fold away under All checks.
const FOLDED = new Set(['pass', 'advice']);

/** The checks as the Health view lists them, and how many of those that ran (failed, warned or passed) passed. */
export interface CheckList<C> {
  /** The failed, then the warning checks. */
  problems: C[];
  /** Every check that does not fold, worst first. */
  shown: C[];
  /** The passed checks and the advice, in their order. */
  folded: C[];
  passed: number;
  ran: number;
}

export const checkList = <C extends { status: string }>(checks: readonly C[]): CheckList<C> => {
  const rank = ({ status }: C): number => (RANKED.includes(status) ? RANKED.indexOf(status) : RANKED.length);
  const shown = checks.filter(({ status }) => !FOLDED.has(status)).toSorted((a, b) => rank(a) - rank(b));
  return {
    problems: shown.filter(({ status }) => status === 'fail' || status === 'warn'),
    shown,
    folded: checks.filter(({ status }) => FOLDED.has(status)),
    passed: checks.filter(({ status }) => status === 'pass').length,
    ran: checks.filter(({ status }) => ['fail', 'warn', 'pass'].includes(status)).length,
  };
};

// The checks whose failure stops no work: host rules, alerts, and what only tells the owner more.
const ASIDE = new Set(['ruleset', 'required-check', 'alerts', 'heartbeat', 'otel', 'leftovers', 'memory-use']);

/** The failed checks that stop or endanger work now; a warning is advice and never one. */
export const stopping = <C extends { id: string; status: string }>(checks: readonly C[]): C[] =>
  checks.filter(({ id, status }) => status === 'fail' && !ASIDE.has(id.split(':')[0] ?? ''));

/**
 * The advice by what it says: the checks of one kind over several projects as one entry. The ids of a check with a project
 * read `<kind>:<owner/repo>` or `<kind>:<owner/repo>:<part>`.
 */
export const adviceGroups = <C extends { id: string }>(checks: readonly C[]): C[][] => [
  // A check without a project stands alone, also beside another of its id.
  ...Map.groupBy(checks, (check) => {
    const grouped = check.id.replace(/:[^:/]+\/[^:]+/, ':*');
    return grouped === check.id ? check : grouped;
  }).values(),
];

/** A count against its cap: a number, `auto` or another word the watcher prints for a cap it sets itself, or none. */
export interface Gauge {
  used: number;
  cap: number | string | null;
}

/** A scope's workers and its open pull requests, each against its cap. */
export interface ScopeLimits {
  scope: string;
  workers: Gauge;
  pulls: Gauge;
}

/**
 * Each scope's workers and open pull requests against their caps, as the watcher counts them: the host's worker cap is
 * the health's, and a worker without a pull request yet counts as open.
 */
export const scopeLimits = ({ health, limits }: Pick<Watched, 'health' | 'limits'>): ScopeLimits[] =>
  limits.map(({ name, workers, maxWorkers, open, starting, maxOpenPullRequests }) => ({
    scope: name,
    workers: { used: workers, cap: maxWorkers ?? (name === 'host' ? health.maxWorkers : null) },
    pulls: { used: open + starting, cap: maxOpenPullRequests },
  }));

/** How many more workers fit on the host beside those working, and what limits them; null without a recent start check. */
export const hostRoom = ({ limits }: Pick<Watched, 'limits'>) => {
  const host = limits.find(({ name }) => name === 'host');
  if (!host?.room) return null;
  const { limit, limitedBy, other } = host.room;
  return { working: host.workers, more: Math.max(0, limit - host.workers), limitedBy, other };
};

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
