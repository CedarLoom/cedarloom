# 0012: Parallel work, conflicts repaired

## Context

The watcher runs several issues of one repository at once ([0004](0004-github-work-queue-one-worker-per-issue.md)). Two of them may change the same file, and the pull request that merges second then conflicts with the default branch.

The watcher held a ready issue while an open pull request or a starting worker changed a file it names. CedarLoom/cedarloom#1401 measured that wait from `watcher.log` and `tasks.jsonl`, 2026-12-09 to 12-14 (5 days):

- Overlap holds cost 1,227 issue-hours on 162 issues. 417 of those hours fell while the host had room (31.8 wall hours).
- 79 conflict follow-ups ran, a median 5 minutes each: 4.7 hours in all.

Holding work to avoid a conflict cost about 260 times what repairing the conflict did.

## Decision

Overlapping work starts in parallel. Only Blocked by and Starts after order issues ([Start order](../watcher/start-order.md)). A conflict is repaired after the fact, cheapest step first ([Follow-ups](../watcher/follow-ups.md)):

1. **Merge in code.** The watcher merges the default branch into the head in its own clone and pushes a clean merge, with no worker.
2. **Regenerate.** A conflict only in generated files, such as lockfiles and screenshots, runs a regenerate job: the base's side of each file, the repository's regenerate commands and gate, then a push, with no agent.
3. **Conflict worker.** A real conflict, or a failed step above, starts a worker mid-merge with the conflicted files and hunks in its brief.

Freshness comes from merging the default branch in, never from a rebase. A pull request gets at most 3 conflict workers, then `cl:needs-human`.

To reduce conflicts on the two hottest entry files (CedarLoom/cedarloom#1549), `cli/src/cedarloom.mts` split into `cli/src/command.mts`, `cli/src/plugin.mts`, `cli/src/todo.mts` and `cli/src/doctor.mts`, and `plugins/cedarloom/watcher/cedarloom.mts` split into `plugins/cedarloom/watcher/common.mts`, `starts.mts`, `ends.mts`, `red.mts`, `runs.mts`, `issues.mts` and `poll.mts`.

## Later options and their triggers

Each option waits for its trigger:

- **A merge queue**, CedarLoom/cedarloom#1550: `ciRunsPerMerge` above 2.5, or green-to-merge p90 above 30 minutes, in one repository for a week.
- **A limit on pull requests waiting for the owner**, CedarLoom/cedarloom#1553: open `cl:needs-human` pull requests stay above 10 for a day.

## Consequences

- Ready issues start as soon as the host has room, so issue-hours go to work, not waits.
- Hot files see more conflict follow-ups. Each costs minutes, and a clean merge or a regenerate job needs no agent.
- The ready read no longer needs the default branch's tree or each open pull request's files, unless the repository sets `areas`.

## Rejected options

- **The overlap wait.** It cost 1,227 issue-hours to save 4.7 hours of repair.
- **Holding only on conflict-prone files.** It keeps the wait on exactly the files most work touches.
- **Rebasing onto the default branch.** It rewrites pushed history under reviews and forces a force push.
