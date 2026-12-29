# 0023: Stack branches are rebased, by the watcher

## Context

[0012](0012-parallel-work-conflicts-repaired.md) keeps a branch current by merging the default branch in, never by a rebase. A stacked pull request needs the opposite: GitHub links a stack only while its history is fully linear, each part on the tip of the part below it, and loses the link when a lower branch changes under a part. Merging the lower part into the upper one adds a merge commit, which ends the stack.

## Decision

- 0012 holds for every branch that is no part of a stack, and for the bottom part, which follows the default branch by the merge of 0012. A part above another follows the part below it, and the default branch once that merged, by `git rebase` while that applies, which only the part's own flow run makes (`packages/watcher/src/stack.mts`, `restackTo`). The poll and the workers never rebase.
- The rebase is `git rebase --onto <new base> <the lower head the part was built on>` in a temporary worktree of the clone, with `--no-fork-point`: a squash merge left none of the lower part's commits on the default branch, and a lower part that was rebased itself changed them, so the part leaves exactly the commits it took from below. The heads the lower part's run pushed tell which one it was built on.
  - It signs each commit (`-S`) where the base's rules require signed commits or git has `commit.gpgsign` on, as the merge of the base into a head does ([follow-ups](../watcher/follow-ups.md#merge)). GitHub's web "Rebase stack" is not used: it signs the commits with a key of GitHub's.
  - It pushes with `--force-with-lease` pinned to the head the run read, and the run records the result as its own push, as it does a worker's. A running follow-up worker or a moved head stops it until the next poll.
  - A conflict changes and pushes nothing. The part then leaves the stack: its follow-up merges the base in, as 0012 has it for any other branch, the run goes on at that head, and no rebase follows, as one would drop the merge's resolution. A lower part closed without merging fails the run, which leaves the pull request to the owner.
- Only a pull request the watcher opened for a flow run is a part: a stack never links, rebases or merges a person's pull request.
- The watcher links and merges stacks with GitHub's REST endpoints for stacks and the asynchronous merge, not with the `gh stack` extension, which needs a clone as its working directory and an installed extension. On GitLab, which stacks merge requests by their target branches, it uses the merge request and merge train endpoints, not the experimental `glab stack`, which works from a clone.

## Consequences

- A part sees force pushes. Only its own run makes them; a person who pushes to a part is a take as always.
- A rebased part is a new head whose earlier commits are gone from its history, so the review gate takes it for a force push and reviews it in full again, as for any rewritten branch.

## Rejected options

- **Merge the lower part into the upper one.** It is 0012 as it stands, and each merge commit ends the stack. Only a rebase that conflicts is worth that.
- **Let GitHub's web "Rebase stack" do it.** It cannot run from the watcher and does not sign with the user's key.
