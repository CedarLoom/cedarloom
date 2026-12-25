# cedarloom cancel

## `cedarloom cancel <owner/repo#n>`

Ends one task's running or waiting watcher job without stopping the other workers, records its `stopped` outcome in `tasks.jsonl`, releases any active take claim in the run journal for it, and wakes the watcher.

- Works on running jobs, jobs waiting on an answer or a usage limit, and set-aside jobs; refuses unknown tasks and already-ended jobs (preserving the outcome of a live worker that already exited).
- If the job's session provider refuses to stop a live worker, exits non-zero and leaves `jobs.json` and `tasks.jsonl` unchanged.
- A task with no such job whose flow run is open gets that run ended `stopped`: its worktree is removed. Its open pull request gets `cl:needs-human`, so it waits for you and does not merge; without one, its issue comes back to you.
