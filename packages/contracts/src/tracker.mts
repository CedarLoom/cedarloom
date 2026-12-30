// The tracker contract (docs/decisions/0009-providers-by-capability.md): what a forge's repository and issue providers do. Each forge's
// code is its repository.mts and issues.mts: github's in packages/providers/src/tracker/github, another's in the src folder of
// packages/tracker-azure, packages/tracker-gitea, packages/tracker-gitlab, packages/tracker-jira or packages/tracker-linear (the last
// two have issues.mts only). REPOSITORY_PROVIDERS and ISSUE_PROVIDERS list them for the registry.
//
// The repository providers: branches, commits, pull requests, reviews and review threads, checks and CI runs, alerts, collaborators
// and permissions, the authenticated user and the rate limits. A repository is a path the provider names and parses (parseRepository):
// the caller keeps it as it is. Each operation throws the runner's error, with gh's stderr, on a failed call.
//
// The issue providers: issues, their labels and comments, their events and timelines,
// and the issues that block one. ISSUE_PROVIDERS lists every implementation for the registry (github, plus experimental linear, jira,
// gitlab, gitea, forgejo and azure). A repository is the provider's repository or tracker path (owner/repo, team key, project key, or
// org/project/repo). A pull request's labels and comments are the repository provider's. With cached, supported REST reads use conditional ETag requests. Each operation throws on a failed call, with "HTTP 404" in the error on
// missing labels or resources. A state is OPEN or CLOSED.
import type { AlertKind, AlertTool, AlertUpdate, SecurityAlert } from './alerts.mts';
import { AZURE_ENV, FORGEJO_ENV, GH_ENV, GITEA_ENV, GL_ENV, JIRA_ENV, LINEAR_ENV } from './env.mts';
import type { HostedProvider, Support } from './names.mts';
import type { AnswerInput } from '@cedarloom/shared/question';
import type { EventReader, TriggerEvent } from './trigger-events.mts';

// One call of the provider's command line tool by its arguments and stdin: its stdout; a failed call throws with the tool's status,
// stdout and stderr. GitHub's is gh. of: the runner of another provider's tool by its program name, under the same environment, limits
// and stderr; a runner without it, as a test's, runs every tool. ms: the time limit of this call, by default the runner's.
export type Run = ((args: string[], input?: string, ms?: number) => string) & { of?: (tool: string) => Run };

// The trigger events each repository provider reports, which its triggerEvents reads.
const REPOSITORY_EVENTS: readonly TriggerEvent[] = [
  'pr.opened', 'pr.ready', 'pr.review-requested', 'pr.reviewed', 'pr.checks-failed', 'pr.checks-passed', 'pr.conflicted', 'pr.merged', 'pr.closed',
  'release.published', 'workflow.completed', 'branch.pushed',
];
const PULL_EVENTS: readonly TriggerEvent[] = ['pr.opened', 'pr.ready', 'pr.review-requested', 'pr.reviewed', 'pr.checks-failed', 'pr.checks-passed', 'pr.merged', 'pr.closed', 'branch.pushed'];
const AZURE_EVENTS: readonly TriggerEvent[] = [...PULL_EVENTS, 'pr.conflicted', 'workflow.completed'];

// The matrix rows of a repository provider beside its operations and events (docs/providers/matrix.md), each by its description.
export const REPOSITORY_FEATURES = {
  selfHosted: 'A self-hosted instance, through the host variable',
  stacks: 'Stacked pull requests merge in order',
  reviewBots: "A review bot's threads and comments are told apart",
  sandboxPush: 'A worker in the srt sandbox pushes its branch',
} as const;
// The matrix rows of the rules branchRules reads, each by its description.
export const BRANCH_RULES = {
  signedCommits: 'Signed commits',
  linearHistory: 'Linear history',
  mergeMethods: 'Allowed merge methods',
  requiredChecks: 'Required checks by name',
  upToDate: 'An up-to-date branch',
  approvals: 'Required approving reviews',
  codeOwners: 'Code owner review',
  lastPushApproval: 'Approval after the last push',
  staleApprovals: 'Approvals dropped on a push',
  resolvedThreads: 'Resolved review threads',
  requiredReviewers: 'Required reviewers by file pattern',
  commitPattern: 'Commit message pattern',
  branchPattern: 'Branch name pattern',
  pathLimits: 'File path, extension and size limits',
  queue: 'Merge queue or merge train',
  noDeletion: 'No branch deletion',
  noForcePush: 'No force push',
  bypass: 'A rule source the acting identity is exempt from drops out; one it may bypass is named',
} as const satisfies Record<Exclude<keyof BranchRules, 'bound' | 'bypassed' | 'bypassable' | 'other' | 'unread'> | 'bypass', string>;
export type RepositoryRow = Exclude<keyof RepositoryProvider, keyof RepositoryLinks> | TriggerEvent | keyof typeof REPOSITORY_FEATURES | keyof typeof BRANCH_RULES;

const GITEA_API = 'https://gitea.com/swagger.v1.json';
const FORGEJO_API = 'https://codeberg.org/swagger.v1.json';
const GITEA_RETARGET = 'https://github.com/go-gitea/gitea/blob/main/services/pull/pull.go';
const FORGEJO_RETARGET = 'https://forgejo.org/docs/latest/admin/config-cheat-sheet/';
const AZURE_GIT = 'https://learn.microsoft.com/en-us/rest/api/azure/devops/git/';
// Gitea and Forgejo name no editor of a comment or review, so one is told apart by its update time, which counts seconds.
const COMMENT_SECOND = { level: 'emulated', note: 'no editor is named: a text changed after its creation counts as edited by an unknown account, and an edit in the second of its creation is not seen' } as const;
const RULES_LATER = (note: string) => ({ level: 'unbuilt', note }) as const;
const NO_IDENTITY = RULES_LATER("the token's rights and the account's signing keys");
const NO_SETTINGS = { level: 'host', note: 'none of the settings doctor compares is read here' } as const;
const STATUS_ALONE = { level: 'emulated', note: "a commit status' description and link: the host has no check with a summary, text or annotations" } as const;
const NO_STACK_OP = (note: string, source: string) => ({ level: 'host', note, source }) as const;
const NO_STACKS = (source: string) => ({
  stacks: { level: 'emulated', note: 'sequential pull requests: the next part starts once the one below merged' },
  mergeStack: NO_STACK_OP('no stack feature', source), stackBelow: NO_STACK_OP('no stack feature', source),
}) as const;
// A provider without the read of the pages' data: the commands that show it make each call alone.
const NO_PAGE_READS = {
  pageReads: { level: 'none', note: 'the commands that show its data make each call alone' },
  projectFacts: { level: 'none', note: 'the Projects page shows them of GitHub alone' },
} as const;
// GitLab and Azure DevOps: no alert of theirs gets a fix run, so none waits for a tool.
const NO_ALERT_TOOL = { level: 'host', note: 'its alerts, as read, name no patched version, so no fix run waits for a tool that opens one' } as const;
const GITEA_REPOSITORY_SUPPORT = (api: string): Partial<Record<RepositoryRow, Support>> => ({
  checkDetails: STATUS_ALONE,
  repositorySettings: NO_SETTINGS,
  ruleOffer: { level: 'emulated', note: 'the rules of the default branch alone; who may push a protected tag is left to the owner', source: api },
  identity: NO_IDENTITY,
  requiredReviewers: { level: 'host', note: 'CODEOWNERS requests reviews and requires none', source: 'https://docs.gitea.com/usage/code-owners' },
  codeOwners: { level: 'host', note: 'CODEOWNERS requests reviews and requires none', source: 'https://docs.gitea.com/usage/code-owners' },
  linearHistory: { level: 'host', note: 'no linear history rule (unverified)', source: api },
  mergeMethods: RULES_LATER("the repository's allowed merge styles"),
  staleApprovals: RULES_LATER('the setting that dismisses stale approvals'),
  ...NO_APPROVAL,
  lastPushApproval: { level: 'host', note: 'stale approvals can be dismissed on a push, which is no approval after the last push (unverified)', source: api },
  resolvedThreads: { level: 'host', note: 'no rule requires resolved review threads (unverified)', source: api },
  commitPattern: { level: 'host', note: 'no commit message rule (unverified)', source: api },
  branchPattern: { level: 'host', note: 'no branch name rule (unverified)', source: api },
  pathLimits: RULES_LATER('protected file patterns'),
  queue: { level: 'host', note: 'no merge queue or train; auto-merge when checks pass is chosen per pull request, and the watcher never requests it', source: api },
  bypass: { level: 'emulated', note: "the push allowlist of a branch protection and an administrator's merge past it; an allowlist of teams counts where the login may read their members", source: api },
  testMerge: { level: 'host', note: 'no test merge commit of an open pull request; a merge is judged by the comparison of the base with a head that holds its tip' },
  rateLimits: { level: 'host', note: 'no rate limit endpoint; after a 429 each call of that process to the host fails at once until its `Retry-After` has passed, a minute without one' },
  stoppedJobs: { level: 'host', note: 'a job no runner took ends cancelled, as one a person cancelled does, and the API gives no reason', source: api },
  alerts: { level: 'host', note: 'no security alert API', source: api },
  alertTool: { level: 'host', note: 'no security alert API', source: api },
  alertUpdates: { level: 'host', note: 'no security alert API', source: api },
  ...NO_STACKS(api),
});

