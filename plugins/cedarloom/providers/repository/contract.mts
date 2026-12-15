// The repository providers (docs/decisions/0009-providers-by-capability.md): branches, commits, pull requests, reviews and review
// threads, checks and CI runs, alerts, collaborators and permissions, the authenticated user and the rate limits. GitHub, in
// github.mts beside this file, is the one implementation, which REPOSITORY_PROVIDERS lists for the registry. A repository is a path
// the provider names and parses (parseRepository): the caller keeps it as it is. A <T> operation hands back GitHub's JSON, typed by
// the caller; one that takes jq shapes GitHub's answer with that gh filter, one JSON value per line. Each operation throws the
// runner's error, with gh's stderr, on a failed call.
import type { ProviderStatus } from '../../core/registry.mts';
import type { Post } from '../issues/contract.mts';

// One call of the provider's command line tool by its arguments and stdin: its stdout; a failed call throws with the tool's status,
// stdout and stderr. GitHub's is gh.
export type Run = (args: string[], input?: string) => string;

// The repository providers by name: whether each is experimental and whether the guard refuses its owner steps (guarded).
export const REPOSITORY_PROVIDERS: Record<string, ProviderStatus> = { github: { experimental: false, guarded: true } };

// A web page of a repository: an issue, a pull request, a CI run, a commit, the checks of a commit, or a security alert by its kind
// (dependabot, code-scanning, secret-scanning) and number.
export type Page = { kind: 'issue' | 'pullRequest' | 'run'; number: number } | { kind: 'commit' | 'checks'; sha: string } | { kind: 'alert'; alert: string; number: number };

// A check of a commit: its name and the workflow (pipeline) whose run reports it, '' for a check outside one and null for a commit
// status, which the name alone tells apart; its state, pending or completed, and once completed its conclusion: SUCCESS, SKIPPED,
// NEUTRAL, FAILURE, TIMED_OUT, STARTUP_FAILURE, ERROR, CANCELLED, ACTION_REQUIRED or STALE, null while pending. runId: the CI run
// that reports it, null for none; startedAt and completedAt: ISO times, '' where the provider gives none; url: the check's page.
export type Check = { name: string; workflow: string | null; state: 'pending' | 'completed'; conclusion: string | null; runId: number | null; startedAt: string; completedAt: string; url: string };
// The combined state of a commit's checks: SUCCESS, FAILURE, ERROR, PENDING or EXPECTED; null for a commit without checks.
export type CheckState = string | null;

// An open pull request, as the watcher reads it. author: an app's login is app/<slug>, null for a deleted account. mergeable:
// MERGEABLE, CONFLICTING or UNKNOWN; mergeStateStatus: the provider's merge state (CLEAN, BLOCKED, BEHIND, DIRTY, ...);
// reviewDecision: APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or '' when no review is required. checks: the first 100 checks of
// its head.
export type OpenPullRequest = {
  number: number; url: string; title: string; headRefName: string; headRefOid: string; baseRefName: string; isDraft: boolean; isCrossRepository: boolean;
  labels: { name: string }[]; mergeable: string; mergeStateStatus: string; checks: Check[]; createdAt: string; updatedAt: string;
  reviewDecision: string; author: { login: string } | null;
};

// An open pull request with the paths of its first 100 files and its count of changed files.
export type ListedPullRequest = OpenPullRequest & { files: { path: string }[]; changedFiles: number };
// A pull request found by its state, head or author: closedAt null while open.
export type PullRequestRef = { number: number; headRefName: string; headRefOid: string; isCrossRepository: boolean; labels: { name: string }[]; createdAt: string; closedAt: string | null };

// One pull request: state OPEN, CLOSED or MERGED; author as OpenPullRequest's; autoMerge: whether auto-merge is on; closedAt,
// mergedAt (ISO times) and mergeCommit (its sha) null until then.
export type PullRequest = {
  number: number; state: string; author: { login: string } | null; body: string; headRefName: string; headRefOid: string; baseRefName: string; isDraft: boolean; isCrossRepository: boolean;
  labels: { name: string }[]; mergeStateStatus: string; autoMerge: boolean; createdAt: string; closedAt: string | null; mergedAt: string | null; mergeCommit: string | null;
};

