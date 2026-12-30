# Watcher: stacked pull requests

This page states when the [watcher](index.md) builds one pull request on another, how it keeps and lands such a stack, and what each forge does. The other watcher pages: [start order](start-order.md), [follow-ups and merges](follow-ups.md), [config](config.md).

A stack is a chain of pull requests where each is opened on the branch of the one below it and reviewed on its own diff. Only a script decides whether an issue stacks, with no model call. Everything else stays a parallel pull request on the default branch.

## When an issue stacks

It stacks, on GitHub and GitLab and where [`stacks`](config.md#keys) is not turned off, when the pull request it follows is one the watcher itself opened for the open [flow run](index.md#flow-runs) of that issue, is ready (no draft), of this repository, green on every check (a [review bot](config.md#keys)'s never counts) and without `cl:needs-human`, and nothing and no run is stacked on it yet, and the stack stays within 3 parts. Two cases name that issue:

- **A blocker with a pull request.** The issue has exactly one blocker that holds it (the issue provider's dependencies), which is open, and no `Starts after` line, and a flow run of that blocker has an open pull request. The parts of an L ticket that `refine split` cut into a chain are this case: `issue split --chain` blocks each part on the one before.
- **An ordered series.** The issue has no blocker and a `**Starts after:**` line with one pull request, in this repository, and no other item. A refactor series names its order there.

An issue that stacks is not held by the blocker or the line. One that fails any condition above is held as before: it starts once its blocker closes [as done](start-order.md#ready-issues), or its `Starts after` items pass. A pull request of a person never takes a part: the watcher links and rebases nothing it did not open. A stack made by hand [lands](#landing) as any other.

- **Cap.** A stack has at most 3 parts. A fourth issue waits until the bottom part merges, then stacks on the new top.
- **Queued issues.** An issue of your [queue](start-order.md#queue) keeps its order and does not stack.

## Building

The worker of a stacked issue starts from the head branch of the pull request below, its flow run opens the pull request ready for review on that branch, and the watcher links it into the stack: on GitHub with its stacks endpoint (`POST /repos/<owner>/<repo>/stacks`, or `/stacks/<number>/add`), on GitLab as [below](#gitlab). Each part has its own risk class, checks and, where its flow template reviews, review (the default, `builtin/implement`, runs none), and closes only its own issue (`Closes <owner>/<repo>#<number>`). A link that fails is logged and tried again on the next push: it changes nothing else.

The pull request below may close while the worker still builds. Where it merged, the run opens its pull request into the default branch and links it into no stack; the [restack](#restack) then takes the merged commits out. Where it merged into another branch, or closed unmerged and its branch is gone, the run fails with that reason and opens none.

## Restack

A part follows the part below it by a rebase, which the part's own flow run makes while it waits at its pull request gate, never by merging unless the rebase conflicts ([0023](../decisions/0023-stack-branches-rebase.md)). The watcher's poll rebases nothing, and no worker does:

- The part below gained a commit, or was itself rebased: the part is rebased onto its new tip, leaving the commits of the head of the part below that it was built on (`git rebase --onto <new tip> <that head>`; the heads that part's run pushed tell which).
- The part below was squash-merged: the part is rebased onto the default branch with `git rebase --onto <tip> <the merged part's last head>`, which leaves the commits the squash replaced. A part below merged by a merge commit needs nothing.
- The bottom part keeps following the default branch as any pull request does: where a merge needs the default branch in it, the watcher merges it in first ([Merge](follow-ups.md#merge)), and the parts above it are rebased onto that head.

The new head is the run's push, signed where the base's rules require it or git's config signs, pushed with a lease on the head it read, and, where the review gate holds it, reviewed in full again (a rebase breaks the range of the earlier verdicts). A part below that closed unmerged fails the run, and the owner takes the pull request. A running follow-up worker or a head that moved holds the restack until the next poll, and a merge queue that holds the part until it merged or left the queue.

A rebase that conflicts changes and pushes nothing, and the watcher logs the files. The part is then followed up as any other pull request: where the host says it conflicts with its base, a [follow-up](follow-ups.md#follow-ups) merges the base in, and the run waits and goes on at the head it leaves. The run ends `failed` only once those follow-ups gave up. That merge ends the part's place in the host's stack: the watcher rebases it no more, which would drop how the conflict was resolved, and it takes each later change of its base by a merge.

## Landing

Parts land one at a time, bottom first, each by its own gates ([Merge](follow-ups.md#merge)): a part's base must be the default branch for the watcher to judge it, so a part above waits (`its base is not main`) until the part below merged and the host moved its base (it does once the merged part's branch is deleted: on GitHub by the repository's setting to delete head branches on merge, on GitLab as [below](#gitlab)), and the watcher merges it only once that part is read as merged.

Right before a merge the watcher asks the host whether the pull request is part of a stack, and that answer alone decides how it merges, whoever made the stack, whatever became of the flow runs and also where [`stacks`](config.md#keys) is off. One with an open part below it waits.

- **Without a merge queue** the watcher merges a part of a stack on GitHub with the asynchronous merge (`PUT /repos/<owner>/<repo>/pulls/<number>/merge-async`), pinned to the judged head and squashed, never `--admin`: the legacy merge endpoints cannot merge a part of a stack. It reads the result for a few seconds, and a merge still running is read again on the next poll. The next poll restacks the part above and merges it.
- **With a merge queue** it enqueues the bottom part by the same call, pinned to the judged head too but without a merge method, which GitHub refuses there: the queue merges by its own. The watcher then reads the pull request again: where its head is no longer the judged one, it takes the part out of the queue and asks you. A part the queue ejects stays open with the parts above it; a failure of its own in the queue starts its follow-up, and any other removal goes to the owner, as for any pull request.

Enqueuing the top part would enter the parts below it with their own gates unjudged, so the watcher does not.

### GitLab

GitLab [stacks](https://docs.gitlab.com/user/project/merge_requests/reviews/stacked_merge_requests/) a merge request on the open one whose source branch it targets, on every tier, and shows the stack from GitLab 19.1 on. No call links the two.

- **Retarget.** GitLab moves the base of a part only where the merge of the part below [deletes its source branch](https://docs.gitlab.com/user/project/merge_requests/#update-merge-requests-when-target-branch-merges). So the watcher sets the part below to delete its branch on merge once a part is on it, also where the project keeps merged branches. A part opened on a branch that merged before is retargeted by the watcher. GitLab does not delete a protected branch: change the target of the part above it by hand.
- **Merge.** The watcher merges the bottom part with the merge endpoint, pinned to the judged head and squashed. A project with [merge trains](https://docs.gitlab.com/ci/pipelines/merge_trains/) (Premium) takes it into the train the same way. A part that does not target the default branch is refused.

## Closing keywords

Each part's body names its own issue (`Closes <owner>/<repo>#<number>`) and GitHub links a closing reference only for a pull request on the default branch. A part opened on another part's branch may close no issue when it lands. The watcher closes the issue of a stacked part's run itself once the part merged, as completed with a link, unless GitHub did.

## Other forges

| | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| A stack of pull requests | native | native | sequential | sequential | sequential |

On the others nothing is stacked: the issue waits for its blocker's merge and starts on the default branch, as a blocked issue does ([Blocked](start-order.md#ready-issues)). They have no stack feature:

- **Gitea and Forgejo** move the base of a pull request once the branch it targets is deleted, only where the server sets `RETARGET_CHILDREN_ON_MERGE` ([Gitea](https://github.com/go-gitea/gitea/blob/main/services/pull/pull.go), [Forgejo](https://forgejo.org/docs/latest/admin/config-cheat-sheet/)). The API does not show that setting, and Gitea closes the pull request where it is off.
- **Azure DevOps** changes a [target branch](https://learn.microsoft.com/en-us/azure/devops/repos/git/pull-requests?view=azure-devops) by hand or by its API alone.