const WIP_TITLE = { level: 'emulated', note: 'the title prefix `WIP:`; a server whose own prefixes lack it refuses' } as const;
// The owner's approval beside an agent's needs two accounts, which CedarLoom sets up on GitHub alone.
const APPROVES_ON_GITHUB = { level: 'none', note: 'the watcher approves on GitHub alone, where a GitHub App opens the pull request' } as const;
const NO_APPROVAL = { approvePullRequest: APPROVES_ON_GITHUB, dismissApprovals: APPROVES_ON_GITHUB };
const ONE_COMMENT = { level: 'emulated', note: "one comment holds the review's text and its line comments" } as const;
// The repository providers by name: whether each is experimental, whether the guard refuses its owner steps (guarded), the variables
// of its CLI, the trigger events it reports and the matrix rows it does not support natively.
export const REPOSITORY_PROVIDERS: Record<string, HostedProvider<RepositoryRow>> = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ruleOffer: { level: 'emulated', note: "an environment's branches, the organization's issue deletion and a ruleset's bypass list are left to the owner" },
    identity: { level: 'emulated', note: 'GitHub does not say whether a fine-grained or app token may push' },
    bypass: { level: 'emulated', note: "a ruleset's bypass list; classic branch protection's admin exemption is not named" },
    mergeMethods: { level: 'emulated', note: "a ruleset's allowed merge methods; the repository's merge settings are not read" },
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    checkDetails: STATUS_ALONE,
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: { level: 'emulated', note: 'the title prefix `Draft:`', source: 'https://docs.gitlab.com/user/project/merge_requests/drafts/' },
    requiredChecks: { level: 'emulated', note: 'a required pipeline shows in the merge state, not as named checks' },
    repositorySettings: { level: 'emulated', note: 'Pipelines must succeed alone' },
    ruleOffer: { level: 'emulated', note: 'protection of an unprotected default branch and of the release tags, no force push, and Pipelines must succeed', source: 'https://docs.gitlab.com/api/protected_branches/' },
    identity: NO_IDENTITY,
    linearHistory: { level: 'emulated', note: "the project's fast-forward merge method" },
    upToDate: { level: 'emulated', note: "the project's fast-forward and semi-linear merge methods" },
    mergeMethods: RULES_LATER("the project's merge method and squash option"),
    lastPushApproval: RULES_LATER('the approval setting that removes approvals on a push'),
    staleApprovals: RULES_LATER('the approval setting that removes approvals on a push'),
    ...NO_APPROVAL,
    pathLimits: RULES_LATER("the push rule's file name pattern and largest file"),
    bypass: { level: 'host', note: 'protected branches name who may push and merge; no rule has a bypass list' },
    rateLimits: { level: 'host', note: 'limits come in response headers alone; a 429 answer holds the calls' },
    alertTool: NO_ALERT_TOOL,
    alertUpdates: NO_ALERT_TOOL,
    stoppedJobs: { level: 'emulated', note: "a job's failure_reason; each cancelled job counts as a person's, as the API names nobody", source: 'https://docs.gitlab.com/api/jobs/' },
    activeWorkflows: { level: 'emulated', note: "a project's pipeline counts as its one workflow" },
    ...NO_PAGE_READS,
  } },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(GITEA_API),
    comparedFiles: { level: 'emulated', note: 'read from the raw diff of the comparison', source: GITEA_API },
    pullRequestComments: COMMENT_SECOND,
    reviewComments: COMMENT_SECOND,
    reviews: COMMENT_SECOND,
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: WIP_TITLE,
    enqueuePullRequest: { level: 'unbuilt', note: 'Gitea 29.0 (unreleased) adds a merge queue API', source: GITEA_API },
    dequeuePullRequest: { level: 'unbuilt', note: 'Gitea 29.0 (unreleased) adds a merge queue API', source: GITEA_API },
    mergeQueue: { level: 'unbuilt', note: 'Gitea 29.0 (unreleased) adds a merge queue API', source: GITEA_API },
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP('no stack feature: once a branch is deleted, the server retargets the pull requests on it to the default branch or closes them, by its setting `RETARGET_CHILDREN_ON_MERGE`, which the API does not show', GITEA_RETARGET),
  } },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: REPOSITORY_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(FORGEJO_API),
    comparedFiles: { level: 'emulated', note: 'read from the raw diff of its one commit, or of the open pull request from base to head; any other comparison gives no files, as no API serves its diff', source: FORGEJO_API },
    pullRequestComments: COMMENT_SECOND,
    reviewComments: COMMENT_SECOND,
    reviews: COMMENT_SECOND,
    replyInThread: { level: 'emulated', note: 'a comment of the same review on the same line', source: FORGEJO_API },
    resolveThread: { level: 'host', note: 'no API that resolves a review thread', source: FORGEJO_API },
    reviewPullRequest: ONE_COMMENT,
    setPullRequestDraft: WIP_TITLE,
    activeWorkflows: { level: 'emulated', note: "the workflow files of the default branch; a disabled one counts too", source: FORGEJO_API },
    runJobs: { level: 'host', note: "Forgejo 15 has no API that lists a run's jobs; 16 lists them without steps, so a failed one is one failed step, and 17 gives each failed job's steps", source: FORGEJO_API },
    jobLog: { level: 'host', note: 'Forgejo 15 has no API that reads a job log; 16 and later have one', source: FORGEJO_API },
    mergeQueue: { level: 'host', note: 'no merge queue', source: FORGEJO_API },
    enqueuePullRequest: { level: 'host', note: 'no merge queue', source: FORGEJO_API },
    dequeuePullRequest: { level: 'host', note: 'no merge queue', source: FORGEJO_API },
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP('no stack feature: a merge that deletes its branch retargets the pull requests on it only where the server sets `RETARGET_CHILDREN_ON_MERGE`, which the API does not show', FORGEJO_RETARGET),
  } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: AZURE_EVENTS, support: {
    checkDetails: { level: 'emulated', note: "a commit status' description and link; a status set on the pull request alone gives none" },
    reviewPullRequest: ONE_COMMENT,
    pullRequestDraftedAt: { level: 'emulated', note: "the text of the pull request's system thread (unverified)" },
    'release.published': { level: 'host', note: 'Azure Repos has no releases' },
    alertTool: NO_ALERT_TOOL,
    alertUpdates: NO_ALERT_TOOL,
    repositorySettings: NO_SETTINGS,
    ruleOffer: { level: 'emulated', note: 'a new branch policy each for comment resolution, one reviewer and the build of a pipeline the owner picks; the branch permissions are left to the owner', source: 'https://learn.microsoft.com/en-us/rest/api/azure/devops/policy/configurations/create?view=azure-devops-rest-7.1' },
    staleApprovals: RULES_LATER('the policy setting that resets votes on a push'),
    ...NO_APPROVAL,
    identity: NO_IDENTITY,
    latestRelease: { level: 'host', note: 'Azure Repos has no releases' },
    mergeQueue: { level: 'host', note: 'no merge queue' },
    enqueuePullRequest: { level: 'host', note: 'no merge queue' },
    dequeuePullRequest: { level: 'host', note: 'no merge queue' },
    codeOwners: { level: 'host', note: 'no CODEOWNERS file; the automatically included reviewers policy is requiredReviewers', source: 'https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops' },
    queue: { level: 'host', note: 'no merge queue; auto-complete when the policies pass is chosen per pull request, and the watcher never requests it', source: 'https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops' },
    signedCommits: { level: 'host', note: 'no commit signature verification (unverified)' },
    upToDate: { level: 'host', note: 'no policy asks for it; a build policy can expire a build once the target branch moves (unverified)' },
    linearHistory: { level: 'emulated', note: 'a merge type policy without basic merge or semi-linear merge' },
    commitPattern: { level: 'host', note: 'no commit message policy (unverified)' },
    branchPattern: { level: 'host', note: 'no branch name policy (unverified)' },
    pathLimits: RULES_LATER('the repository policies for file size and path length'),
    noDeletion: RULES_LATER('branch security permissions'),
    noForcePush: RULES_LATER('branch security permissions'),
    bypass: { level: 'emulated', note: 'the permission to bypass policies when completing pull requests, which covers every policy', source: `${AZURE_GIT.replace('/git/', '/security/')}permissions/has-permissions?view=azure-devops-rest-7.1` },
    commitVerifications: { level: 'host', note: 'no commit signature verification; each commit reads unverified (unverified)' },
    pullRequestLabelEvents: { level: 'host', note: 'a pull request label keeps no history, as far as the labels API shows (names alone; unverified), so a cap stop is not lifted by its label and a reply resumes no question', source: `${AZURE_GIT}pull-request-labels/list?view=azure-devops-rest-7.1` },
    rateLimits: { level: 'emulated', note: 'from the rate limit headers of earlier answers' },
    stoppedJobs: { level: 'emulated', note: "a job's errors that name no parallel job or no matching agent (unverified); no wait for an agent that ran out, nor who cancelled a job", source: 'https://learn.microsoft.com/en-us/azure/devops/pipelines/troubleshooting/troubleshoot-start?view=azure-devops' },
    teamSlug: { level: 'emulated', note: "a team's id stands for its slug" },
    ...NO_STACKS('https://learn.microsoft.com/en-us/azure/devops/repos/git/complete-pull-requests?view=azure-devops'),
    ...NO_PAGE_READS,
    stackPullRequest: NO_STACK_OP('no stack feature: the target branch of a pull request changes by hand or by the API', 'https://learn.microsoft.com/en-us/azure/devops/repos/git/pull-requests?view=azure-devops'),
  } },
};