// A repository an owner owns: its owner/repo name, whether it is archived or a fork, and the authenticated user's permission on it
// (ADMIN, MAINTAIN, WRITE, TRIAGE, READ), null where it has none.
export type OwnedRepository = { nameWithOwner: string; isArchived: boolean; isFork: boolean; viewerPermission: string | null };

// A repository's default branch: its name; its newest commit with the combined state of its checks and its newest 100 commits, newest
// first, each with whether an app authored it (bot); and the text of each file asked at its head: null for a missing file, false
// for one that is there but cannot be read as text (binary or too large).
export type DefaultBranch = { name: string; head: { oid: string; state: CheckState; history: { oid: string; bot: boolean }[] } | null; files: (string | null | false)[] };

// A repository's open pull requests read with its default branch: their count (null where the answer gives none), the newest list
// of them (null where none was asked or given), and the default branch's newest commit with the combined state of its checks, null
// for a repository with no commits.
export type OpenPullRequests = { count: number | null; prs: OpenPullRequest[] | null; head: { oid: string; state: CheckState } | null };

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

  // The pull requests of repo in state, newest first; head and author filter them, limit caps them. And the newest limit open ones in
  // full.
  pullRequests(repo: string, filter: { state: 'open' | 'merged' | 'all'; head?: string; author?: string; limit?: number }): PullRequestRef[];
  openPullRequestList(repo: string, limit: number): ListedPullRequest[];
  // One pull request, its commits' shas, oldest first, and the issues it closes on merge, each by its repository and number.
  pullRequest(repo: string, n: number): PullRequest;
  pullRequestCommits(repo: string, n: number): string[];
  closingIssues(repo: string, n: number): { repo: string; number: number }[];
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
  // The checks of pull request n's head in repo, else in the current folder's repository; [] while none is reported. Its workflow
  // is '' for a commit status too, which this read does not tell apart.
  pullRequestChecks(n: string, repo?: string): Check[];

  // The reviewers a pull request has requested, the logins whose approval or change request of head stands, and a review request
  // of users by login and teams by slug.
  requestedReviewers(repo: string, n: number): { users: string[]; teams: string[] };
  reviewersAt(repo: string, n: number, head: string): string[];
  requestReviewers(repo: string, n: number, who: { users: string[]; teams: string[] }): void;
  // Its reviews, each with its state (APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING) and at when it was submitted, and its
  // review comments; cached: by a conditional request, which a 304 answer, uncounted by GitHub, serves.
  reviews(repo: string, n: number, cached: boolean): (Post & { state: string })[];
  reviewComments(repo: string, n: number, cached: boolean): Post[];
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

  // The repositories owner owns, without those of others it collaborates on.
  ownerRepositories(owner: string): OwnedRepository[];
  // repo's default branch with the files at paths of its head, null for a repository with no commits; and the newest commit of the
  // default branch alone, null likewise.
  defaultBranch(repo: string, paths: string[]): DefaultBranch | null;
  defaultBranchHead(repo: string): string | null;
  // In one read, for each of asks: the open pull requests of repo, listing the newest list of them where list is above 0, and its
  // default branch's head; null for a repository the answer lacks. The read fails as a whole.
  openPullRequests(asks: { repo: string; list: number }[]): (OpenPullRequests | null)[];
  // The checks of commit sha in repo, all pages.
  commitChecks(repo: string, sha: string): Check[];
  // The checks on the heads of repo's 20 most recently updated open or merged pull requests, the first 100 of each: name,
  // workflowName and conclusion of a check run, context of a status.
  recentPullRequestChecks(repo: string): Check[];
  // In one read, the head and the paths of the first 100 files of each of pull requests numbers; one the answer lacks is left out.
  headFiles(repo: string, numbers: number[]): { number: number; head: string; files: string[] }[];
  // An opaque digest of pull requests numbers of repo that changes when one's head, state, draft, merge conflict, reviews, last update
  // or the count of its checks in each state changes. Only a comparison with an earlier digest of the same numbers means anything.
  pullRequestDigest(repo: string, numbers: number[]): string;

  // A GraphQL query of the caller's own shape, gh's output. A number variable goes as JSON (-F), a string as text (-f); paginate
  // follows $endCursor, jq filters the answer.
  graphql(query: string, variables?: Record<string, string | number>, read?: { paginate?: boolean; jq?: string }): string;
};
