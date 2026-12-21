# Watcher: stacked pull requests

This page states when the [watcher](index.md) builds one pull request on another, how it keeps and lands such a stack, and what each forge does. The other watcher pages: [start order](start-order.md), [follow-ups and merges](follow-ups.md), [config](config.md).

A stack is a chain of pull requests where each is opened on the branch of the one below it and reviewed on its own diff. Only a script decides whether an issue stacks, with no model call. Everything else stays a parallel pull request on the default branch.

## When an issue stacks

It stacks, on GitHub and where [`stacks`](config.md#keys) is not turned off, when the pull request it follows is open, ready (no draft), of this repository, green on every check and without `cl:needs-human`, nothing is stacked on it yet, and the stack stays within 3 parts. Three cases name that pull request:

- **A blocker with a pull request.** The issue has exactly one open blocker (GitHub's issue dependencies) and no `Starts after` line, and one open pull request of this repository closes that blocker. The parts of an L ticket that `refine split` cut into a chain are this case: `issue split --chain` blocks each part on the one before.
- **An ordered series.** The issue has no blocker and a `**Starts after:**` line with one pull request and no time, in this repository. A refactor series names its order there.

An issue that stacks is not held by the blocker or the line. One that fails any condition above is held as before: it starts once its blocker closes, or its `Starts after` items pass.

- **Cap.** A stack has at most 3 parts. A fourth issue waits until the bottom part merges, then stacks on the new top.
- **Queued issues.** An issue of your [queue](start-order.md#queue) keeps its order and does not stack.

## Building

The worker of a stacked issue starts from the head branch of the pull request below, its flow run opens the pull request ready for review on that branch, and the watcher links it into the stack with GitHub's stacks endpoint (`POST /repos/<owner>/<repo>/stacks`, or `/stacks/<number>/add`). Each part has its own risk class, review and checks, and closes only its own issue (`Closes <owner>/<repo>#<number>`). A link that fails is logged and tried again on the next push.

## Restack

A part follows the part below it by a rebase the watcher runs, signed where the repository requires it, never by merging ([0023](../decisions/0023-stack-branches-rebase.md)):

- The part below gained a commit: the part is rebased onto its new tip.
- The part below merged: the part is rebased onto the default branch with `git rebase --onto <tip> <the merged part's last head>`, which leaves the commits the squash merge replaced.
- The default branch moved while the bottom part waits to merge: it is rebased onto the tip in place of the merge of 0012, and the parts above follow on the next polls.

A rebased part is a new head that the review gate reviews in full again. A worker that runs on the part, a take, `cl:needs-human` or a draft stops it. A conflict pushes nothing and goes to the [conflict follow-up](follow-ups.md#follow-ups).

## Landing

Parts land one at a time, bottom first, each by its own gates ([Merge](follow-ups.md#merge)): a part's base must be the default branch for the watcher to judge it, so a part above waits (`its base is not main`) until the part below merged and GitHub moved its base.

- **Without a merge queue** the watcher merges the bottom part with GitHub's asynchronous merge (`PUT /repos/<owner>/<repo>/pulls/<number>/merge-async`), pinned to the judged head and squashed, never `--admin`: the legacy merge endpoints cannot merge a part of a stack. It reads the result until it settles, then the next poll restacks the part above and merges it.
- **With a merge queue** it enqueues the bottom part by the same call, and the queue merges it. A part the queue ejects stays open with the parts above it; the next polls judge it again, and a part that left the queue unmerged goes to the owner as any pull request does.

Enqueuing the top part would enter the parts below it with their own gates unjudged, so the watcher does not.

## Closing keywords

Each part's body names its own issue (`Closes <owner>/<repo>#<number>`) and GitHub links a closing reference only for a pull request on the default branch. A part opened on another part's branch may close no issue when it lands. The watcher closes the issue of a stacked part's run itself once the part merged, as completed with a link, unless GitHub did.

## Other forges

| | GitHub | GitLab | Gitea | Forgejo | Azure DevOps |
| --- | --- | --- | --- | --- | --- |
| A stack of pull requests | native | sequential | sequential | sequential | sequential |

On the others nothing is stacked: the issue waits for its blocker's merge and starts on the default branch, as a blocked issue does ([Blocked](start-order.md#ready-issues)). GitLab's stacked merge requests are not used yet, [#2691](https://github.com/CedarLoom/cedarloom/issues/2691); Gitea, Forgejo and Azure DevOps have none.