// A web page of a repository: an issue, a pull request, a CI run, a commit, the checks of a commit, or a security alert by its kind
// (dependabot, code-scanning, secret-scanning) and number; or the settings page of its branch and tag rules, or of its other settings.
export type Page = { kind: 'issue' | 'pullRequest' | 'run'; number: number } | { kind: 'commit' | 'checks'; sha: string } | { kind: 'alert'; alert: string; number: number } | { kind: 'rules' | 'settings' };

// A ruleset: its target (branch, tag, push), whether it is enforced (active), whether the authenticated user can always bypass it or
// is exempt from it (bypassed), the refs it covers and leaves out by the provider's patterns, and its rule types. bypass: who is on its
// bypass list, by kind and id, null where the login may not read it, absent where the host's rulesets have none. barred: its merge
// allowlist leaves the login out. unread: what of it the login may not read; one of tags with it and no rules stands for all of them.
export type Ruleset = { target: string; active: boolean; bypassed: boolean; include: string[]; exclude: string[]; rules: string[]; bypass?: BypassActor[] | null; barred?: true; unread?: string[] };
type BypassActor = { kind: string; id: number | null };

// The settings of a repository beside its rules that CedarLoom relies on, each whether it is on, null where the login may not read it,
// 'plan' where the repository's plan does not offer it;
// absent where the host has no such setting, or the repository nothing it holds for. limitedEnvironments: each deploy environment names
// the branches or tags that may deploy to it; keptIssues: members of the organization cannot delete issues; pinnedActions: a workflow
// runs only actions pinned to a full commit; mergeNeedsPipeline: a merge waits for a passed pipeline.
export type RepositorySetting = 'immutableReleases' | 'autoMerge' | 'deleteMergedBranches' | 'dependencyAlerts' | 'dependencyUpdates' | 'secretScanning' | 'pushProtection' | 'pinnedActions' | 'limitedEnvironments' | 'keptIssues' | 'mergeNeedsPipeline';
export type RepositorySettings = Partial<Record<RepositorySetting, boolean | null | 'plan'>>;

// A rule or setting a repository lacks, which cedarloom setup offers to set: of its default branch, of its release tags, or a setting.
export type HostRule = 'pull' | 'approval' | 'checks' | 'reviewers' | 'force' | 'deletion' | 'tagUpdate' | 'tagDeletion' | 'tagCreation' | RepositorySetting;
// Where the rule is to hold: the default branch, the newest release's tag, and for checks the check to require, with the app that reports it.
export type RuleTarget = { branch: string; tag: string | null; check?: { name: string; app: number | null } };
// The one request to the host that sets a rule, shown to the owner as it is and sent as it is; or a request for each check the owner may
// pick from, by its name, where the host lists them itself; or why CedarLoom does not offer it.
export type RuleChange = { method: 'POST' | 'PUT' | 'PATCH'; path: string; body: Record<string, unknown> };
export type RuleOffer = { change: RuleChange } | { pick: { check: string; change: RuleChange }[] } | { why: string };
// Who the provider's token acts as. login: null for an app's installation token, which has no user. push: whether it may push to the
// repository, null where the host does not tell for this kind of token. keys: the account's public keys that verify its commits, SSH ones
// as `<type> <key>`, GPG ones by key id; null where they were not read.
export type Identity = { login: string | null; push: boolean | null; keys: { ssh: string[]; gpg: string[] } | null };

// A team (on Azure DevOps a user or group by its identity id) a branch's pull request rule requires as reviewer, by its id, for the files that match one of patterns.
export type RequiredReviewer = { patterns: string[]; team: number | string };

