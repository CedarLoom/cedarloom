# Provider matrix

What each repository and issue provider supports, operation by operation: the contract operations, the trigger events and the features around them. GitHub is supported; the others are experimental, kept against responses recorded from each vendor's documentation and never against a live account ([Support](index.md#support), GitLab, Gitea and Forgejo also against a host in a container by the [live contract suite](index.md#live-contract-suite)). Linear and Jira are issue providers alone.

Each cell says how the provider supports the row:

- **native**: through the host's own API, as GitHub's provider does.
- **emulated**: by other means of the host, which the notes name.
- **host lacks**: the host has no such feature or API.
- **not built**: the host has it and the provider does not use it yet; the notes link the host's documentation and the issue that tracks it.
- **n/a**: the row does not apply to the provider.

`node .github/scripts/provider-matrix.mjs` writes the tables below from the provider declarations: each provider's operations as the registry makes them, its `supportedEvents`, whether the guard covers it, and its `support` entries in `packages/contracts/src/tracker.mts`. A row a provider declares nothing for is native. The check fails on an event a provider neither reports nor declares, on a declaration of a row that does not exist, and on a "not built" cell that names no issue, so the page changes with the code.

<!-- generated:provider-matrix -->
## Repository providers

| Cells | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| native | 122 | 104 | 89 | 84 | 90 |
| emulated | 4 | 9 | 9 | 11 | 9 |
| host lacks | 0 | 4 | 17 | 23 | 18 |
| not built | 0 | 5 | 7 | 4 | 5 |
| n/a | 0 | 4 | 4 | 4 | 4 |

### Repository operations

