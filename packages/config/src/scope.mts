// The repositories a read is about.
import { REPO_NAME } from '@cedarloom/contracts/names';
import { LOGIN } from './settings-watch.mts';

// Whether a repository, as owner/repo, is one of repos or belongs to one of owners, case aside; every one, and a row without one,
// without either: the --repo and --owner of kaizen.mts and score.mts report.
export function scope(repos: string[], owners: string[]): (repo: string | null) => boolean {
  for (const r of repos) if (!REPO_NAME.test(r)) throw new Error(`--repo takes owner/repo, not ${r}`);
  for (const o of owners) if (!LOGIN.test(o)) throw new Error(`--owner takes a GitHub user or organization, not ${o}`);
  if (!repos.length && !owners.length) return () => true;
  const named = new Set(repos.map((r) => r.toLowerCase()));
  const of = new Set(owners.map((o) => o.toLowerCase()));
  return (repo) => repo !== null && REPO_NAME.test(repo) && (named.has(repo.toLowerCase()) || of.has((repo.split('/')[0] ?? '').toLowerCase()));
}