// A commit message or branch name rule: the name must (or, negate, must not) match pattern by operator.
type RulePattern = { operator: 'starts_with' | 'ends_with' | 'contains' | 'regex'; pattern: string; negate: boolean };
// The answers of conditional requests, by request.
export type Etags = Map<string, { etag: string; out: string }>;
// The rules a branch enforces on the identity that reads them, in provider-neutral form. mergeMethods: null allows every method.
// pathLimits: the restricted file paths (globs) and extensions, the longest path and largest file in bytes. Every rule counts, as a
// merge without a bypass meets them all, but for a rule source the identity is exempt from; bypassed names those it may always bypass,
// bypassable the rules that hold less without them; other names rule types with no field here, unread what the
// identity may not read (on GitHub, classic branch protection without Administration read), so a gap never reads as no rule.
// upToDate: a head must hold the branch's tip to merge. staleApprovals: a push drops the approvals given before it.
export type BranchRules = {
  signedCommits: boolean; linearHistory: boolean; mergeMethods: ('merge' | 'squash' | 'rebase')[] | null;
  requiredChecks: string[]; upToDate: boolean; approvals: number; codeOwners: boolean; lastPushApproval: boolean; staleApprovals: boolean; resolvedThreads: boolean;
  requiredReviewers: RequiredReviewer[]; commitPattern: RulePattern[]; branchPattern: RulePattern[];
  pathLimits: { paths: string[]; extensions: string[]; maxPathLength: number | null; maxFileSize: number | null }; queue: MergeQueueRule | null;
  noDeletion: boolean; noForcePush: boolean; bypassed: string[]; bypassable: (keyof BranchRules)[]; other: string[]; unread: string[];
  // The required checks that only the app of that id may report, as a check run; a commit status of that name does not count for them (empty where the provider binds no check to an app).
  bound: { check: string; app: number }[];
};
// A merge queue or train a branch requires (a pull request lands only through it): its kind, the merge method it names (null where it
// names none), the most pull requests it merges as one group and the minutes it waits for the checks of a group, each null where the
// host names none.
export type MergeQueueRule = { kind: 'queue' | 'train'; method: 'merge' | 'squash' | 'rebase' | null; groupSize: number | null; timeoutMinutes: number | null };
// A pull request's removal from its merge queue or train: the host's reason, its time, and the commit the queue tested it at (the head of
// its merge group or train pipeline), whose runs hold the checks that failed; reason and commit null where the host names none.
export type QueueRemoval = { reason: string | null; at: string; commit: string | null };
// A branch without rules, which each provider's read fills in.
export const noRules = (): BranchRules => ({
  signedCommits: false, linearHistory: false, mergeMethods: null, requiredChecks: [], upToDate: false, approvals: 0, codeOwners: false, lastPushApproval: false, staleApprovals: false,
  resolvedThreads: false, requiredReviewers: [], commitPattern: [], branchPattern: [], pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null }, queue: null,
  noDeletion: false, noForcePush: false, bypassed: [], bypassable: [], other: [], unread: [], bound: [],
});

// Whether treeBlobs lists path for name: its last segment is name in any case, or holds a character outside ASCII, which a checkout that
// folds names may open as name.
export const mayBeNamed = (path: string, name: string): boolean => {
  const segment = path.split('/').at(-1) ?? '';
  return segment.toLowerCase() === name.toLowerCase() || /[^\x00-\x7f]/.test(segment);
};

// A file of a comparison: its path, and the path it was renamed or copied from (else null); its status (added, removed, modified,
// renamed, copied, changed); its added lines; its diff, null where the provider shows none (a binary file, say).
export type ComparedFile = { path: string; previousPath: string | null; status: string; additions: number; patch: string | null };

// An unresolved review thread by its opening comment: comment its id, null where unreadable; bot whether a bot wrote it; author a
// login (a bot's as <slug>[bot]); path and line where it sits, left where that line is on the base's side of the diff (a removed line); outdated once the code moved; answeredBy the login of its last reply
// where that reply carries the agent line, else null.
// A review comment with its thread (the id of the thread's opening comment); bot whether a bot wrote it; path, line and commit the file,
// line and commit it was written on, each null where the forge names none.
export type ReviewComment = Post & { thread: string; bot: boolean; path: string | null; line: number | null; commit: string | null };
export type Thread = { id: string; comment: string | null; bot: boolean; author: string | null; path: string; line: number | null; left?: true; outdated: boolean; url: string; body: string; answeredBy: string | null };
// A comment of a review on a line of a file, by the line's number at the reviewed head.
export type LineComment = { path: string; line: number; body: string };
// The text of a review and its line comments as one comment, for a host without such a review.
export const asOneComment = (body: string, comments: LineComment[]): string => [body, ...comments.map((c) => `\`${c.path}:${c.line}\`\n\n${c.body}`)].join('\n\n');
// A label added to (labeled) or removed from (unlabeled) a pull request, by the label's name, and when.
// by: the login that did it, null where the provider's API does not name it.
type LabelEvent = { event: 'labeled' | 'unlabeled'; label: string; at: string; by: string | null };

// A CI run: its workflow (pipeline) by name, file path and id; what started it (push, pull_request, schedule, ...); its status (queued,
// in_progress, completed) and once completed its conclusion (success, failure, cancelled, skipped, timed_out, startup_failure, ...);
// its attempt, from 1; the commit and repository it ran for (headRepository null where that was deleted); its creation and last
// update, and its page.
export type CiRun = { id: number; name: string; path: string; workflowId: number; event: string; status: string; conclusion: string | null; attempt: number; headSha: string; headRepository: string | null; createdAt: string; updatedAt: string; url: string };
// A job of a run and its steps, each with its conclusion and times, null before they are set.
export type RunStep = { name: string; conclusion: string | null; startedAt: string | null; completedAt: string | null };
export type RunJob = { id: number; name: string; conclusion: string | null; startedAt: string | null; completedAt: string | null; steps: RunStep[] };
// A job that ended outside its code, by the host's own word, and when: no runner was free, which a later run may meet (runner); no
// runner takes it until a person changes something, as its labels, the billing or a policy (blocked), both only for a job that ran no
// step; its run was cancelled on request (person); or the host cancelled it as another job of its matrix ended (matrix). why: that in a few words of the provider's own, none of the host's or the workflow's but labels.
export type StoppedJob = { name: string; endedAt: string | null; by: 'runner' | 'blocked' | 'person' | 'matrix'; why: string };

// A check of a commit: its name and the workflow (pipeline) whose run reports it, '' for a check outside one and null for a commit
// status, which the name alone tells apart; its state, pending or completed, and once completed its conclusion: SUCCESS, SKIPPED,
// NEUTRAL, FAILURE, TIMED_OUT, STARTUP_FAILURE, ERROR, CANCELLED, ACTION_REQUIRED or STALE, null while pending. runId: the CI run
// that reports it, null for none; startedAt and completedAt: ISO times, '' where the provider gives none; url: the check's page; by:
// who wrote it, an account's login or app/<slug> for an app, null where the read does not say; appId: the id of the app whose check
// run it is, absent for a commit status and where the provider names none.
export type Check = { name: string; workflow: string | null; state: 'pending' | 'completed'; conclusion: string | null; runId: number | null; startedAt: string; completedAt: string; url: string; by: string | null; appId?: number };
// A check with what its service says of it, each '' or empty where it gives none: a check run's title, summary, text and first 20
// annotations, as `<path>:<line>: <message>`; a commit status has its description as title alone. Text from outside: never trusted.
export type CheckDetail = Check & { title: string; summary: string; text: string; annotations: string[] };
export const statusDetail = (check: Check, description: string | null | undefined): CheckDetail => ({ ...check, title: description ?? '', summary: '', text: '', annotations: [] });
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
// What a repository's page shows of it: its latest release with the commits since (null where its tag is not among the 10
// newest) and its default branch with the state of its newest commit's checks.
export type ProjectFacts = {
  release: { tag: string; published: string | null; url: string } | null; unreleased: number | null;
  defaultBranch: string | null; checks: CheckState;
};
// What pageReads asks of a repository: its newest open issues with each of labels, first of them, the issues and pull requests items, the issues each of
// pulls closes, the comments of each of comments, and with facts its ProjectFacts and the text of its cedarloom.json.
export type PageAsk = { repo: string; labels: { name: string; first: number }[]; items: number[]; pulls: number[]; comments: number[]; facts: boolean };
// issues: those of each label, in the order asked, null where there are more than asked, up to 100. An item the answer lacks is left out; a pull request blocks none. file: as
// DefaultBranch gives it.
export type PageRead = {
  issues: (Pick<ListedIssue, 'number' | 'title' | 'state' | 'url' | 'labels' | 'assignees' | 'author' | 'createdAt' | 'updatedAt'>[] | null)[];
  items: { number: number; title: string; state: string }[];
  closing: { number: number; issues: { repo: string; number: number }[] }[];
  comments: { number: number; comments: { author: string | null; body: string }[] }[];
  // The issues each issue above blocks, listed, asked or closed by a pull request.
  blocking: { repo: string; number: number; blocks: Blocker[] }[];
  facts?: ProjectFacts;
  file?: string | null | false;
};
// The host's answers the watcher keeps in pulls.json for what is only shown (packages/watcher/src/records/page-answers.mts): each under the call that gives
// it, so the cedarloom command takes one in place of the same call.
// of: the state of what it depends on as it was read; a poll that finds it unchanged keeps the answer.
export type HostAnswer = { at: string; value: unknown; of?: string };
export type HostAnswers = Record<string, HostAnswer>;
export const answerKey = (capability: string, operation: string, args: unknown[]) => `${capability} ${operation} ${JSON.stringify(args)}`;
// A pull request found by its state, head or author: url its page; closedAt null while open.
export type PullRequestRef = { number: number; title: string; url: string; headRefName: string; headRefOid: string; isCrossRepository: boolean; labels: { name: string }[]; createdAt: string; closedAt: string | null; closes?: { repo: string; number: number }[] };

