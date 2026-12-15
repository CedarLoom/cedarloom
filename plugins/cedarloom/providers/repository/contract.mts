// The repository providers (docs/decisions/0009-providers-by-capability.md): branches, commits, pull requests, reviews and review
// threads, checks and CI runs, alerts, collaborators and permissions, the authenticated user and the rate limits. GitHub, in
// github.mts beside this file, is the one implementation, which REPOSITORY_PROVIDERS lists for the registry. A repository is a path
// the provider names and parses (parseRepository): the caller keeps it as it is. A <T> operation hands back GitHub's JSON, typed by
// the caller; one that takes jq shapes GitHub's answer with that gh filter, one JSON value per line. Each operation throws the
// runner's error, with gh's stderr, on a failed call.
import type { HostedProvider, ProviderEnv } from '../../core/registry.mts';

// gh's variables, which GitHub's repository and issue providers share: it reads its token from GH_ENTERPRISE_TOKEN for a GitHub
// Enterprise Server host, from GH_TOKEN for github.com and *.ghe.com (https://cli.github.com/manual/gh_help_environment).
export const GH_ENV: ProviderEnv = {
  token: (host) => (!host || /^(github\.com|[^:]+\.ghe\.com)(:\d+)?$/i.test(host) ? 'GH_TOKEN' : 'GH_ENTERPRISE_TOKEN'),
  host: 'GH_HOST',
  config: ['GH_CONFIG_DIR'],
  repo: ['GH_REPO'],
};

// The repository providers by name: whether each is experimental, whether the guard refuses its owner steps (guarded), and the
// variables of its CLI.
export const REPOSITORY_PROVIDERS: Record<string, HostedProvider> = { github: { experimental: false, guarded: true, env: GH_ENV } };

// A web page of a repository: an issue, a pull request, a CI run, a commit, the checks of a commit, or a security alert by its kind
// (dependabot, code-scanning, secret-scanning) and number.
export type Page = { kind: 'issue' | 'pullRequest' | 'run'; number: number } | { kind: 'commit' | 'checks'; sha: string } | { kind: 'alert'; alert: string; number: number };

// The provider's links, which need no call: they read the provider's host from the environment at each call.
export type RepositoryLinks = {
  // The link of a page of repo, and the URL git clones repo from.
  webUrl(repo: string, page: Page): string;
  cloneUrl(repo: string): string;
  // The repository an origin URL names on the provider's host; undefined for another host, a local path or a URL that names none.
  parseRepository(url: string): string | undefined;
  // The repository and the issue, pull request or CI run a link on the provider's host names, as the provider returns one (a run's
  // link may go on to one of its pages); undefined for any other link.
  parseWebUrl(url: string): { repo: string; kind: 'issue' | 'pullRequest' | 'run'; number: number } | undefined;
};

