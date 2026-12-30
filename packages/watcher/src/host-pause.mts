// Whether the calls to a repository's host wait now, after a rate limit or to keep a budget.
import { holdHost, pausedAt } from '@cedarloom/providers/registry';
import { namesOf, userNames } from './common.mts';

// Why the calls to the host repo lives on wait, or with both those to its tracker's host, as `GitHub calls paused after a rate limit`; null
// while they go out. A repository whose config or host cannot be read names no host.
export function hostPause(repo: string, both = true): string | null {
  try {
    const names = namesOf(repo);
    return pausedAt(names.repository) ?? (both ? pausedAt(names.issues) : null);
  } catch { return null; }
}
// holdHost for the host whose limits ownRepository gives.
export const holdOwn = (at: number) => holdHost(userNames().repository, at);