// One pull request: url its page; state OPEN, CLOSED or MERGED; author, reviewDecision as OpenPullRequest's; autoMerge: whether auto-merge is on;
// closedAt, mergedAt (ISO times) and mergeCommit (its sha) null until then.
export type PullRequest = {
  number: number; url: string; state: string; title: string; author: { login: string } | null; body: string; headRefName: string; headRefOid: string; baseRefName: string; isDraft: boolean; isCrossRepository: boolean;
  labels: { name: string }[]; mergeStateStatus: string; reviewDecision: string; autoMerge: boolean; createdAt: string; closedAt: string | null; mergedAt: string | null; mergeCommit: string | null;
};

// A repository an owner owns: its owner/repo name, whether it is archived or a fork, and the authenticated user's permission on it
// (ADMIN, MAINTAIN, WRITE, TRIAGE, READ), null where it has none.
export type OwnedRepository = { nameWithOwner: string; isArchived: boolean; isFork: boolean; viewerPermission: string | null };

// A repository's default branch: its name; its newest commit with the combined state of its checks and its newest 100 commits, newest
// first, each with whether an app authored it (bot); and the text of each file asked at its head: null for a missing file, false
// for one that is there but cannot be read as text (binary or too large).
export type DefaultBranch = { name: string; head: { oid: string; state: CheckState; history: { oid: string; bot: boolean }[] } | null; files: (string | null | false)[] };

// A repository's open pull requests read with its default branch: their count (null where the answer gives none), the newest list
// of them (null where none was asked or given), with their files where the provider lists them, and the default branch's newest commit with the combined state of its checks, null
// for a repository with no commits.
export type OpenPullRequests = { count: number | null; prs: (OpenPullRequest & Partial<ListedPullRequest>)[] | null; head: { oid: string; state: CheckState } | null };

// The provider's links, which need no call but for a Forgejo run's page: they read the provider's host from the environment at each call.
export type RepositoryLinks = {
  // The link of a page of repo, and the URL git clones repo from.
  webUrl(repo: string, page: Page): string;
  cloneUrl(repo: string): string;
  // The scheme and host its clone URLs name, as the provider's variables give them (https://gitlab.example.com:8443).
  origin(): string;
  // The line in a pull request body that closes issue n of repo on merge (GitHub: `Closes owner/repo#n`).
  closingLine(repo: string, n: number): string;
  // The repository an origin URL names on the provider's host; undefined for another host, a local path or a URL that names none.
  parseRepository(url: string): string | undefined;
  // The repository and the issue, pull request or CI run a link on the provider's host names, as the provider returns one (a run's
  // link may go on to one of its pages); undefined for any other link.
  parseWebUrl(url: string): { repo: string; kind: 'issue' | 'pullRequest' | 'run'; number: number } | undefined;
};