| Operation | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| `activeWorkflows` | native | emulated | native | emulated | native |
| `addPullRequestLabel` | native | native | native | native | native |
| `admins` | native | native | native | native | native |
| `alertTool` | native | host lacks | host lacks | host lacks | host lacks |
| `alertUpdates` | native | host lacks | host lacks | host lacks | host lacks |
| `alerts` | native | native | host lacks | host lacks | native |
| `applyRuleChange` | native | native | native | native | native |
| `approvePullRequest` | native | n/a | n/a | n/a | n/a |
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
| `comparedFiles` | native | native | emulated | emulated | native |
| `completedRuns` | native | native | native | native | native |
| `createPullRequest` | native | native | native | native | native |
| `defaultBranch` | native | native | native | native | native |
| `defaultBranchHead` | native | native | native | native | native |
| `dequeuePullRequest` | native | native | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | host lacks | host lacks |
| `disableAutoMerge` | native | native | native | native | native |
| `dismissApprovals` | native | n/a | n/a | n/a | n/a |
| `editPullRequestBody` | native | native | native | native | native |
| `enqueuePullRequest` | native | native | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | host lacks | host lacks |
| `folderFiles` | native | native | native | native | native |
| `headFiles` | native | native | native | native | native |
| `headRuns` | native | native | native | native | native |
| `identity` | emulated | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) |
| `isPublic` | native | native | native | native | native |
| `jobLog` | native | native | native | host lacks | native |
| `latestRelease` | native | native | native | native | host lacks |
| `login` | native | native | native | native | native |
| `mergePullRequest` | native | native | native | native | native |
| `mergeQueue` | native | native | not built ([#2519](https://github.com/CedarLoom/cedarloom/issues/2519)) | host lacks | host lacks |
| `mergeStack` | native | native | host lacks | host lacks | host lacks |
| `openPullRequestList` | native | native | native | native | native |
| `openPullRequests` | native | native | native | native | native |
| `ownerAccount` | native | native | native | native | native |
| `ownerRepositories` | native | native | native | native | native |
| `pageReads` | native | n/a | n/a | n/a | n/a |
| `permission` | native | native | native | native | native |
| `projectFacts` | native | n/a | n/a | n/a | n/a |
| `pullRequest` | native | native | native | native | native |
| `pullRequestChecks` | native | native | native | native | native |
| `pullRequestComments` | native | native | emulated | emulated | native |
| `pullRequestCommits` | native | native | native | native | native |
| `pullRequestDigest` | native | native | native | native | native |
| `pullRequestDraftedAt` | native | native | native | native | emulated |
| `pullRequestFiles` | native | native | native | native | native |
| `pullRequestLabelEvents` | native | native | native | native | host lacks |
| `pullRequestState` | native | native | native | native | native |
| `pullRequests` | native | native | native | native | native |
| `rateLimits` | native | host lacks | host lacks | host lacks | emulated |
| `rawFile` | native | native | native | native | native |
| `recentPullRequestChecks` | native | native | native | native | native |
| `removePullRequestLabel` | native | native | native | native | native |
| `replyInThread` | native | native | native | emulated | native |
| `repository` | native | native | native | native | native |
| `repositorySettings` | native | emulated | host lacks | host lacks | host lacks |
| `requestReviewers` | native | native | native | native | native |
| `requestedReviewers` | native | native | native | native | native |
| `rerunFailed` | native | native | native | native | native |
| `resolveThread` | native | native | native | host lacks | native |
| `reviewComments` | native | native | emulated | emulated | native |
| `reviewPullRequest` | native | emulated | emulated | emulated | emulated |
| `reviewersAt` | native | native | native | native | native |
| `reviews` | native | native | emulated | emulated | native |
| `ruleOffer` | emulated | emulated | emulated | emulated | emulated |
| `rulesets` | native | native | native | native | native |
| `runHeadRepository` | native | native | native | native | native |
| `runJobs` | native | native | native | host lacks | native |
| `setPullRequestDraft` | native | emulated | emulated | emulated | native |
| `stackPullRequest` | native | native | host lacks | host lacks | host lacks |
| `stoppedJobs` | native | emulated | host lacks | host lacks | emulated |
| `teamMembers` | native | native | native | native | native |
| `teamSlug` | native | native | native | native | emulated |
| `testMerge` | native | native | host lacks | host lacks | native |
| `treeBlobs` | native | native | native | native | native |
| `treeFiles` | native | native | native | native | native |
| `treeLinks` | native | native | native | native | native |
| `triggerEvents` | native | native | native | native | native |
| `unresolvedThreads` | native | native | native | native | native |
| `uploadPullRequestImages` | native | native | native | native | native |
| `viewerPermission` | native | native | native | native | native |

- `activeWorkflows` on GitLab: emulated, a project's pipeline counts as its one workflow.
- `activeWorkflows` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)): emulated, the workflow files of the default branch; a disabled one counts too.
- `alertTool` on GitLab, Azure DevOps: host lacks, its alerts, as read, name no patched version, so no fix run waits for a tool that opens one.
- `alertTool` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no security alert API.
- `alertUpdates` on GitLab, Azure DevOps: host lacks, its alerts, as read, name no patched version, so no fix run waits for a tool that opens one.
- `alertUpdates` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no security alert API.
- `alerts` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no security alert API.
- `approvePullRequest` on GitLab, Gitea, Forgejo, Azure DevOps: n/a, the watcher approves on GitHub alone, where a GitHub App opens the pull request.
- `commitVerifications` on Azure DevOps: host lacks, no commit signature verification; each commit reads unverified (unverified).
- `comparedFiles` on Gitea ([docs](https://gitea.com/swagger.v1.json)): emulated, read from the raw diff of the comparison.
- `comparedFiles` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)): emulated, read from the raw diff of its one commit, or of the open pull request from base to head; any other comparison gives no files, as no API serves its diff.
- `dequeuePullRequest` on Gitea ([docs](https://gitea.com/swagger.v1.json)): not built, Gitea 29.0 (unreleased) adds a merge queue API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `dequeuePullRequest` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps: host lacks, no merge queue.
- `dismissApprovals` on GitLab, Gitea, Forgejo, Azure DevOps: n/a, the watcher approves on GitHub alone, where a GitHub App opens the pull request.
- `enqueuePullRequest` on Gitea ([docs](https://gitea.com/swagger.v1.json)): not built, Gitea 29.0 (unreleased) adds a merge queue API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `enqueuePullRequest` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps: host lacks, no merge queue.
- `identity` on GitHub: emulated, GitHub does not say whether a fine-grained or app token may push.
- `identity` on GitLab, Gitea, Forgejo, Azure DevOps: not built, the token's rights and the account's signing keys, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- `jobLog` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, Forgejo 15 has no API that reads a job log; 16 and later have one.
- `latestRelease` on Azure DevOps: host lacks, Azure Repos has no releases.
- `mergeQueue` on Gitea ([docs](https://gitea.com/swagger.v1.json)): not built, Gitea 29.0 (unreleased) adds a merge queue API, [#2519](https://github.com/CedarLoom/cedarloom/issues/2519).
- `mergeQueue` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps: host lacks, no merge queue.
- `mergeStack` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)), Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/repos/git/complete-pull-requests?view=azure-devops)): host lacks, no stack feature.
- `pageReads` on GitLab, Gitea, Forgejo, Azure DevOps: n/a, the commands that show its data make each call alone.
- `projectFacts` on GitLab, Gitea, Forgejo, Azure DevOps: n/a, the Projects page shows them of GitHub alone.
- `pullRequestComments` on Gitea, Forgejo: emulated, no editor is named: a text changed after its creation counts as edited by an unknown account, and an edit in the second of its creation is not seen.
- `pullRequestDraftedAt` on Azure DevOps: emulated, the text of the pull request's system thread (unverified).
- `pullRequestLabelEvents` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-labels/list?view=azure-devops-rest-7.1)): host lacks, a pull request label keeps no history, as far as the labels API shows (names alone; unverified), so a cap stop is not lifted by its label and a reply resumes no question.
- `rateLimits` on GitLab: host lacks, limits come in response headers alone; a 429 answer holds the calls.
- `rateLimits` on Gitea, Forgejo: host lacks, no rate limit endpoint; after a 429 each call of that process to the host fails at once until its `Retry-After` has passed, a minute without one.
- `rateLimits` on Azure DevOps: emulated, from the rate limit headers of earlier answers.
- `replyInThread` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)): emulated, a comment of the same review on the same line.
- `repositorySettings` on GitLab: emulated, Pipelines must succeed alone.
- `repositorySettings` on Gitea, Forgejo, Azure DevOps: host lacks, none of the settings doctor compares is read here.
- `resolveThread` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no API that resolves a review thread.
- `reviewComments` on Gitea, Forgejo: emulated, no editor is named: a text changed after its creation counts as edited by an unknown account, and an edit in the second of its creation is not seen.
- `reviewPullRequest` on GitLab, Gitea, Forgejo, Azure DevOps: emulated, one comment holds the review's text and its line comments.
- `reviews` on Gitea, Forgejo: emulated, no editor is named: a text changed after its creation counts as edited by an unknown account, and an edit in the second of its creation is not seen.
- `ruleOffer` on GitHub: emulated, an environment's branches, the organization's issue deletion and a ruleset's bypass list are left to the owner.
- `ruleOffer` on GitLab ([docs](https://docs.gitlab.com/api/protected_branches/)): emulated, protection of an unprotected default branch and of the release tags, no force push, and Pipelines must succeed.
- `ruleOffer` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): emulated, the rules of the default branch alone; who may push a protected tag is left to the owner.
- `ruleOffer` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/policy/configurations/create?view=azure-devops-rest-7.1)): emulated, a new branch policy each for comment resolution, one reviewer and the build of a pipeline the owner picks; the branch permissions are left to the owner.
- `runJobs` on Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, Forgejo 15 has no API that lists a run's jobs; 16 lists them without steps, so a failed one is one failed step, and 17 gives each failed job's steps.
- `setPullRequestDraft` on GitLab ([docs](https://docs.gitlab.com/user/project/merge_requests/drafts/)): emulated, the title prefix `Draft:`.
- `setPullRequestDraft` on Gitea, Forgejo: emulated, the title prefix `WIP:`; a server whose own prefixes lack it refuses.
- `stackPullRequest` on Gitea ([docs](https://github.com/go-gitea/gitea/blob/main/services/pull/pull.go)): host lacks, no stack feature: once a branch is deleted, the server retargets the pull requests on it to the default branch or closes them, by its setting `RETARGET_CHILDREN_ON_MERGE`, which the API does not show.
- `stackPullRequest` on Forgejo ([docs](https://forgejo.org/docs/latest/admin/config-cheat-sheet/)): host lacks, no stack feature: a merge that deletes its branch retargets the pull requests on it only where the server sets `RETARGET_CHILDREN_ON_MERGE`, which the API does not show.
- `stackPullRequest` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/repos/git/pull-requests?view=azure-devops)): host lacks, no stack feature: the target branch of a pull request changes by hand or by the API.
- `stoppedJobs` on GitLab ([docs](https://docs.gitlab.com/api/jobs/)): emulated, a job's failure_reason; each cancelled job counts as a person's, as the API names nobody.
- `stoppedJobs` on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, a job no runner took ends cancelled, as one a person cancelled does, and the API gives no reason.
- `stoppedJobs` on Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/pipelines/troubleshooting/troubleshoot-start?view=azure-devops)): emulated, a job's errors that name no parallel job or no matching agent (unverified); no wait for an agent that ran out, nor who cancelled a job.
- `teamSlug` on Azure DevOps: emulated, a team's id stands for its slug.
- `testMerge` on Gitea, Forgejo: host lacks, no test merge commit of an open pull request; a merge is judged by the comparison of the base with a head that holds its tip.

### Repository trigger events

| Trigger event | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| `pr.opened` | native | native | native | native | native |
| `pr.ready` | native | native | native | native | native |
| `pr.review-requested` | native | native | native | native | native |
| `pr.reviewed` | native | native | native | native | native |
| `pr.checks-failed` | native | native | native | native | native |
| `pr.checks-passed` | native | native | native | native | native |
| `pr.conflicted` | native | native | native | native | native |
| `pr.merged` | native | native | native | native | native |
| `pr.closed` | native | native | native | native | native |
| `release.published` | native | native | native | native | host lacks |
| `workflow.completed` | native | native | native | native | native |
| `branch.pushed` | native | native | native | native | native |

- `release.published` on Azure DevOps: host lacks, Azure Repos has no releases.

### Repository features

| Feature | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| The guard refuses its owner steps, so the watcher starts workers on it | native | native | native | native | native |
| A self-hosted instance, through the host variable | native, `GH_HOST` | native, `GITLAB_HOST` | native, `GITEA_HOST` | native, `FORGEJO_HOST` | native, `AZURE_DEVOPS_ORG_URL` |
| Stacked pull requests merge in order | native | native | emulated | emulated | emulated |
| A review bot's threads and comments are told apart | native | native | native | native | native |
| A worker in the srt sandbox pushes its branch | native | native | native | native | native |

- Stacked pull requests merge in order on Gitea, Forgejo, Azure DevOps: emulated, sequential pull requests: the next part starts once the one below merged.

### Repository branch rules

| Branch rule | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| Signed commits | native | native | native | native | host lacks |
| Linear history | native | emulated | host lacks | host lacks | emulated |
| Allowed merge methods | emulated | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | native |
| Required checks by name | native | emulated | native | native | native |
| An up-to-date branch | native | emulated | native | native | host lacks |
| Required approving reviews | native | native | native | native | native |
| Code owner review | native | native | host lacks | host lacks | host lacks |
| Approval after the last push | native | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | host lacks | host lacks | native |
| Approvals dropped on a push | native | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) |
| Resolved review threads | native | native | host lacks | host lacks | native |
| Required reviewers by file pattern | native | native | host lacks | host lacks | native |
| Commit message pattern | native | native | host lacks | host lacks | host lacks |
| Branch name pattern | native | native | host lacks | host lacks | host lacks |
| File path, extension and size limits | native | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) |
| Merge queue or merge train | native | native | host lacks | host lacks | host lacks |
| No branch deletion | native | native | native | native | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) |
| No force push | native | native | native | native | not built ([#3248](https://github.com/CedarLoom/cedarloom/issues/3248)) |
| A rule source the acting identity is exempt from drops out; one it may bypass is named | emulated | host lacks | emulated | emulated | emulated |

- Signed commits on Azure DevOps: host lacks, no commit signature verification (unverified).
- Linear history on GitLab: emulated, the project's fast-forward merge method.
- Linear history on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no linear history rule (unverified).
- Linear history on Azure DevOps: emulated, a merge type policy without basic merge or semi-linear merge.
- Allowed merge methods on GitHub: emulated, a ruleset's allowed merge methods; the repository's merge settings are not read.
- Allowed merge methods on GitLab: not built, the project's merge method and squash option, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Allowed merge methods on Gitea, Forgejo: not built, the repository's allowed merge styles, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Required checks by name on GitLab: emulated, a required pipeline shows in the merge state, not as named checks.
- An up-to-date branch on GitLab: emulated, the project's fast-forward and semi-linear merge methods.
- An up-to-date branch on Azure DevOps: host lacks, no policy asks for it; a build policy can expire a build once the target branch moves (unverified).
- Code owner review on Gitea ([docs](https://docs.gitea.com/usage/code-owners)), Forgejo ([docs](https://docs.gitea.com/usage/code-owners)): host lacks, CODEOWNERS requests reviews and requires none.
- Code owner review on Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops)): host lacks, no CODEOWNERS file; the automatically included reviewers policy is requiredReviewers.
- Approval after the last push on GitLab: not built, the approval setting that removes approvals on a push, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Approval after the last push on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, stale approvals can be dismissed on a push, which is no approval after the last push (unverified).
- Approvals dropped on a push on GitLab: not built, the approval setting that removes approvals on a push, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Approvals dropped on a push on Gitea, Forgejo: not built, the setting that dismisses stale approvals, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Approvals dropped on a push on Azure DevOps: not built, the policy setting that resets votes on a push, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Resolved review threads on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no rule requires resolved review threads (unverified).
- Required reviewers by file pattern on Gitea ([docs](https://docs.gitea.com/usage/code-owners)), Forgejo ([docs](https://docs.gitea.com/usage/code-owners)): host lacks, CODEOWNERS requests reviews and requires none.
- Commit message pattern on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no commit message rule (unverified).
- Commit message pattern on Azure DevOps: host lacks, no commit message policy (unverified).
- Branch name pattern on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no branch name rule (unverified).
- Branch name pattern on Azure DevOps: host lacks, no branch name policy (unverified).
- File path, extension and size limits on GitLab: not built, the push rule's file name pattern and largest file, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- File path, extension and size limits on Gitea, Forgejo: not built, protected file patterns, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- File path, extension and size limits on Azure DevOps: not built, the repository policies for file size and path length, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- Merge queue or merge train on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): host lacks, no merge queue or train; auto-merge when checks pass is chosen per pull request, and the watcher never requests it.
- Merge queue or merge train on Azure DevOps ([docs](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops)): host lacks, no merge queue; auto-complete when the policies pass is chosen per pull request, and the watcher never requests it.
- No branch deletion on Azure DevOps: not built, branch security permissions, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- No force push on Azure DevOps: not built, branch security permissions, [#3248](https://github.com/CedarLoom/cedarloom/issues/3248).
- A rule source the acting identity is exempt from drops out; one it may bypass is named on GitHub: emulated, a ruleset's bypass list; classic branch protection's admin exemption is not named.
- A rule source the acting identity is exempt from drops out; one it may bypass is named on GitLab: host lacks, protected branches name who may push and merge; no rule has a bypass list.
- A rule source the acting identity is exempt from drops out; one it may bypass is named on Gitea ([docs](https://gitea.com/swagger.v1.json)), Forgejo ([docs](https://codeberg.org/swagger.v1.json)): emulated, the push allowlist of a branch protection and an administrator's merge past it; an allowlist of teams counts where the login may read their members.
- A rule source the acting identity is exempt from drops out; one it may bypass is named on Azure DevOps ([docs](https://learn.microsoft.com/en-us/rest/api/azure/devops/security/permissions/has-permissions?view=azure-devops-rest-7.1)): emulated, the permission to bypass policies when completing pull requests, which covers every policy.

## Issue providers

| Cells | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| native | 45 | 44 | 44 | 45 | 41 | 40 | 44 |
| emulated | 0 | 0 | 1 | 1 | 4 | 5 | 2 |
| host lacks | 1 | 2 | 1 | 0 | 1 | 1 | 0 |
| not built | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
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
| `comments` | native | native | native | native | emulated | emulated | native |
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
| `login` | native | native | native | native | native | native | native |
| `origins` | native | native | native | native | emulated | emulated | native |
| `questionRead` | native | native | native | native | native | native | native |
| `read` | native | native | native | native | native | emulated | native |
| `removeBlocker` | native | native | native | native | native | native | native |
| `removeLabel` | native | native | native | native | native | native | native |
| `reopen` | native | native | native | native | native | native | native |
| `solved` | native | native | native | native | native | native | native |
| `timeline` | native | native | native | native | native | native | native |
| `triggerEvents` | native | native | native | native | native | native | native |
| `updatedSince` | native | native | native | native | native | native | native |
| `view` | native | native | native | native | native | native | native |
| `viewerPermission` | native | native | native | native | native | native | native |

- `close` on Gitea, Forgejo: emulated, a duplicate gets the duplicate label and is closed.
- `comments` on Gitea, Forgejo: emulated, no editor is named: a text changed after its creation counts as edited by an unknown account, and an edit in the second of its creation is not seen.
- `createLabel` on Jira: emulated, a label exists once an issue carries it.
- `createLabel` on Azure DevOps: emulated, a tag exists once a work item carries it.
- `origins` on Gitea, Forgejo: emulated, one request per issue.
- `read` on Forgejo: emulated, no editor is named: an issue changed after its creation, by a label or comment too, counts as edited by an unnamed account with write access to the issues.

### Issue trigger events

| Trigger event | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `issue.opened` | native | native | native | native | native | native | native |
| `issue.labeled` | native | native | native | native | native | native | native |
| `issue.unlabeled` | native | native | native | native | native | native | native |
| `issue.assigned` | native | native | native | native | native | native | native |
| `issue.commented` | native | native | native | native | native | native | native |
| `issue.closed` | native | native | native | native | native | native | native |
| `issue.reopened` | native | native | native | native | native | native | native |
| `issue.status-changed` | host lacks | native | native | native | host lacks | host lacks | native |
| `issue.matched` | native | native | native | native | native | native | native |

- `issue.status-changed` on GitHub ([docs](https://docs.github.com/en/rest/issues/issues)), Gitea, Forgejo: host lacks, issues have no workflow status.

### Issue features

| Feature | GitHub | Linear | Jira | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| The guard refuses its owner steps, so the watcher starts workers on it | native | native | native | native | native | native | native |
| A self-hosted instance, through the host variable | native, `GH_HOST` | host lacks | native, `JIRA_URL` | native, `GITLAB_HOST` | native, `GITEA_HOST` | native, `FORGEJO_HOST` | native, `AZURE_DEVOPS_ORG_URL` |
| An author's write access to the repository is read, for the author group of a task | native | host lacks | host lacks | native | native | native | native |
| An issue an app or bot account wrote is told apart | native | native | native | emulated | emulated | emulated | emulated |

- A self-hosted instance, through the host variable on Linear: host lacks, Linear is a cloud service; LINEAR_HOST only moves the API host.
- An author's write access to the repository is read, for the author group of a task on Linear, Jira: host lacks, its accounts are no repository logins, so an author counts as Team by trustedAuthors alone.
- An issue an app or bot account wrote is told apart on GitLab: emulated, by the login GitLab gives the bot user of an access token.
- An issue an app or bot account wrote is told apart on Gitea, Forgejo: emulated, by the login: one that ends in [bot] and the Actions user.
- An issue an app or bot account wrote is told apart on Azure DevOps: emulated, by a login that ends in [bot]; a service account reads as a person.
<!-- /generated:provider-matrix -->
