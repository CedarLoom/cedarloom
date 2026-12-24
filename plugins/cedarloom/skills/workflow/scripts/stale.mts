// Usage: node stale.mts <owner/repo#n | KEY-n> [<branch>]
// Run in the task branch's checkout. Exit 1 with the reason when issue n is closed (of an outside tracker providers.issueMap names, by
// its path or key, through that tracker's provider), or when an open pull request of the
// repository itself closes it whose branch is not the one checked out, or branch where given, as for a detached checkout, and whose head
// is not HEAD or before it: the work is done or taken elsewhere. A merged one says nothing of an open issue, which may have been opened again. A pull request named with neither branch nor head, as a Jira
// link without branch text, may be this checkout's: it ends nothing. Otherwise fetches
// the default branch from origin and prints its commits since the merge base that touch a file the branch changed, committed,
// uncommitted or untracked, one `git log --oneline` line each, and exits 0. Exit 3 for an issue that does not exist, 2 on a usage
// error or a failed gh or git call.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '@cedarloom/config/config';
import { hookFreeGit } from '@cedarloom/shared/git';
import { help } from '@cedarloom/shared/help';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { hosted, standalone } from '@cedarloom/providers/registry';
import type { ClosingPullRequest } from '@cedarloom/contracts/tracker';

const ISSUE = new RegExp(`^(${REPO_NAME.source.slice(1, -1)})#([1-9]\\d*)$`);
// An outside tracker's issue by its key, as Jira's PROJ-12.
const KEY = /^([A-Za-z0-9][A-Za-z0-9_-]{0,99})-([1-9]\d{0,9})$/;

// The issue provider of a repository or tracker: its providers.issueMap entry's, with the providers of the repository it maps to, else
// the repository's own.
function trackerFor(name: string) {
  const { issueMap } = resolveConfig({ project: null });
  const key = Object.keys(issueMap).find((k) => k.toLowerCase() === name.toLowerCase());
  const entry = key === undefined ? undefined : issueMap[key];
  const providers = entry ? { ...resolveConfig({ project: null, repo: entry.repo }).providers, issues: entry.issues } : resolveConfig({ project: null, repo: name }).providers;
  return hosted(providers, standalone()).issues;
}

// Why the issue's work is stale, or null when it is not; undefined for an issue that does not exist. own: whether a pull request is
// this checkout's, which one named with neither branch nor head may be.
function staleReason(repo: string, n: number, own: (pr: ClosingPullRequest) => boolean, ref = `${repo}#${n}`): string | null | undefined {
  const issue = trackerFor(repo).closing(repo, n);
  if (!issue) return undefined;
  if (issue.state !== 'OPEN') return `${ref} is closed`;
  const pr = issue.closedBy.find((p) => p.state === 'OPEN' && !p.isCrossRepository && (p.headRefName !== '' || p.headRefOid !== '') && !own(p));
  return pr ? `${ref} is closed by the open pull request #${pr.number} of the branch ${pr.headRefName}` : null;
}

function main(): number {
  const arg = process.argv[2] ?? '', match = ISSUE.exec(arg) ?? KEY.exec(arg);
  if (!match || process.argv.length > 4) { console.error('usage: node stale.mts <owner/repo#n | KEY-n> [<branch>]'); return 2; }
  const [, repo = '', n = ''] = match;
  // Literal pathspecs: a changed file named like pathspec magic means itself.
  const git = hookFreeGit(process.cwd(), undefined, 120_000, { GIT_LITERAL_PATHSPECS: '1' });
  const branch = process.argv[3] ?? git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  const before = (oid: string) => { try { git('merge-base', '--is-ancestor', oid, 'HEAD'); return true; } catch { return false; } };
  const reason = staleReason(repo, Number(n), (pr) => pr.headRefName === branch || before(pr.headRefOid), arg);
  if (reason === undefined) { console.error(`${arg}: no such issue`); return 3; }
  if (reason) { console.log(reason); return 1; }
  git('fetch', '--quiet', 'origin', 'HEAD');
  const base = git('merge-base', 'HEAD', 'FETCH_HEAD').trim();
  const files = [...git('diff', '--name-only', '-z', '--no-renames', base).split('\0'), ...git('ls-files', '-z', '--others', '--exclude-standard').split('\0')].filter(Boolean);
  // In parts, as a command line takes only so many paths.
  const found = new Set<string>();
  for (let i = 0; i < files.length; i += 200) for (const line of git('log', '--oneline', '--no-decorate', `${base}..FETCH_HEAD`, '--', ...files.slice(i, i + 200)).split('\n')) if (line) found.add(line);
  if (found.size) console.log([...found].join('\n'));
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { process.exitCode = main(); } catch (e) {
    console.error(String((e as { stderr?: unknown }).stderr || (e as Error).message).trim());
    process.exitCode = 2;
  }
}
