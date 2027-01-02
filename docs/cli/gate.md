# cedarloom gate

## `cedarloom gate approve|reject <owner/repo#n|KEY-n> [--head <hash>] [--reason <text>] [--json]`

Resolves the open owner gate of a task's pull request, named by its issue or pull request, at its current head ([Merge grade](../watcher/follow-ups.md#merge-grade)), in the task's open flow run that waits on a gate. It prints one line, or with `--json` `{"task", "pr", "run", "gate", "head", "decision"}`, and wakes the watcher. Where no flow run of the task has an open gate, it answers the [plan](#plans) of a ticket that waits for your yes.

- `cedarloom gate approve` lets the watcher merge that head where [the merge waits for you](../watcher/follow-ups.md#merges-that-wait) or past its high merge grade, and past the [Done when rows not met or not checked](../watcher/follow-ups.md#rows-not-met) the gate names, while the head is unchanged; `reject` keeps it with `cl:needs-human`. `--head` names the head you checked, `--reason` is kept with the decision; `--reason -` reads it from stdin.
- A task whose flow run, found by its issue or its pull request, waits on an owner or spec gate gets the run's newest open gate resolved, and the run goes on at the watcher's next poll; the owner gate the watcher opens for a merge that waits, at a high merge grade or for such rows must be on the pull request's current head. A number that names a run by its pull request and another task by its own (on GitLab) needs `--head`, which picks the gate. `--json` then prints `{"task", "pr", "run", "gate", "head", "decision"}`, without `pr` for a run that has none.
- It refuses, exit 2, a task with no open owner gate and no plan that waits, a pull request that is not open, a gate on an older head than the pull request's, a `--head` that is not the gate's head (a full commit hash), and any worker the watcher lists, of any task, that ran without a sandbox, which could have written the decision itself.
- Only the gates you decide need every worker in a sandbox: `owner` and `spec` gates, and the owner gate the watcher opens for a merge that waits, at a high merge grade or for rows not met. Their answer is an entry in the run journal, which a worker without a sandbox can write. A `checks`, `review` or `merged` gate has no entry to resolve here: the repository's host decides it, so it passes with or without a sandbox ([Gates without a sandbox](../watcher/index.md#gates-without-a-sandbox)).

## Plans

With [`autonomy.approvePlans`](../watcher/start-order.md#your-yes-before-a-build) set, a ticket waits until you accept its text. `cedarloom todo --json` gives that text with its hash.

- `cedarloom gate approve <ticket> --head <textHash>` adds the label `cl:plan-accepted`, so the build starts. `--head` is required: it names the text you read.
- `cedarloom gate reject <ticket> --reason <text>` posts the reason as your comment and adds `cl:refine`, so a [refine run](../watcher/start-order.md#triage-and-refine) writes the ticket again and you are asked about the new text. The reason is required. Where the trigger `refine` is off, or the ticket is an outside tracker's, no refine run starts and the ticket keeps waiting: change its text yourself.
- [`cedarloom hold <ticket>`](hold.md) means not now.
- Both answers read the ticket first. They refuse, exit 2, where its text has another hash, where no plan waits (the ticket is closed, on hold, accepted already, or changed since you were asked), and in a worker's session, as the answer is yours.
- `--json` prints `{"task", "head", "decision"}`, with the text hash as `head`.
