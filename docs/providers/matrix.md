# Provider matrix

What each repository and issue provider supports, operation by operation: the contract operations, the trigger events and the features around them. GitHub is supported; the others are experimental, kept against responses recorded from each vendor's documentation and never against a live account ([Support](index.md#support); a live suite is tracked in [#2520](https://github.com/CedarLoom/cedarloom/issues/2520)). Linear and Jira are issue providers alone.

Each cell says how the provider supports the row:

- **native**: through the host's own API, as GitHub's provider does.
- **emulated**: by other means of the host, which the notes name.
- **host lacks**: the host has no such feature or API.
- **not built**: the host has it and the provider does not use it yet; the notes link the host's documentation and the issue that tracks it.
- **n/a**: the row does not apply to the provider.

`node .github/scripts/provider-matrix.mjs` writes the tables below from the provider declarations: each provider's operations as the registry makes them, its `supportedEvents`, whether the guard covers it, and its `support` entries in `plugins/cedarloom/providers/tracker/contract.mts`. A row a provider declares nothing for is native. The check fails on an event a provider neither reports nor declares, on a declaration of a row that does not exist, and on a "not built" cell that names no issue, so the page changes with the code.

<!-- generated:provider-matrix -->
## Repository providers

| Cells | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| native | 102 | 86 | 80 | 80 | 78 |
| emulated | 2 | 4 | 0 | 0 | 3 |
| host lacks | 0 | 2 | 10 | 13 | 10 |
| not built | 1 | 13 | 15 | 12 | 14 |
| n/a | 0 | 0 | 0 | 0 | 0 |

### Repository operations

