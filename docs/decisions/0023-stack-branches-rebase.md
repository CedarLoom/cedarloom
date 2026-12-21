# 0023: Stack branches are rebased, by the watcher

## Context

[0012](0012-parallel-work-conflicts-repaired.md) keeps a branch current by merging the default branch in, never by a rebase. A stacked pull request holds the opposite: GitHub links a stack only while its history is fully linear, each part on the tip of the part below it, and loses the link when a lower branch changes or the default branch moves ahead. A merge commit in a part, or a merge of the default branch into the bottom part, ends the stack.

## Decision

- 0012 holds for every branch that is no part of a stack. A branch that is a part of a stack follows the part below it, and the bottom part follows the default branch, by `git rebase`, which only the watcher runs (`watcher/stack.mts`). A worker never rebases.
- The rebase is `git rebase --onto <new base> <old tip of the lower part>` where the lower part merged (squash merge left none of its commits on the default branch), else `git rebase <new base>`, in a temporary worktree of the clone, with `--no-fork-point`.
  - It signs each commit (`-S`) where the repository's rules require signed commits or git has `commit.gpgsign` on, as the merge of the base into a head does ([follow-ups](../watcher/follow-ups.md#merge)). GitHub's web "Rebase stack" is not used: it signs the commits with a key of GitHub's.
  - It pushes with `--force-with-lease` pinned to the head the decision read. A take, a running worker or a moved head stops it.
  - A conflict changes and pushes nothing. The conflict follow-up of 0012 takes it: its worker merges the base in, as for any pull request, and the stack may be unlinked from then on; the part lands after the part below it merged, as a plain pull request.
- The watcher links and merges stacks with GitHub's REST endpoints for stacks and the asynchronous merge, not with the `gh stack` extension, which needs a clone as its working directory and an installed extension.

## Consequences

- A stack's parts see force pushes. Only the watcher's runs push them; a person who pushes to a part is a take as always.
- A rebased part is a new head whose earlier commits are gone from its history, so the review gate takes it for a force push and reviews it in full again, as for any rewritten branch.

## Rejected options

- **Merge the lower part into the upper one.** It is 0012 as it stands, and every merge commit ends the stack.
- **Let GitHub's web "Rebase stack" do it.** It cannot run from the watcher and does not sign with the user's key.
