# cedarloom tell

## `cedarloom tell <owner/repo#n|KEY-n> "<note>" [--job <id>] [--json]`

Gives the running worker of a task your note, named by its issue, or by its pull request once the watcher links the job to it. It stops the worker as [`cedarloom take`](take.md) does and hands the task back at once at the stage `build`, prints one line and wakes the watcher, which continues the worker in the same worktree, uncommitted edits included. The new run's brief ends with your note, under `Note from the user`.

- The note has at most 2000 characters, without control characters but newline and tab. After `--`, it may start with a `-`.
- `--job` tells only the job of that id, as `cedarloom list --json` names it, and refuses when it does not run on the task. Without it, the task's newest running job gets the note.
- It refuses, exit 1, and stops nothing where the job's session provider cannot continue a worker or cannot give it a note: `terminal`, and an extension's without the `limit` or `note` capability ([Session providers](../providers/session.md#command)). It also refuses a task `take` refuses: one with no running job, or one already taken.
- A stop that fails exits 1, sends no note and leaves the task `taking`; the watcher's next poll stops the worker. Once `cedarloom list` shows the task taken, send the note with `cedarloom handback <owner/repo#n|KEY-n> --stage build --summary <text>`.
- The worker continues once a candidate has room, as after a usage limit. Two notes before that both reach it.
- The run journal of the take records the note (`claim.released`, reason `tell`), and the [history](history.md) shows it.
- The [guard](../plugins/guard.md) refuses the command to sessions: the note is yours, and no worker writes one.
- `--json` prints `{"task", "job", "told"}`: `job` is the job it stopped.
