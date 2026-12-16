// Usage: node stale.mts <owner/repo#n>
// Run in the task branch's checkout. Exit 1 with the reason when issue n is closed, or when an open or merged pull request of the
// repository itself closes it whose branch is not the one checked out and whose head is not HEAD or before it (a detached worker
// checkout of its own pull request): the work is done or taken elsewhere. Otherwise fetches
// the default branch from origin and prints its commits since the merge base that touch a file the branch changed, committed,
// uncommitted or untracked, one `git log --oneline` line each, and exits 0. Exit 2 on a usage error, an issue that does not exist,
// or a failed gh or git call.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../../../core/config.mts';
import { hookFreeGit } from '../../../core/git.mts';
import { help } from '../../../core/help.mts';
import { hosted, REPO_NAME, standalone } from '../../../core/registry.mts';
import type { ClosingPullRequest } from '../../../providers/issues/contract.mts';

const ISSUE = new RegExp(`^(${REPO_NAME.source.slice(1, -1)})#([1-9]\\d*)$`);

// Why the issue's work is stale, or null when it is not; undefined for an issue that does not exist. own: whether a pull request is
// this checkout's.
export function staleReason(repo: string, n: number, own: (pr: ClosingPullRequest) => boolean, tracker = hosted(resolveConfig({ project: null, repo }).providers, standalone()).issues): string | null | undefined {
  const issue = tracker.closing(repo, n);
  if (!issue) return undefined;
  if (issue.state !== 'OPEN') return `${repo}#${n} is closed`;
  const pr = issue.closedBy.find((p) => p.state !== 'CLOSED' && !p.isCrossRepository && !own(p));
  return pr ? `${repo}#${n} is closed by the ${pr.state.toLowerCase()} pull request #${pr.number} of the branch ${pr.headRefName}` : null;
}

function main(): number {
  const match = ISSUE.exec(process.argv[2] ?? '');
  if (!match || process.argv.length !== 3) { console.error('usage: node stale.mts <owner/repo#n>'); return 2; }
  const [, repo = '', n = ''] = match;
  // Literal pathspecs: a changed file named like pathspec magic means itself.
  const git = hookFreeGit(process.cwd(), undefined, 120_000, { GIT_LITERAL_PATHSPECS: '1' });
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  const before = (oid: string) => { try { git('merge-base', '--is-ancestor', oid, 'HEAD'); return true; } catch { return false; } };
  const reason = staleReason(repo, Number(n), (pr) => pr.headRefName === branch || before(pr.headRefOid));
  if (reason === undefined) { console.error(`${repo}#${n}: no such issue`); return 2; }
  if (reason) { console.log(reason); return 1; }
  git('fetch', '--quiet', 'origin', 'HEAD');
  const base = git('merge-base', 'HEAD', 'FETCH_HEAD').trim();
  const files = [...git('diff', '--name-only', '-z', '--no-renames', base).split('\0'), ...git('ls-files', '-z', '--others', '--exclude-standard').split('\0')].filter(Boolean);
  if (files.length) process.stdout.write(git('log', '--oneline', '--no-decorate', `${base}..FETCH_HEAD`, '--', ...files));
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { process.exitCode = main(); } catch (e) {
    console.error(String((e as { stderr?: unknown }).stderr || (e as Error).message).trim());
    process.exitCode = 2;
  }
}
