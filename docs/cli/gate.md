# cedarloom gate

## `cedarloom gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>] [--json]`

Resolves the open owner gate of a task's pull request, named by its issue or pull request, at its current head ([Merge grade](../watcher/follow-ups.md#merge-grade)), in the task's open flow run that waits on a gate. It prints one line, or with `--json` `{"task", "pr", "run", "gate", "head", "decision"}`, and wakes the watcher.

- `cedarloom gate approve` lets the watcher merge that head past its high merge grade while the head is unchanged; `reject` keeps it with `cl:needs-human`. `--head` names the head you checked, `--reason` is kept with the decision.
- A task whose flow run, found by its issue or its pull request, waits on an owner or spec gate gets the run's newest open gate resolved, and the run goes on at the watcher's next poll; the owner gate the watcher opens at a high merge grade must be on the pull request's current head. A number that names a run by its pull request and another task by its own (on GitLab) needs `--head`, which picks the gate. `--json` then prints `{"task", "pr", "run", "gate", "head", "decision"}`, without `pr` for a run that has none.
- It refuses, exit 2, a task with no open owner gate, a pull request that is not open, a gate on an older head than the pull request's, a `--head` that is not the gate's head (a full commit hash), and any worker the watcher lists, of any task, that ran without a sandbox, which could have written the decision itself.
- Only the gates you decide need every worker in a sandbox: `owner` and `spec` gates, and the owner gate of a high merge grade. Their answer is an entry in the run journal, which a worker without a sandbox can write. A `checks`, `review` or `merged` gate has no entry to resolve here: the repository's host decides it, so it passes with or without a sandbox ([Gates without a sandbox](../watcher/index.md#gates-without-a-sandbox)).