export type Visibility = 'public' | 'internal' | 'private';
// A host's own word for a repository's visibility; a word the contract does not know is neither public nor private.
export const visibilityOf = (word: unknown): Visibility => (word === 'public' || word === 'private' ? word : 'internal');
export type RepositoryProvider = RepositoryLinks & {
  // The authenticated user: its login, and the permission (ADMIN, MAINTAIN, WRITE, TRIAGE, READ) it has on repo.
  login(): string;
  viewerPermission(repo: string): string;
  // A login's permission on repo, as the REST API's legacy one: admin, write (maintain reads as write), read or none.
  permission(repo: string, login: string): string;
  // The logins of repo's admins, of a team's members, and a team's slug by its id in the organization of that id.
  admins(repo: string): string[];
  teamMembers(org: string, team: string): string[];
  teamSlug(orgId: number, team: number | string): string;
  // The type (User or Organization) and id of repo's owner.
  ownerAccount(repo: string): { type: string; id: number };
  // The core and GraphQL rate limits; GitHub does not count this read.
  rateLimits(): Record<'core' | 'graphql', { limit: number; remaining: number; reset: number }>;

  // Whether the authenticated user is an admin of repo, and its default branch; and its rulesets, without one deleted while they are read.
  repository(repo: string): { admin: boolean; defaultBranch: string };
  // Who reads repo: all, the signed-in accounts of its host, enterprise or organization alone (internal), or those given access (private).
  visibility(repo: string): Visibility;
  rulesets(repo: string): Ruleset[];
  // The rules branch enforces on the authenticated identity; on GitHub, by its rulesets and classic branch protection both. etags: the
  // answers of the last read, by request, for a provider whose rate limit counts no unchanged one; it puts this read's in.
  branchRules(repo: string, branch: string, etags?: Etags): BranchRules;
  repositorySettings(repo: string): RepositorySettings;
  // The request that gives repo a rule it lacks; it reads and sends no change. And the send of such a request, which only the owner's yes starts.
  ruleOffer(repo: string, rule: HostRule, target: RuleTarget): RuleOffer;
  applyRuleChange(repo: string, change: RuleChange): void;
  // Who acts on repo; keys: whether to read the account's signing keys. null where the provider does not read it.
  identity(repo: string, keys: boolean): Identity | null;
  // The tag of repo's newest release, null where it has none.
  latestRelease(repo: string): string | null;
  // The tip of branch, which must exist, and its head, null where the branch does not exist.
  branchTip(repo: string, branch: string): string;
  branchHead(repo: string, branch: string): string | null;
  // A commit's message and committer date (null where the provider names none), its committer date and its parents.
  commit(repo: string, sha: string): { message: string; date: string | null };
  commitDate(repo: string, sha: string): string;
  commitParents(repo: string, sha: string): string[];
  // How head compares with base (ahead, behind, identical, diverged), onePage: listing one commit of it; and the files of that
  // comparison, null where GitHub gives none.
  compareStatus(repo: string, base: string, head: string, onePage: boolean): string;
  comparedFiles(repo: string, base: string, head: string): ComparedFile[] | null;
  // The paths of the files of ref's tree, and the symbolic links of a commit's tree with whether GitHub truncated it.
  treeFiles(repo: string, ref: string): string[];
  treeLinks(repo: string, sha: string): { truncated: boolean; links: [path: string, sha: string][] };
  // The regular files of a commit's tree that mayBeNamed name, with whether GitHub truncated it.
  treeBlobs(repo: string, sha: string, name: string): { truncated: boolean; blobs: [path: string, sha: string][] };
  // A blob's text.
  blobText(repo: string, sha: string): string;
  // The names of a folder's files, and a file's raw text, by path in repo.
  folderFiles(repo: string, path: string): string[];
  rawFile(repo: string, path: string): string;

  // The trigger events of repo (packages/contracts/src/trigger-events.mts EventReader), for each event supportedEvents names.
  triggerEvents: EventReader;
  // The pull requests of repo in state, newest first; head and author filter them (author as app/<slug> filters by a GitHub App), limit
  // caps them; closes asks for the issues each closes on merge, left out by a provider whose list does not name them (closingIssues). And
  // the newest limit open ones in full.
  pullRequests(repo: string, filter: { state: 'open' | 'merged' | 'all'; head?: string; author?: string; limit?: number; closes?: boolean }): PullRequestRef[];
  openPullRequestList(repo: string, limit: number): ListedPullRequest[];
  // One pull request, its commits' shas, oldest first, and the issues it closes on merge, each by its repository and number.
  pullRequest(repo: string, n: number): PullRequest;
  pullRequestCommits(repo: string, n: number): string[];
  closingIssues(repo: string, n: number): { repo: string; number: number }[];
  // A pull request's state (open, closed) and whether it merged.
  pullRequestState(repo: string, n: number | string): { state: string; merged: boolean };
  // Its head and its test merge commit, '' while the host has not made it, null where the host makes none of an open pull request.
  testMerge(repo: string, n: number): { head: string; merge: string | null };
  // The paths its files have and had (a rename gives both), and whether each of its commits has a verified signature (true, false).
  pullRequestFiles(repo: string, n: number): string[];
  commitVerifications(repo: string, n: number): string[];
  // Opens a pull request of head into base and returns gh's output, its link; edits one's body; merges one by squash, pinned to head;
  // turns auto-merge off.
  createPullRequest(repo: string, head: string, base: string, title: string, body: string): string;
  editPullRequestBody(repo: string, n: number, body: string): void;
  // Uploads the image files and sets a pull request's body from bodyFile, each image it names by its path from that file's folder
  // pointed at its upload. A failure part way leaves the names of the files not uploaded in the body.
  uploadPullRequestImages(repo: string, n: number, bodyFile: string, files: string[]): void;
  mergePullRequest(repo: string, n: number, head: string): void;
  disableAutoMerge(repo: string, n: number): void;
  // Stacked pull requests: puts pull request n, whose base is pull request below's head branch, on the top of the stack that holds
  // below, or makes a stack of the two. Merges pull request n by squash, pinned to head, with the open pull requests below it in its
  // stack (GitLab merges the bottom one alone, and any other throws), or queues them where the base has a merge queue, and says what
  // happened: merged, queued, or pending (the host works on it). A host with no stack feature throws. stackBelow: the open pull requests
  // below n in its stack, bottom first (on GitLab the one right below alone), null where n is in no stack, as on a host without them.
  stackPullRequest(repo: string, below: number, n: number): void;
  mergeStack(repo: string, n: number, head: string): 'merged' | 'queued' | 'pending';
  stackBelow(repo: string, n: number): number[] | null;
  // Adds a label to pull request n, which repo gets where it has none of that name; removes one, and throws an HTTP 404 where it has
  // none; comments on it and returns the comment's link. A pull request's own number, which on GitLab and Azure DevOps is no issue's.
  addPullRequestLabel(repo: string, n: number, name: string): void;
  removePullRequestLabel(repo: string, n: number, name: string): void;
  commentPullRequest(repo: string, n: number, body: string): string;
  // Makes pull request n a draft, or ready for review again; and when it last became a draft, null where it never did after its opening or
  // the host does not say.
  setPullRequestDraft(repo: string, n: number, draft: boolean): void;
  pullRequestDraftedAt(repo: string, n: number): string | null;
  // Whether pull request n's base requires a merge queue, whether n is in it, and the last time the queue or a person took n out, null
  // where n is in it or never was (QueueRemoval); first: for one in it, whether it stands at the front or was put there, absent where the host can put
  // none there. Enqueues it, pinned to head, and returns the pull
  // request's head after the enqueue, or null for no queue entry (the queue then merges it by its own merge method); first puts it at the
  // front where the host can and lets the login, else at the end. Takes it out of the queue.
  mergeQueue(repo: string, n: number): { required: boolean; queued: boolean; removed: QueueRemoval | null; first?: boolean };
  enqueuePullRequest(repo: string, n: number, head: string, first?: boolean): string | null;
  dequeuePullRequest(repo: string, n: number): void;
  // The checks of pull request n's head in repo, else in the current folder's repository; [] while none is reported. Its workflow
  // is '' for a commit status too, which this read does not tell apart.
  pullRequestChecks(n: string, repo?: string): Check[];

  // The reviewers a pull request has requested, the logins whose approval or change request of head stands, and a review request
  // of users by login and teams by slug.
  requestedReviewers(repo: string, n: number): { users: string[]; teams: string[] };
  reviewersAt(repo: string, n: number, head: string): string[];
  requestReviewers(repo: string, n: number, who: { users: string[]; teams: string[] }): void;
  // Its reviews, each with its state (APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED) and at when it was submitted, without one not submitted yet, which has no such time, and its
  // review comments, each with its thread: the id of the thread's opening comment, as Thread names it (ReviewComment); cached: by a
  // conditional request, which a 304 answer, uncounted by GitHub, serves.
  reviews(repo: string, n: number, cached: boolean): (Post & { state: string })[];
  reviewComments(repo: string, n: number, cached: boolean): ReviewComment[];
  // Its comments apart from its reviews and review comments, and its label events, each oldest first and cached as reviews are. A
  // pull request's own number, which on GitLab and Azure DevOps is no issue's.
  // thread: the opening comment's id, as unresolvedThreads names it, of a comment in a thread that can be resolved.
  pullRequestComments(repo: string, n: number, cached: boolean): (Post & { thread?: string })[];
  pullRequestLabelEvents(repo: string, n: number, cached: boolean): LabelEvent[];
  // Submits one review of head on pull request n that neither approves nor asks for changes: body as its text and each of comments on its
  // line of head's side of the diff. A host without such a review gets one comment that holds them all.
  reviewPullRequest(repo: string, n: number, head: string, body: string, comments: LineComment[]): void;
  // Approves head on pull request n with body as the review's text. False where the head had moved by then: that approval is dismissed; null where that failed.
  approvePullRequest(repo: string, n: number, head: string, body: string): boolean | null;
  // Dismisses each approval login gave pull request n in an agent's text, never a person's, of any head but keep, and returns their heads.
  dismissApprovals(repo: string, n: number, login: string, keep: string | null): string[];
  // Its unresolved review threads, each by its opening comment; a reply in a comment's thread, returning the reply's link; and a
  // thread's resolve. repo null: the current folder's repository.
  unresolvedThreads(repo: string | null, n: number | string): Thread[];
  replyInThread(repo: string | null, n: number | string, comment: number | string, body: string): string;
  resolveThread(id: string): void;

  // The head repository of a run, '' where it was deleted.
  runHeadRepository(repo: string, id: number): string;
  // The runs of a head commit, every run of a branch, the newest 100 completed runs of a branch (cached), the ids of the active
  // workflows (cached), a run's jobs, those of them the host says ended outside their code (none where it does not say), a job's log, and
  // a rerun of a run's failed jobs.
  headRuns(repo: string, head: string): CiRun[];
  branchRuns(repo: string, branch: string): CiRun[];
  completedRuns(repo: string, branch: string): CiRun[];
  activeWorkflows(repo: string): number[];
  runJobs(repo: string, id: number): RunJob[];
  stoppedJobs(repo: string, id: number): StoppedJob[];
  jobLog(repo: string, id: number): string;
  rerunFailed(repo: string, id: number): void;
  // The open alerts of a kind in repo (cached).
  alerts(repo: string, kind: AlertKind): SecurityAlert[];
  // The provider's own tool in repo, and what it did for each open dependency alert, by the alert's number, one that did nothing yet too.
  // Each throws where the answer cannot be read.
  alertTool(repo: string): AlertTool;
  alertUpdates(repo: string): Record<number, AlertUpdate>;

  // The repositories owner owns, without those of others it collaborates on.
  ownerRepositories(owner: string): OwnedRepository[];
  // repo's default branch with the files at paths of its head, null for a repository with no commits; and the newest commit of the
  // default branch alone, null likewise.
  defaultBranch(repo: string, paths: string[]): DefaultBranch | null;
  defaultBranchHead(repo: string): string | null;
  // In one read, for each of asks: the open pull requests of repo, listing the newest list of them where list is above 0, and its
  // default branch's head; null for a repository the answer lacks. The read fails as a whole.
  openPullRequests(asks: { repo: string; list: number }[]): (OpenPullRequests | null)[];
  // In one read, what the pages show of each of asks beside its open pull requests, and the ProjectFacts of each of repos; null for a
  // repository the answer lacks. Only GitHub has them, any other provider throws.
  pageReads(asks: PageAsk[]): (PageRead | null)[];
  projectFacts(repos: string[]): (ProjectFacts | null)[];
  // The checks of commit sha in repo, all pages.
  commitChecks(repo: string, sha: string): Check[];
  // Those of them that no CI run reports, with what they say.
  checkDetails(repo: string, sha: string): CheckDetail[];
  // The checks on the heads of repo's 20 most recently updated open or merged pull requests, the first 100 of each.
  recentPullRequestChecks(repo: string): Check[];
  // In one read, the head and the paths of the first 100 files of each of pull requests numbers; one the answer lacks is left out.
  headFiles(repo: string, numbers: number[]): { number: number; head: string; files: string[] }[];
  // An opaque digest of pull requests numbers of repo that changes when one's head, state, draft, merge conflict, reviews, last update
  // or the count of its checks in each state changes. Only a comparison with an earlier digest of the same numbers means anything.
  pullRequestDigest(repo: string, numbers: number[]): string;
};