export type RepositoryProvider = RepositoryLinks & {
  // The authenticated user: its login, and the permission (ADMIN, MAINTAIN, WRITE, TRIAGE, READ) it has on repo.
  login(): string;
  viewerPermission(repo: string): string;
  // A login's permission on repo, as the REST API's legacy one: admin, write (maintain reads as write), read or none.
  permission(repo: string, login: string): string;
  // The logins of repo's admins, of a team's members, and a team's slug by its id in the organization of that id.
  admins(repo: string): string[];
  teamMembers(org: string, team: string): string[];
  teamSlug(orgId: number, team: number): string;
  // The type (User or Organization) and id of repo's owner.
  ownerAccount(repo: string): { type: string; id: number };
  // The core and GraphQL rate limits; GitHub does not count this read.
  rateLimits(): Record<'core' | 'graphql', { limit: number; remaining: number; reset: number }>;

  // The repository, its rulesets (one array per page), one ruleset, and one branch.
  repository<T>(repo: string): T;
  rulesets<T>(repo: string): T;
  ruleset<T>(repo: string, id: number): T;
  branch<T>(repo: string, name: string): T;
  // The rule types of branch's rulesets, and the required reviewers of their pull request rules.
  ruleTypes(repo: string, branch: string): string[];
  requiredReviewers<T>(repo: string, branch: string): T[];
  // The tip of branch, which must exist, and its head, null where the branch does not exist.
  branchTip(repo: string, branch: string): string;
  branchHead(repo: string, branch: string): string | null;
  // A commit, its committer date and its parents.
  commit<T>(repo: string, sha: string): T;
  commitDate(repo: string, sha: string): string;
  commitParents(repo: string, sha: string): string[];
  // How head compares with base (ahead, behind, identical, diverged), onePage: listing one commit of it; and the files of that
  // comparison, null where GitHub gives none.
  compareStatus(repo: string, base: string, head: string, onePage: boolean): string;
  comparedFiles<T>(repo: string, base: string, head: string): T[] | null;
  // The paths of the files of ref's tree, and the symbolic links of a commit's tree with whether GitHub truncated it.
  treeFiles(repo: string, ref: string): string[];
  treeLinks(repo: string, sha: string): { truncated: boolean; links: [path: string, sha: string][] };
  // A blob's text.
  blobText(repo: string, sha: string): string;
  // A folder's listing and a file's raw text, by path in repo.
  contents<T>(repo: string, path: string): T;
  rawFile(repo: string, path: string): string;

  // The pull requests of repo in state, newest first, with the gh pr list fields; head and author filter them, limit caps them.
  pullRequests<T>(repo: string, filter: { state: 'open' | 'merged' | 'all'; head?: string; author?: string; limit?: number }, fields: string): T[];
  // One pull request with the gh pr view fields.
  pullRequest<T>(repo: string, n: number, fields: string): T;
  // A pull request's state (open, closed) and whether it merged.
  pullRequestState(repo: string, n: number | string): { state: string; merged: boolean };
  // Its head and its test merge commit, '' while GitHub has none.
  testMerge(repo: string, n: number): { head: string; merge: string };
  // The paths its files have and had (a rename gives both), and whether each of its commits has a verified signature (true, false).
  pullRequestFiles(repo: string, n: number): string[];
  commitVerifications(repo: string, n: number): string[];
  // Opens a pull request of head and returns gh's output, its link; edits one's body; merges one by squash, pinned to head; turns
  // auto-merge off.
  createPullRequest(repo: string, head: string, title: string, body: string): string;
  editPullRequestBody(repo: string, n: number, body: string): void;
  mergePullRequest(repo: string, n: number, head: string): void;
  disableAutoMerge(repo: string, n: number): void;
  // The checks of pull request n's head in repo, else in the current folder's repository; [] while none is reported.
  pullRequestChecks<T>(n: string, repo?: string): T[];

  // The reviewers a pull request has requested, the logins whose approval or change request of head stands, and a review request
  // with gh api fields (reviewers[]=<login>, team_reviewers[]=<slug>).
  requestedReviewers(repo: string, n: number): { users: string[]; teams: string[] };
  reviewersAt(repo: string, n: number, head: string): string[];
  requestReviewers(repo: string, n: number, fields: string[]): void;
  // Its reviews and review comments through jq; cached: by a conditional request, which a 304 answer, uncounted by GitHub, serves.
  reviews<T>(repo: string, n: number, jq: string, cached: boolean): T[];
  reviewComments<T>(repo: string, n: number, jq: string, cached: boolean): T[];
  // Its unresolved review threads, each by its opening comment; a reply in a comment's thread, returning the reply's link; and a
  // thread's resolve. repo null: the current folder's repository.
  unresolvedThreads<T>(repo: string | null, n: number | string): T[];
  replyInThread(repo: string | null, n: number | string, comment: number | string, body: string): string;
  resolveThread(id: string): void;

  // The head repository of a run, '' where it was deleted.
  runHeadRepository(repo: string, id: number): string;
  // The runs of a head commit, every run of a branch through jq, the newest 100 completed runs of a branch (cached), the ids of the
  // active workflows (cached), a run's jobs, a job's log, and a rerun of a run's failed jobs.
  headRuns<T>(repo: string, head: string): T[];
  branchRuns<T>(repo: string, branch: string, jq: string): T[];
  completedRuns<T>(repo: string, branch: string): T[];
  activeWorkflows(repo: string): number[];
  runJobs<T>(repo: string, id: number): T[];
  jobLog(repo: string, id: number): string;
  rerunFailed(repo: string, id: number): void;
  // The alerts of repo's alert list at path (cached).
  alerts<T>(repo: string, path: string): T[];

  // A GraphQL query of the caller's own shape, gh's output. A number variable goes as JSON (-F), a string as text (-f); paginate
  // follows $endCursor, jq filters the answer.
  graphql(query: string, variables?: Record<string, string | number>, read?: { paginate?: boolean; jq?: string }): string;
};
