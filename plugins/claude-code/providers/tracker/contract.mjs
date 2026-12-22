const GH_ENV = {
  token: (host) => !host || /^(github\.com|[^:]+\.ghe\.com)(:\d+)?$/i.test(host) ? "GH_TOKEN" : "GH_ENTERPRISE_TOKEN",
  host: "GH_HOST",
  config: ["GH_CONFIG_DIR"],
  repo: ["GH_REPO"]
};
const GL_ENV = { token: () => "GITLAB_TOKEN", host: "GITLAB_HOST", extra: ["GITLAB_SUBFOLDER"], config: ["GLAB_CONFIG_DIR"], repo: ["GITLAB_REPO"] };
const GITEA_ENV = { token: () => "GITEA_TOKEN", host: "GITEA_HOST", config: [], repo: [] };
const FORGEJO_ENV = { token: () => "FORGEJO_TOKEN", host: "FORGEJO_HOST", config: [], repo: [] };
const AZURE_ENV = { token: () => "AZURE_DEVOPS_EXT_PAT", host: "AZURE_DEVOPS_ORG_URL", config: ["AZURE_CONFIG_DIR"], repo: [] };
const GITHUB_REPOSITORY_EVENTS = [
  "pr.opened",
  "pr.ready",
  "pr.review-requested",
  "pr.reviewed",
  "pr.checks-failed",
  "pr.checks-passed",
  "pr.conflicted",
  "pr.merged",
  "pr.closed",
  "release.published",
  "workflow.completed",
  "branch.pushed"
];
const PULL_EVENTS = ["pr.opened", "pr.ready", "pr.review-requested", "pr.reviewed", "pr.checks-failed", "pr.checks-passed", "pr.merged", "pr.closed", "branch.pushed"];
const GITLAB_EVENTS = [...PULL_EVENTS, "pr.conflicted", "release.published", "workflow.completed"];
const GITEA_EVENTS = [...PULL_EVENTS, "release.published", "workflow.completed"];
const FORGEJO_EVENTS = [...PULL_EVENTS, "release.published"];
const AZURE_EVENTS = [...PULL_EVENTS, "pr.conflicted", "workflow.completed"];
const REPOSITORY_FEATURES = {
  selfHosted: "A self-hosted instance, through the host variable",
  stacks: "Stacked pull requests merge in order",
  reviewBots: "A review bot's threads and comments are told apart",
  sandboxPush: "A worker in the srt sandbox pushes its branch"
};
const BRANCH_RULES = {
  signedCommits: "Signed commits",
  linearHistory: "Linear history",
  mergeMethods: "Allowed merge methods",
  requiredChecks: "Required checks by name",
  approvals: "Required approving reviews",
  codeOwners: "Code owner review",
  lastPushApproval: "Approval after the last push",
  resolvedThreads: "Resolved review threads",
  requiredReviewers: "Required reviewers by file pattern",
  commitPattern: "Commit message pattern",
  branchPattern: "Branch name pattern",
  pathLimits: "File path, extension and size limits",
  queue: "Merge queue or merge train",
  noDeletion: "No branch deletion",
  noForcePush: "No force push",
  bypass: "A rule source the acting identity is exempt from drops out; one it may bypass is named"
};
const GITEA_API = "https://gitea.com/swagger.v1.json";
const FORGEJO_API = "https://codeberg.org/swagger.v1.json";
const AZURE_GIT = "https://learn.microsoft.com/en-us/rest/api/azure/devops/git/";
const STACKS = { level: "emulated", note: "sequential pull requests: the next part starts once the one below merged" };
const STACK_OP = (note, source) => ({ level: "unbuilt", note, ...source ? { source } : {}, issue: 2691 });
const NO_STACK_OP = (note) => ({ level: "host", note });
const RULES_LATER = (note) => ({ level: "unbuilt", note, issue: 2575 });
const GITEA_REPOSITORY_SUPPORT = (api) => ({
  "pr.conflicted": { level: "unbuilt", note: "the list's mergeable is false for a draft and while the host tests the merge too, so it tells no conflict", source: api, issue: 2521 },
  requiredReviewers: { level: "host", note: "CODEOWNERS requests reviews and requires none", source: "https://docs.gitea.com/usage/code-owners" },
  codeOwners: { level: "host", note: "CODEOWNERS requests reviews and requires none", source: "https://docs.gitea.com/usage/code-owners" },
  linearHistory: { level: "host", note: "no linear history rule (unverified)", source: api },
  mergeMethods: RULES_LATER("the repository's allowed merge styles"),
  lastPushApproval: { level: "host", note: "stale approvals can be dismissed on a push, which is no approval after the last push (unverified)", source: api },
  resolvedThreads: { level: "host", note: "no rule requires resolved review threads (unverified)", source: api },
  commitPattern: { level: "host", note: "no commit message rule (unverified)", source: api },
  branchPattern: { level: "host", note: "no branch name rule (unverified)", source: api },
  pathLimits: RULES_LATER("protected file patterns"),
  queue: { level: "host", note: "no merge queue or train; auto-merge when checks pass is chosen per pull request, and the watcher never requests it", source: api },
  bypass: RULES_LATER("the push and merge allowlists"),
  testMerge: { level: "host", note: "no test merge commit of an open pull request (unverified)" },
  rateLimits: { level: "host", note: "no rate limit endpoint; a 429 answer holds the calls" },
  alerts: { level: "host", note: "no security alert API", source: api },
  stacks: STACKS
});
const REPOSITORY_PROVIDERS = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: GITHUB_REPOSITORY_EVENTS, support: {
    bypass: { level: "emulated", note: "a ruleset's bypass list; classic branch protection's admin exemption is not named" },
    mergeMethods: { level: "emulated", note: "a ruleset's allowed merge methods; the repository's merge settings are not read" }
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: GITLAB_EVENTS, support: {
    requiredChecks: { level: "emulated", note: "a required pipeline shows in the merge state, not as named checks" },
    linearHistory: { level: "emulated", note: "the project's fast-forward merge method" },
    mergeMethods: RULES_LATER("the project's merge method and squash option"),
    lastPushApproval: RULES_LATER("the approval setting that removes approvals on a push"),
    pathLimits: RULES_LATER("the push rule's file name pattern and largest file"),
    bypass: { level: "host", note: "protected branches name who may push and merge; no rule has a bypass list" },
    rateLimits: { level: "host", note: "limits come in response headers alone; a 429 answer holds the calls" },
    activeWorkflows: { level: "emulated", note: "a project's pipeline counts as its one workflow" },
    stacks: STACKS,
    stackPullRequest: STACK_OP("a merge request that targets another one's source branch is a stack, which glab stack (an experiment) manages", "https://docs.gitlab.com/user/project/merge_requests/reviews/stacked_merge_requests/"),
    mergeStack: STACK_OP("a merge train takes the merge requests of a stack in order (Premium)", "https://docs.gitlab.com/ci/pipelines/merge_trains/")
  } },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: GITEA_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(GITEA_API),
    enqueuePullRequest: { level: "unbuilt", note: "Gitea 29.0 (unreleased) adds a merge queue API", source: GITEA_API, issue: 2519 },
    dequeuePullRequest: { level: "unbuilt", note: "Gitea 29.0 (unreleased) adds a merge queue API", source: GITEA_API, issue: 2519 },
    mergeQueue: { level: "unbuilt", note: "Gitea 29.0 (unreleased) adds a merge queue API", source: GITEA_API, issue: 2519 },
    stackPullRequest: NO_STACK_OP("no stack feature: a pull request on another one's branch retargets once that one merges (unverified)"),
    mergeStack: NO_STACK_OP("no stack feature")
  } },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: FORGEJO_EVENTS, support: {
    ...GITEA_REPOSITORY_SUPPORT(FORGEJO_API),
    "workflow.completed": { level: "unbuilt", note: "the host lists Actions runs (/actions/runs) with fields of its own (updated, title, is_fork_pull_request), which the Gitea reader does not map", source: FORGEJO_API, issue: 2521 },
    mergeQueue: { level: "host", note: "no merge queue", source: FORGEJO_API },
    enqueuePullRequest: { level: "host", note: "no merge queue", source: FORGEJO_API },
    dequeuePullRequest: { level: "host", note: "no merge queue", source: FORGEJO_API },
    stackPullRequest: NO_STACK_OP("no stack feature: a pull request on another one's branch retargets once that one merges"),
    mergeStack: NO_STACK_OP("no stack feature")
  } },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: AZURE_EVENTS, support: {
    "release.published": { level: "host", note: "Azure Repos has no releases" },
    latestRelease: { level: "host", note: "Azure Repos has no releases" },
    mergeQueue: { level: "host", note: "no merge queue" },
    enqueuePullRequest: { level: "host", note: "no merge queue" },
    dequeuePullRequest: { level: "host", note: "no merge queue" },
    codeOwners: { level: "host", note: "no CODEOWNERS file; the automatically included reviewers policy is requiredReviewers", source: "https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops" },
    queue: { level: "host", note: "no merge queue; auto-complete when the policies pass is chosen per pull request, and the watcher never requests it", source: "https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops" },
    signedCommits: { level: "host", note: "no commit signature verification (unverified)" },
    linearHistory: { level: "emulated", note: "a merge type policy without basic merge or semi-linear merge" },
    commitPattern: { level: "host", note: "no commit message policy (unverified)" },
    branchPattern: { level: "host", note: "no branch name policy (unverified)" },
    pathLimits: RULES_LATER("the repository policies for file size and path length"),
    noDeletion: RULES_LATER("branch security permissions"),
    noForcePush: RULES_LATER("branch security permissions"),
    bypass: RULES_LATER("the bypass policies permission"),
    commitVerifications: { level: "host", note: "no commit signature verification; each commit reads unverified (unverified)" },
    pullRequestLabelEvents: { level: "host", note: "a pull request label keeps no history, as far as the labels API shows (names alone; unverified), so a cap stop is not lifted by its label and a reply resumes no question", source: `${AZURE_GIT}pull-request-labels/list?view=azure-devops-rest-7.1` },
    rateLimits: { level: "emulated", note: "from the rate limit headers of earlier answers" },
    teamSlug: { level: "emulated", note: "a team's id stands for its slug" },
    stacks: STACKS,
    stackPullRequest: NO_STACK_OP("no stack feature: the target branch of a pull request changes by hand"),
    mergeStack: NO_STACK_OP("no stack feature")
  } }
};
const noRules = () => ({
  signedCommits: false,
  linearHistory: false,
  mergeMethods: null,
  requiredChecks: [],
  approvals: 0,
  codeOwners: false,
  lastPushApproval: false,
  resolvedThreads: false,
  requiredReviewers: [],
  commitPattern: [],
  branchPattern: [],
  pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null },
  queue: null,
  noDeletion: false,
  noForcePush: false,
  bypassed: [],
  other: [],
  unread: [],
  bound: []
});
const mayBeNamed = (path, name) => {
  const segment = path.split("/").at(-1) ?? "";
  return segment.toLowerCase() === name.toLowerCase() || /[^\x00-\x7f]/.test(segment);
};
const ALERT_KINDS = ["dependabot", "code-scanning", "secret-scanning"];
const LINEAR_ENV = { token: () => "LINEAR_API_KEY", host: "LINEAR_HOST", config: [], repo: [] };
const JIRA_ENV = { token: () => "JIRA_API_TOKEN", host: "JIRA_URL", extra: ["JIRA_EMAIL"], config: [], repo: [] };
const GITHUB_ISSUE_EVENTS = ["issue.opened", "issue.labeled", "issue.unlabeled", "issue.assigned", "issue.commented", "issue.closed", "issue.reopened", "issue.matched"];
const FORGE_EVENTS = ["issue.opened", "issue.labeled", "issue.unlabeled", "issue.assigned", "issue.commented", "issue.closed", "issue.reopened", "issue.matched"];
const BOARD_EVENTS = [...FORGE_EVENTS, "issue.status-changed"];
const ISSUE_FEATURES = {
  selfHosted: "A self-hosted instance, through the host variable"
};
const NO_STATUS = { level: "host", note: "issues have no workflow status" };
const GITEA_ISSUE_SUPPORT = {
  "issue.status-changed": NO_STATUS,
  close: { level: "emulated", note: "a duplicate gets the duplicate label and is closed" }
};
const ISSUE_PROVIDERS = {
  github: { experimental: false, guarded: true, env: GH_ENV, supportedEvents: GITHUB_ISSUE_EVENTS, support: {
    "issue.status-changed": { ...NO_STATUS, source: "https://docs.github.com/en/rest/issues/issues" }
  } },
  linear: { experimental: true, guarded: true, env: LINEAR_ENV, supportedEvents: BOARD_EVENTS, support: {
    selfHosted: { level: "host", note: "Linear is a cloud service; LINEAR_HOST only moves the API host" }
  } },
  jira: { experimental: true, guarded: true, env: JIRA_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: "emulated", note: "a label exists once an issue carries it" }
  } },
  gitlab: { experimental: true, guarded: true, env: GL_ENV, supportedEvents: BOARD_EVENTS, support: {} },
  gitea: { experimental: true, guarded: true, env: GITEA_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_ISSUE_SUPPORT },
  forgejo: { experimental: true, guarded: true, env: FORGEJO_ENV, supportedEvents: FORGE_EVENTS, support: GITEA_ISSUE_SUPPORT },
  azure: { experimental: true, guarded: true, env: AZURE_ENV, supportedEvents: BOARD_EVENTS, support: {
    createLabel: { level: "emulated", note: "a tag exists once a work item carries it" }
  } }
};
const UNKNOWN_EDITOR = { author: null, association: "NONE" };
export {
  ALERT_KINDS,
  BRANCH_RULES,
  ISSUE_FEATURES,
  ISSUE_PROVIDERS,
  REPOSITORY_FEATURES,
  REPOSITORY_PROVIDERS,
  UNKNOWN_EDITOR,
  mayBeNamed,
  noRules
};
