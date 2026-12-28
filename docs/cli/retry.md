# cedarloom retry

## `cedarloom retry <owner/repo#n|KEY-n> [--fresh] [--note "<text>"] [--json]`

Has the watcher go on with a task that stopped, in one step: a ticket whose flow run failed, or a pull request that got no more [follow-ups](../watcher/follow-ups.md#follow-ups). It prints one line and wakes the watcher. An issue with an open pull request stands for that pull request.

**A failed ticket** starts again. The command pushes the commits its last flow run kept ([Commits of a failed run](../watcher/index.md#commits-of-a-failed-run)) to that run's branch on origin, puts the issue back in the start order (the ready label, or its place in your queue) and removes `cl:needs-human`. The next flow run goes on from those commits. Where that branch moves on origin before the run starts, or someone makes the new branch of `--fresh`, the ticket waits: run the command again.

- `--fresh` starts without the kept commits, on a new branch. The old branch and the kept commits stay where they are.
- What the watcher never pushes stays unpushed, as a change under `.github/workflows/`: the command exits 1, changes no label and prints the `git push` command for you. A push that fails, or a branch on origin that holds commits the run did not push, exits 1 and changes no label either: settle what it names and run the command again, or start with `--fresh`.
- It refuses a ticket whose flow run is still open or just ends, one that a trigger started, and one with `cl:session` or the deferred label. A run that worked on several issues at once takes `--fresh` alone.

**A stopped pull request** gets one more follow-up past the [safety stop](../watcher/follow-ups.md#follow-ups), for whatever still holds it: a red check, a conflict, a broken branch rule, review threads or review findings. The command removes the `cl:needs-human` of that stop. The follow-up counts as any other, and after it the stop holds again.

- It refuses a pull request that a worker still works on, one that has not stopped, one whose `cl:needs-human` is for something else, such as a question or an approval, and `--fresh`. For a worker stopped past its usage cap, set a new one with [`cedarloom cap`](cap.md).

For both:

- `--note` gives the next worker that builds or repairs the task your hint: its brief holds it once, under `Note from the user`. It has at most 2000 characters, without control characters but newline and tab, and the [history](history.md) shows it.
- Limits, blockers, checks, review and approvals hold as before: a retry merges nothing and approves nothing.
- The [guard](../plugins/guard.md) refuses the command to sessions: no worker retries its own task.
- The app offers it as **Retry** on the page of a task that did not work.
- `--json` prints `{"task", "run", "from", "branch", "beside"}` for a ticket: `run` is the flow run that failed, `from` is `commits` or `start`, `branch` the branch the next run works on, `beside` the kept branches whose commits were not pushed, absent where there are none. For a pull request it prints `{"task", "pr"}`.