// The trigger events each issue provider reports, which its triggerEvents reads.
const GITHUB_ISSUE_EVENTS: readonly TriggerEvent[] = ['issue.opened', 'issue.labeled', 'issue.unlabeled', 'issue.assigned', 'issue.commented', 'issue.closed', 'issue.reopened', 'issue.matched'];
// The trackers with a workflow give status changes; each tracker takes an issue.matched query in its own language: GitLab's filter as JSON, Gitea's search text, WIQL, JQL, a Linear IssueFilter as JSON.
const FORGE_EVENTS: readonly TriggerEvent[] = ['issue.opened', 'issue.labeled', 'issue.unlabeled', 'issue.assigned', 'issue.commented', 'issue.closed', 'issue.reopened', 'issue.matched'];
const BOARD_EVENTS: readonly TriggerEvent[] = [...FORGE_EVENTS, 'issue.status-changed'];

// The matrix rows of an issue provider beside its operations and events (docs/providers/matrix.md), each by its description.
export const ISSUE_FEATURES = {
  selfHosted: 'A self-hosted instance, through the host variable',
  authorAccess: "An author's write access to the repository is read, for the author group of a task",
  authorBot: 'An issue an app or bot account wrote is told apart',
} as const;
export type IssueRow = keyof IssueProvider | TriggerEvent | keyof typeof ISSUE_FEATURES;

const NO_STATUS = { level: 'host', note: 'issues have no workflow status' } as const;
const GITEA_ISSUE_SUPPORT: Partial<Record<IssueRow, Support>> = {
  'issue.status-changed': NO_STATUS,
  close: { level: 'emulated', note: 'a duplicate gets the duplicate label and is closed' },
  origins: { level: 'emulated', note: 'one request per issue' },
  authorBot: { level: 'emulated', note: 'by the login: one that ends in [bot] and the Actions user' },
  comments: COMMENT_SECOND,
};

// The issue providers by name: whether each is experimental, whether the guard refuses its owner steps (guarded), the variables of its
// CLI, the trigger events it reports and the matrix rows it does not support natively.
export const ISSUE_PROVIDERS: Record<string, HostedProvider<IssueRow>> = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: GITHUB_ISSUE_EVENTS, support: {
    'issue.status-changed': { ...NO_STATUS, source: 'https://docs.github.com/en/rest/issues/issues' },
    picture: { level: 'emulated', note: 'by the signed link GitHub renders for an upload, where it gives one: Enterprise Server may not (unverified)', source: 'https://docs.github.com/en/rest/markdown/markdown' },
  } },
  linear: { experimental: true, guarded: true, env: LINEAR_ENV, supportedEvents: BOARD_EVENTS, support: {
    selfHosted: { level: 'host', note: 'Linear is a cloud service; LINEAR_HOST only moves the API host' },
    authorAccess: { level: 'host', note: 'its accounts are no repository logins, so an author counts as Team by trustedAuthors alone' },
  } },
  jira: { experimental: true, guarded: true, env: JIRA_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: 'emulated', note: 'a label exists once an issue carries it' },
    picture: { level: 'unbuilt', note: "the text CedarLoom reads leaves a file of the issue out, so the worker's brief does not name it" },
    authorAccess: { level: 'host', note: 'its accounts are no repository logins, so an author counts as Team by trustedAuthors alone' },
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: BOARD_EVENTS, support: {
    authorBot: { level: 'emulated', note: 'by the login GitLab gives the bot user of an access token' },
  } },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_ISSUE_SUPPORT },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: FORGE_EVENTS, support: { ...GITEA_ISSUE_SUPPORT, read: { level: 'emulated', note: 'no editor is named: an issue changed after its creation, by a label or comment too, counts as edited by an unnamed account with write access to the issues' } } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: 'emulated', note: 'a tag exists once a work item carries it' },
    authorBot: { level: 'emulated', note: 'by a login that ends in [bot]; a service account reads as a person' },
  } },
};

// A text someone wrote: an issue's or pull request's body, or a comment. author: a login, null for a deleted account; association: the
// author's tie to the repository (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ...); body: '' for none; at: when it was written, an
// ISO time; url: its page; editors: the accounts that edited its text, an issue's title too (empty: unedited).
export type Post = { author: string | null; association: string; body: string; at: string; url: string; editors: Editor[] };
// An account that changed a text after its author wrote it; UNKNOWN_EDITOR stands for an edit the provider cannot attribute, as where it
// names only the last of several, which no policy trusts.
export type Editor = { author: string | null; association: string };
export const UNKNOWN_EDITOR: Editor = { author: null, association: 'NONE' };
// An editor the provider cannot name either, of a text its host lets only the author and accounts with write access to the issues change:
// it counts in the repository's own tracker alone, and only where the author does (packages/watcher/src/issue-trust.mts).
export const UNNAMED_WRITER: Editor = { author: null, association: 'COLLABORATOR' };

// An issue or pull request as updatedSince gives it.
export type UpdatedIssue = { number: number; url: string; title: string; user: { login: string | null }; labels: string[]; createdAt: string; pullRequest: boolean };

// An issue as a list gives it; closedAt null while open; assignees: the logins it is assigned to, author: who opened it (null, a deleted account), where the provider gives them.
export type ListedIssue = { number: number; title: string; state: string; body: string; url: string; labels: { name: string }[]; assignees?: string[]; author?: string | null; createdAt: string; updatedAt: string; closedAt: string | null };

// One issue: stateReason (COMPLETED, NOT_PLANNED, DUPLICATE, REOPENED) and milestone (its title) null for none.
export type Issue = { state: string; stateReason: string | null; title: string; body: string; labels: { name: string }[]; milestone: string | null; createdAt: string; updatedAt: string };

// An issue or pull request with its body as a post: repo is the repository that holds it now, which a transferred issue changes.
export type Item = Post & { number: number; title: string; state: string; labels: { name: string }[]; repo: string; pullRequest: boolean };

// An event of an issue or pull request: event names it (labeled, unlabeled, closed, ...); label: the label of a labeled or unlabeled
// event, else null; actor: a login, null for none or a deleted account; to: where a tracker with a workflow gives them, the status a
// moved event moves to, or the assignee an assigned event names.
export type IssueEvent = { event: string; label: string | null; actor: string | null; at: string; to?: string };

// An issue that blocks another, in its repository.
export type Blocker = { repo: string; number: number; state: string };

// A pull request that closes an issue: its state is OPEN, CLOSED or MERGED; a fork's is cross-repository.
export type ClosingPullRequest = { number: number; state: string; headRefName: string; headRefOid: string; isCrossRepository: boolean };

