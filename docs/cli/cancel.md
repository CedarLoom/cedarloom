# cedarloom cancel

## `cedarloom cancel <owner/repo#n|KEY-n> [--job <id>]`

Ends one task's running or waiting watcher job without stopping the other workers, records its `stopped` outcome in `tasks.jsonl`, releases any active take claim in the run journal for it, and wakes the watcher.

- Works on running jobs, jobs whose task you took, jobs waiting on an answer or a usage limit, and set-aside jobs; refuses unknown tasks and already-ended jobs (preserving the outcome of a live worker that already exited).
- `--job <id>` ends only the job of that id, as [`cedarloom list --json`](list.md) names it, and refuses when the task has no such running or waiting job. It ends no flow run in its place. The app's Stop uses it, so a page that is behind never stops another agent.
- If the job's session provider refuses to stop a live worker, exits non-zero and leaves `jobs.json` and `tasks.jsonl` unchanged.
- For a task you took, it waits up to a minute for a [handback](handback.md) that still runs. It exits non-zero and cancels nothing when the run journal of the task's take cannot be read or its release not written, or when the task was taken again, or went on after a handback, meanwhile; run it again then.
- A task with no such job whose flow run is open gets that run ended `stopped`: its worktree is removed. Its open pull request gets `cl:needs-human`, so it waits for you and does not merge; without one, its issue comes back to you.