| Operation | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| `activeWorkflows` | native | emulated | native | native | native |
| `addPullRequestLabel` | native | native | native | native | native |
| `admins` | native | native | native | native | native |
| `alerts` | native | native | host lacks | host lacks | not built ([#2523](https://github.com/CedarLoom/cedarloom/issues/2523)) |
| `blobText` | native | native | native | native | native |
| `branchHead` | native | native | native | native | native |
| `branchRules` | native | native | native | native | native |
| `branchRuns` | native | native | native | native | native |
| `branchTip` | native | native | native | native | native |
| `closingIssues` | native | native | native | native | native |
| `commentPullRequest` | native | native | native | native | native |
| `commit` | native | native | native | native | native |
| `commitChecks` | native | native | native | native | native |
| `commitDate` | native | native | native | native | native |
| `commitParents` | native | native | native | native | native |
| `commitVerifications` | native | native | native | native | host lacks |
| `compareStatus` | native | native | native | native | native |
| `comparedFiles` | native | native | native | native | native |
| `completedRuns` | native | native | native | native | native |
| `createPullRequest` | native | native | native | native | native |
| `defaultBranch` | native | native | native | native | native |
| `defaultBranchHead` | native | native | native | native | native |
| `dequeuePullRequest` | native | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | host lacks | host lacks |
| `disableAutoMerge` | native | native | native | native | native |
| `editPullRequestBody` | native | native | native | native | native |
| `enqueuePullRequest` | native | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | host lacks | host lacks |
| `folderFiles` | native | native | native | native | native |
| `headFiles` | native | native | native | native | native |
| `headRuns` | native | native | native | native | native |
| `jobLog` | native | native | native | native | native |
| `latestRelease` | native | native | native | native | host lacks |
| `login` | native | native | native | native | native |
| `mergePullRequest` | native | native | native | native | native |
| `mergeQueue` | native | emulated | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | host lacks | host lacks |
| `openPullRequestList` | native | native | native | native | native |
| `openPullRequests` | native | native | native | native | native |
| `ownerAccount` | native | native | native | native | native |
| `ownerRepositories` | native | native | native | native | native |
| `permission` | native | native | native | native | native |
| `pullRequest` | native | native | native | native | native |
| `pullRequestChecks` | native | native | native | native | native |
| `pullRequestComments` | native | native | native | native | native |
| `pullRequestCommits` | native | native | native | native | native |
| `pullRequestDigest` | native | native | native | native | native |
| `pullRequestFiles` | native | native | native | native | native |
| `pullRequestLabelEvents` | native | native | native | native | host lacks |
| `pullRequestState` | native | native | native | native | native |
| `pullRequests` | native | native | native | native | native |
| `rateLimits` | native | host lacks | host lacks | host lacks | emulated |
| `rawFile` | native | native | native | native | native |
| `recentPullRequestChecks` | native | native | native | native | native |
| `removePullRequestLabel` | native | native | native | native | native |
| `replyInThread` | native | native | native | native | native |
| `repository` | native | native | native | native | native |
| `requestReviewers` | native | native | native | native | native |
| `requestedReviewers` | native | native | native | native | native |
| `rerunFailed` | native | native | native | native | native |
| `resolveThread` | native | native | native | native | native |
| `reviewComments` | native | native | native | native | native |
| `reviewersAt` | native | native | native | native | native |
| `reviews` | native | native | native | native | native |
| `rulesets` | native | native | native | native | native |
| `runHeadRepository` | native | native | native | native | native |
| `runJobs` | native | native | native | native | native |
| `teamMembers` | native | native | native | native | native |
| `teamSlug` | native | native | native | native | emulated |
| `testMerge` | native | native | host lacks | host lacks | native |
| `treeBlobs` | native | native | native | native | native |
| `treeFiles` | native | native | native | native | native |
| `treeLinks` | native | native | native | native | native |
| `triggerEvents` | native | native | native | native | native |
| `unresolvedThreads` | native | native | native | native | native |
| `viewerPermission` | native | native | native | native | native |

- `activeWorkflows` on GitLab: emulated, a project's pipeline counts as its one workflow.
- `alerts` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no security alert API.
- `alerts` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/advancedsecurity/alerts/list?view=azure-devops-rest-7.2)): not built, Advanced Security (an add-on) lists alerts, [#2523](https://github.com/CedarLoom/cedarloom/issues/2523).
- `commitVerifications` on Azure DevOps: host lacks, no commit signature verification; each commit reads unverified (unverified).
- `dequeuePullRequest` on GitLab ([docs](https://docs.gitlab.com/api/merge_trains/)): not built, merge trains (Premium) drop a merge request by API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `dequeuePullRequest` on Gitea ([docs](https://gitea.com/swagger.v1.json)): not built, Gitea 29.0 (unreleased) adds a merge queue API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `dequeuePullRequest` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps: host lacks, no merge queue.
- `enqueuePullRequest` on GitLab ([docs](https://docs.gitlab.com/api/merge_trains/)): not built, merge trains (Premium) take a merge request by API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `enqueuePullRequest` on Gitea ([docs](https://gitea.com/swagger.v1.json)): not built, Gitea 29.0 (unreleased) adds a merge queue API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `enqueuePullRequest` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps: host lacks, no merge queue.
- `latestRelease` on Azure DevOps: host lacks, Azure Repos has no releases.
- `mergeQueue` on GitLab: emulated, reads whether the project has merge trains; one that has them gets no merge from the watcher.
- `mergeQueue` on Gitea ([docs](https://gitea.com/swagger.v1.json)): not built, Gitea 29.0 (unreleased) adds a merge queue API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `mergeQueue` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps: host lacks, no merge queue.
- `pullRequestLabelEvents` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-labels/list?view=azure-devops-rest-7.1)): host lacks, a pull request label keeps no history, as far as the labels API shows (names alone; unverified), so a cap stop is not lifted by its label and a reply resumes no question.
- `rateLimits` on GitLab: host lacks, limits come in response headers alone; a 429 answer holds the calls.
- `rateLimits` on Gitea, Forgejo: host lacks, no rate limit endpoint; a 429 answer holds the calls.
- `rateLimits` on Azure DevOps: emulated, from the rate limit headers of earlier answers.
- `teamSlug` on Azure DevOps: emulated, a team's id stands for its slug.
- `testMerge` on Gitea, Forgejo: host lacks, no test merge commit of an open pull request (unverified).

### Repository trigger events

| Trigger event | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| `pr.opened` | native | native | native | native | native |
| `pr.ready` | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) |
| `pr.review-requested` | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) |
| `pr.reviewed` | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) |
| `pr.checks-failed` | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) |
| `pr.checks-passed` | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) |
| `pr.conflicted` | native | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | native |
| `pr.merged` | native | native | native | native | native |
| `pr.closed` | native | native | native | native | native |
| `release.published` | native | native | native | native | host lacks |
| `workflow.completed` | native | native | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | not built ([#2521](https://github.com/CedarLoom/cedarloom/issues/2521)) | native |
| `branch.pushed` | native | native | native | native | native |

- `pr.ready` on GitLab ([docs](https://docs.gitlab.com/api/merge_requests/)), Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-requests?view=azure-devops-rest-7.1)): not built, the host has it; the provider reads one list per kind, and this event takes a read per pull request, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).
- `pr.review-requested` on GitLab ([docs](https://docs.gitlab.com/api/merge_request_approvals/)), Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-reviewers/list?view=azure-devops-rest-7.1)): not built, the host has it; the provider reads one list per kind, and this event takes a read per pull request, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).
- `pr.reviewed` on GitLab ([docs](https://docs.gitlab.com/api/merge_request_approvals/)), Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-reviewers/list?view=azure-devops-rest-7.1)): not built, the host has it; the provider reads one list per kind, and this event takes a read per pull request, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).
- `pr.checks-failed` on GitLab ([docs](https://docs.gitlab.com/api/pipelines/)), Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-statuses/list?view=azure-devops-rest-7.1)): not built, the host has it; the provider reads one list per kind, and this event takes a read per pull request, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).
- `pr.checks-passed` on GitLab ([docs](https://docs.gitlab.com/api/pipelines/)), Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-statuses/list?view=azure-devops-rest-7.1)): not built, the host has it; the provider reads one list per kind, and this event takes a read per pull request, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).
- `pr.conflicted` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): not built, the list's mergeable is false for a draft or a pending check too; a read per pull request tells them apart, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).
- `release.published` on Azure DevOps: host lacks, Azure Repos has no releases.
- `workflow.completed` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): not built, the host lists Actions runs (/actions/runs), which headRuns already reads, [#2521](https://github.com/CedarLoom/cedarloom/issues/2521).

### Repository features

| Feature | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| The guard refuses its owner steps, so the watcher starts workers on it | native | native | native | native | native |
| A self-hosted instance, through the host variable | native, `GH_HOST` | native, `GITLAB_HOST` | native, `GITEA_HOST` | native, `FORGEJO_HOST` | native, `AZURE_DEVOPS_ORG_URL` |
| Stacked pull requests merge in order | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) |
| A review bot's threads and comments are told apart | native | native | native | native | native |
| A worker in the srt sandbox pushes its branch | native | not built ([#2524](https://github.com/CedarLoom/cedarloom/issues/2524)) | not built ([#2524](https://github.com/CedarLoom/cedarloom/issues/2524)) | not built ([#2524](https://github.com/CedarLoom/cedarloom/issues/2524)) | not built ([#2524](https://github.com/CedarLoom/cedarloom/issues/2524)) |

- Stacked pull requests merge in order on GitHub ([docs](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs)), GitLab ([docs](https://docs.gitlab.com/user/project/merge_requests/reviews/stacked_merge_requests/)), Gitea, Forgejo, Azure DevOps: not built, no stack is recognized or merged in order, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- A worker in the srt sandbox pushes its branch on GitLab, Gitea, Forgejo, Azure DevOps: not built, the srt sandbox sets git's credential helper for GitHub alone, [#2524](https://github.com/CedarLoom/cedarloom/issues/2524).

### Repository branch rules

| Branch rule | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| Signed commits | native | native | native | native | host lacks |
| Linear history | native | emulated | host lacks | host lacks | emulated |
| Allowed merge methods | emulated | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | native |
| Required checks by name | native | emulated | native | native | native |
| Required approving reviews | native | native | native | native | native |
| Code owner review | native | native | host lacks | host lacks | not built ([#2522](https://github.com/CedarLoom/cedarloom/issues/2522)) |
| Approval after the last push | native | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | host lacks | host lacks | native |
| Resolved review threads | native | native | host lacks | host lacks | native |
| Required reviewers by file pattern | native | not built ([#2522](https://github.com/CedarLoom/cedarloom/issues/2522)) | host lacks | host lacks | not built ([#2522](https://github.com/CedarLoom/cedarloom/issues/2522)) |
| Commit message pattern | native | native | host lacks | host lacks | host lacks |
| Branch name pattern | native | native | host lacks | host lacks | host lacks |
| File path, extension and size limits | native | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) |
| No branch deletion | native | native | native | native | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) |
| No force push | native | native | native | native | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) |
| A rule source the acting identity is exempt from drops out; one it may bypass is named | emulated | host lacks | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) | not built ([#2575](https://github.com/CedarLoom/cedarloom/issues/2575)) |

- Signed commits on Azure DevOps: host lacks, no commit signature verification (unverified).
- Linear history on GitLab: emulated, the project's fast-forward merge method.
- Linear history on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no linear history rule (unverified).
- Linear history on Azure DevOps: emulated, a merge type policy without basic merge or semi-linear merge.
- Allowed merge methods on GitHub: emulated, a ruleset's allowed merge methods; the repository's merge settings are not read.
- Allowed merge methods on GitLab: not built, the project's merge method and squash option, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- Allowed merge methods on Gitea, Forgejo: not built, the repository's allowed merge styles, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- Required checks by name on GitLab: emulated, a required pipeline shows in the merge state, not as named checks.
- Code owner review on Gitea ([docs](https://docs.gitea.com/usage/code-owners)), Forgejo ([docs](https://docs.gitea.com/usage/code-owners)): host lacks, CODEOWNERS requests reviews and requires none.
- Code owner review on Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops)): not built, the automatically included reviewers policy takes path filters, [#2522](https://github.com/CedarLoom/cedarloom/issues/2522).
- Approval after the last push on GitLab: not built, the approval setting that removes approvals on a push, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- Approval after the last push on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, stale approvals can be dismissed on a push, which is no approval after the last push (unverified).
- Resolved review threads on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no rule requires resolved review threads (unverified).
- Required reviewers by file pattern on GitLab ([docs](https://docs.gitlab.com/user/project/codeowners/)): not built, Code Owners approval on a protected branch (Premium), [#2522](https://github.com/CedarLoom/cedarloom/issues/2522).
- Required reviewers by file pattern on Gitea ([docs](https://docs.gitea.com/usage/code-owners)), Forgejo ([docs](https://docs.gitea.com/usage/code-owners)): host lacks, CODEOWNERS requests reviews and requires none.
- Required reviewers by file pattern on Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops)): not built, the automatically included reviewers policy takes path filters, [#2522](https://github.com/CedarLoom/cedarloom/issues/2522).
- Commit message pattern on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no commit message rule (unverified).
- Commit message pattern on Azure DevOps: host lacks, no commit message policy (unverified).
- Branch name pattern on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no branch name rule (unverified).
- Branch name pattern on Azure DevOps: host lacks, no branch name policy (unverified).
- File path, extension and size limits on GitLab: not built, the push rule's file name pattern and largest file, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- File path, extension and size limits on Gitea, Forgejo: not built, protected file patterns, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- File path, extension and size limits on Azure DevOps: not built, the repository policies for file size and path length, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- No branch deletion on Azure DevOps: not built, branch security permissions, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- No force push on Azure DevOps: not built, branch security permissions, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- A rule source the acting identity is exempt from drops out; one it may bypass is named on GitHub: emulated, a ruleset's bypass list; classic branch protection's admin exemption is not named.
- A rule source the acting identity is exempt from drops out; one it may bypass is named on GitLab: host lacks, protected branches name who may push and merge; no rule has a bypass list.
- A rule source the acting identity is exempt from drops out; one it may bypass is named on Gitea, Forgejo: not built, the push and merge allowlists, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).
- A rule source the acting identity is exempt from drops out; one it may bypass is named on Azure DevOps: not built, the bypass policies permission, [#2575](https://github.com/CedarLoom/cedarloom/issues/2575).

## Issue providers

| Cells | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| native | 41 | 39 | 39 | 37 | 36 | 36 | 38 |
| emulated | 0 | 0 | 1 | 0 | 1 | 1 | 1 |
| host lacks | 1 | 1 | 0 | 0 | 1 | 1 | 0 |
| not built | 0 | 2 | 2 | 5 | 4 | 4 | 3 |
| n/a | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

### Issue operations

| Operation | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `addBlocker` | native | native | native | native | native | native | native |
| `addLabel` | native | native | native | native | native | native | native |
| `blockers` | native | native | native | native | native | native | native |
| `blocking` | native | native | native | native | native | native | native |
| `canCloseAsDuplicate` | native | native | native | native | native | native | native |
| `close` | native | native | native | native | emulated | emulated | native |
| `closing` | native | native | native | native | native | native | native |
| `comment` | native | native | native | native | native | native | native |
| `comments` | native | native | native | native | native | native | native |
| `create` | native | native | native | native | native | native | native |
| `createLabel` | native | native | emulated | native | native | native | emulated |
| `edit` | native | native | native | native | native | native | native |
| `events` | native | native | native | native | native | native | native |
| `id` | native | native | native | native | native | native | native |
| `inventory` | native | native | native | native | native | native | native |
| `issue` | native | native | native | native | native | native | native |
| `labelNames` | native | native | native | native | native | native | native |
| `labelled` | native | native | native | native | native | native | native |
| `lastComment` | native | native | native | native | native | native | native |
| `list` | native | native | native | native | native | native | native |
| `questionRead` | native | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) |
| `read` | native | native | native | native | native | native | native |
| `removeBlocker` | native | native | native | native | native | native | native |
| `removeLabel` | native | native | native | native | native | native | native |
| `reopen` | native | native | native | native | native | native | native |
| `solved` | native | native | native | native | native | native | native |
| `timeline` | native | native | native | native | native | native | native |
| `triggerEvents` | native | native | native | native | native | native | native |
| `updatedSince` | native | native | native | native | native | native | native |
| `view` | native | native | native | native | native | native | native |

- `close` on Gitea, Forgejo: emulated, a duplicate gets the duplicate label and is closed.
- `createLabel` on Jira: emulated, a label exists once an issue carries it.
- `createLabel` on Azure DevOps: emulated, a tag exists once a work item carries it.
- `questionRead` on Linear ([docs](https://linear.app/developers/graphql)), Jira ([docs](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/)), GitLab ([docs](https://docs.gitlab.com/api/notes/)), Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/comments/get-comments?view=azure-devops-rest-7.1-preview)): not built, cedarloom answer reads questions through the GitHub issue provider alone; the host has comments and label history, [#2525](https://github.com/CedarLoom/cedarloom/issues/2525).

### Issue trigger events

| Trigger event | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `issue.opened` | native | native | native | native | native | native | native |
| `issue.labeled` | native | native | native | native | native | native | native |
| `issue.unlabeled` | native | native | native | native | native | native | native |
| `issue.assigned` | native | native | native | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | native |
| `issue.commented` | native | native | native | native | native | native | native |
| `issue.closed` | native | native | native | native | native | native | native |
| `issue.reopened` | native | native | native | native | native | native | native |
| `issue.status-changed` | host lacks | native | native | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | host lacks | host lacks | native |
| `issue.matched` | native | native | native | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) | not built ([#2527](https://github.com/CedarLoom/cedarloom/issues/2527)) |

- `issue.assigned` on GitLab ([docs](https://docs.gitlab.com/api/notes/)): not built, issues have assignees, and system notes record a change, [#2527](https://github.com/CedarLoom/cedarloom/issues/2527).
- `issue.assigned` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): not built, the issue timeline records assignee changes, [#2527](https://github.com/CedarLoom/cedarloom/issues/2527).
- `issue.status-changed` on GitHub ([docs](https://docs.github.com/en/rest/issues/issues)), Gitea, Forgejo: host lacks, issues have no workflow status.
- `issue.status-changed` on GitLab ([docs](https://docs.gitlab.com/user/work_items/status/)): not built, work item statuses (Premium), [#2527](https://github.com/CedarLoom/cedarloom/issues/2527).
- `issue.matched` on GitLab ([docs](https://docs.gitlab.com/api/issues/)): not built, the issue list takes search, label, assignee and milestone filters, [#2527](https://github.com/CedarLoom/cedarloom/issues/2527).
- `issue.matched` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): not built, the issue search takes a query (q), [#2527](https://github.com/CedarLoom/cedarloom/issues/2527).
- `issue.matched` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1)): not built, WIQL queries work items, [#2527](https://github.com/CedarLoom/cedarloom/issues/2527).

### Issue features

| Feature | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| The guard refuses its owner steps, so the watcher starts workers on it | native | native | native | native | native | native | native |
| A self-hosted instance, through the host variable | native, `GH_HOST` | host lacks | native, `JIRA_URL` | native, `GITLAB_HOST` | native, `GITEA_HOST` | native, `FORGEJO_HOST` | native, `AZURE_DEVOPS_ORG_URL` |
| cedarloom doctor checks the issue provider's login | native | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) | not built ([#2525](https://github.com/CedarLoom/cedarloom/issues/2525)) |

- A self-hosted instance, through the host variable on Linear: host lacks, Linear is a cloud service; LINEAR_HOST only moves the API host.
- cedarloom doctor checks the issue provider's login on Linear ([docs](https://linear.app/developers/graphql)), Jira ([docs](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/)), GitLab, Gitea, Forgejo, Azure DevOps: not built, the issue contract has no login operation; cedarloom doctor checks the repository provider's, [#2525](https://github.com/CedarLoom/cedarloom/issues/2525).
<!-- /generated:provider-matrix -->
