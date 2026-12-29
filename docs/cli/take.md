# cedarloom take

## `cedarloom take <owner/repo#n|KEY-n> [--json] [--open]`

Hands the running job of a task to you, named by its issue, an outside tracker's issue as `KEY-n` ([Outside trackers](../watcher/start-order.md#outside-trackers-experimental)), or by its pull request once the watcher links the job to it ([Taken by you](../watcher/start-order.md#taken-by-you)). It records the claim as `taking`, stops the job's worker through its session provider, and records it `taken` once the worker's exit is confirmed, so you and the worker never write the worktree at once. It prints one line with the worktree, and wakes the watcher.

- `--json` prints `{"task", "job", "state", "worktree", "generation", "session"}`: `state` is `taken`, `worktree` the job's worktree or `null` where its provider names none, `session` the worker's session link (`{"id", "open"}`) or `null`.
- `--open` then runs the `open` command of the worker's session link in this terminal, its output on stderr under `--json`, as `cedarloom list` prints it under the worker's row: a session provider with the `link` capability reports one ([Session providers](../providers/session.md#command)). Without a link it prints a line that names the worktree and exits 0. An `open` command that fails exits 1, the take kept.
- A stop that fails leaves the claim `taking` and exits 1; the watcher's next poll stops the worker and records `taken`.
- Until `handback`, or until the pull request the job names merges or closes, the watcher does not follow up, continue or merge the task, also once its job ended. The job keeps its worktree, and its slot until its work closes ([Taken by you](../watcher/start-order.md#taken-by-you)), and its time counts as an owner wait.
- It refuses a task with no running job of the watcher (one stopped, out of time, set aside or waiting after its usage limit, or a regenerate job, which runs no agent, is not running), and a task already taken by its issue or pull request.