// An issue's or pull request's label names and its newest 50 label additions, oldest first, each with the label as it is now
// (labelUpdatedAt: the label's last change, or '9999-12-31T23:59:59.000Z' when the provider cannot verify label renames so
// cap-unlock checks fail closed), when it was added and by whom (null: a deleted account).
export type LabelHistory = { labels: string[]; added: { label: string; labelUpdatedAt: string; at: string; actor: string | null }[] };

// Where an issue or pull request came from: its title, its author (a login, null for a deleted account), the author's tie to the
// repository as Post names it (null where the tracker does not say), whether an app or bot account wrote it, its label names and its body.
export type Origin = { title: string; author: string | null; association: string | null; bot: boolean; labels: string[]; body: string };

// Every issue of a repository in a state for a backlog inventory: viewerPermission (ADMIN, MAINTAIN, WRITE, TRIAGE, READ; null
// where unknown), complete (false when a page failed or hit a rate limit), the issues read before that, and any per-page or
// per-issue failures (such as a truncated comment list).
export type IssueInventory = {
  viewerPermission: string | null;
  complete: boolean;
  issues: Record<string, unknown>[];
  failures: { at: string; error: string }[];
};

// A pull request that closes an issue, with the commits and files a bench task needs: mergeCommit (its sha) and baseRepository
// (owner/repo) null where the provider gives none; files: the first 100 files changed, each with whether it was deleted.
export type SolvedPullRequest = {
  title: string; merged: boolean; mergedAt: string | null; baseRefOid: string; mergeCommit: string | null; baseRepository: string | null;
  changedFiles: number; files: { path: string; deleted: boolean }[];
};

// An issue with the pull requests that close it, for bench tasks.
export type SolvedIssue = { title: string; body: string; labels: string[]; closedBy: SolvedPullRequest[] };

// An issue or pull request with its question posts: the answer input (packages/shared/src/question.mts) without the owner's choice, and its repository.
export type QuestionRead = Omit<AnswerInput, 'letter' | 'text' | 'question'> & { repo: string };

export type IssueProvider = {
  // The issues of repo in state, newest first; label and search (GitHub's search syntax) filter them, limit caps them.
  list(repo: string, filter: { state: 'open' | 'closed' | 'all'; label?: string; search?: string; limit: number }): ListedIssue[];
  // Every issue of repo in state, paged, with its comments and closing pull requests, and the caller's permission on repo. Each
  // issue and comment has its editors (Post) where the provider reads them along; read and comments give them where it does not.
  inventory(repo: string, state: 'open' | 'closed' | 'all'): IssueInventory;
  // The issues of repo by number that exist (deleted, transferred or non-issue numbers left out), and repo's canonical name as the
  // provider writes it, each with the pull requests that close it and their commits and files.
  solved(repo: string, numbers: number[]): { repo: string; issues: Map<number, SolvedIssue> };
  // The issues and pull requests of repo updated after since (an ISO time), newest update first, at most limit of them: each one's
  // number, page, title, author, label names, creation time and whether it is a pull request.
  updatedSince(repo: string, since: string, limit: number): UpdatedIssue[];
  // One issue, and one issue or pull request with its body as a post.
  view(repo: string, n: number): Issue;
  // editors: whether to read who edited the title and body, a call of its own on GitHub; without it a GitHub item lists UNKNOWN_EDITOR, the other
  // providers always list them.
  read(repo: string, n: number, editors?: boolean): Item;
  // Its state, OPEN or CLOSED, its label names and the pull requests that close it, closed ones too; null for an issue that is deleted,
  // moved or no issue.
  closing(repo: string, n: number): { state: string; labels: string[]; closedBy: ClosingPullRequest[] } | null;
  // Its state, title, body, creation and last update (ISO times), label names and the first 50 pull requests that close it, without
  // closed ones, each with its state and whether it comes from a fork, and the logins it is assigned to where the provider gives them;
  // null for an issue that is deleted, moved or no issue.
  issue(repo: string, n: number): { state: string; title: string; body: string; createdAt: string; updatedAt: string; labels: string[]; assignees?: string[]; closedBy: { state: string; isCrossRepository: boolean }[] } | null;
  // In one read, the label history of each of items; null for an item the answer lacks, as one deleted. The read fails as a whole
  // only where it gives no answer.
  labelled(items: { repo: string; number: number }[]): (LabelHistory | null)[];
  // Where each of the issues of repo by number came from, in one read (at most 50 numbers); on GitHub, Gitea and Forgejo, whose pull
  // requests share the issues' numbers, a pull request's too. A number the tracker does not hold is left out.
  origins(repo: string, numbers: number[]): Map<number, Origin>;
  // Its REST id, which the dependency calls take, and the body of its last comment, '' with none.
  id(repo: string, n: number): string;
  lastComment(repo: string, n: number): string;

  // Files an issue with labels and returns its link.
  create(repo: string, title: string, labels: string[], body: string): string;
  // Changes an issue's title, body, labels or milestone (null: none).
  edit(repo: string, n: number, change: { title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; milestone?: string | null }): void;
  // Closes an issue with a reason or as a duplicate of another, comment posted with the close, or throws NoClosingStep (no-closing-step.mts); reopens one. canCloseAsDuplicate: whether
  // the close takes duplicateOf.
  close(repo: string, n: number, how: { reason?: string; duplicateOf?: number; comment?: string }): void;
  reopen(repo: string, n: number): void;
  canCloseAsDuplicate(): boolean;

  // Adds a label to an issue; repo gets the label where it has none of that name. Removes one, and throws an HTTP 404
  // where it has none. Creates a label in repo.
  addLabel(repo: string, n: number, name: string): void;
  removeLabel(repo: string, n: number, name: string): void;
  createLabel(repo: string, label: { name: string; description: string; color?: string }): void;
  // The names of repo's labels; null where the tracker keeps no list of them.
  labelNames(repo: string): string[] | null;

  // The authenticated account's login (repo: the repository it is asked for, where the host takes one: Azure DevOps names the
  // organization in it), and its permission (ADMIN, MAINTAIN, WRITE, TRIAGE, READ) on repo, '' where the tracker names none.
  login(repo?: string): string;
  viewerPermission(repo: string): string;
  // The comments of an issue or pull request, oldest first; a comment on an issue, returning its link.
  comments(repo: string, n: number, cached: boolean): Post[];
  comment(repo: string, n: number, body: string): string;
  // The request that reads the picture a link in the text of an issue of repo names, where it is an upload on the tracker's own host: its
  // address and the login that goes with it, to that address alone; null for any other link. ms: the time a call for it may take.
  picture(repo: string, link: string, ms?: number): { url: string; headers: Record<string, string> } | null;
  // An issue or pull request as cedarloom answer reads it again before it posts the owner's choice (packages/shared/src/question.mts): repo the
  // repository that holds it now, label with its last addition and removal as needsHuman, its newest 100 comments and label events, older
  // pages too while it is open, carries label and the viewer can push. The other providers build it from their own operations
  // (question-read.mts), which names no author for a post that anyone but the viewer edited.
  questionRead(repo: string, n: number, label: string): QuestionRead;
  // The trigger events of repo (packages/contracts/src/trigger-events.mts EventReader), for each event supportedEvents names.
  triggerEvents: EventReader;
  // The events and the timeline events of an issue or pull request, oldest first.
  events(repo: string, n: number, cached: boolean): IssueEvent[];
  timeline(repo: string, n: number): IssueEvent[];

  // The issues that block an issue, each with its stateReason as Issue has it, and those it blocks; a blocker added or removed by its REST id (id above).
  blockers(repo: string, n: number, cached: boolean): (Blocker & Pick<Issue, 'stateReason'>)[];
  blocking(repo: string, n: number): Blocker[];
  addBlocker(repo: string, n: number, id: string): void;
  removeBlocker(repo: string, n: number, id: string): void;
};
