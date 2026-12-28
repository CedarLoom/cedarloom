# cedarloom handback

## `cedarloom handback <owner/repo#n> [--push | --discard] [--stage build|review|merge] [--summary <text>] [--json]`

Hands a task you took back to the watcher, prints one line and wakes the watcher. It records the claim released (`claim.released`, reason `handback`) in the take's run journal.

- The next poll goes on from the job's status. Text written on its pull request while you held it counts.
- `--stage` picks where the watcher goes on instead, recorded with the release: `build` continues the worker on the worktree as it is, as after a usage limit; `review` gives the pull request a full [review follow-up](../watcher/follow-ups.md) once it would merge, whatever verdicts its head has, also at a risk class whose gates review nothing; `merge` starts no follow-up on the pull request: it merges once the merge checks pass, and one that needs a follow-up goes to you with `cl:needs-human` and a comment, which ends the stage. A stage `review` or `merge` of a task with no pull request goes to you. `--stage` refuses, exit 1, until the take's stop is confirmed (`taken`), and `build` where the job's session provider cannot continue a worker (no `limit` capability). Another stage is a usage error, exit 2.
- Nothing is pushed without `--push`. `--push` first pushes the worktree's head to the job's branch on origin, never forced and without tags or push options: a push git refuses exits 1 and keeps the take.
- `--discard` first checks out, detached as the worker started, the head of the job's branch that origin holds (`git checkout --force --detach` and `git clean -fd`), dropping your changes and untracked files there and ending a rebase or `git am` you left unfinished; no branch moves. A branch origin does not hold exits 1 and keeps the take. `--discard` with `--push` is a usage error, exit 2, and does nothing.
- `--push` and `--discard` refuse, exit 1, until the take's stop is confirmed (`taken`). They run git with its hooks and the config that can run a command off, in the worktree's own git folder: they refuse a worktree whose git config or `.git` file sends git elsewhere, and an origin with any fetch or push URL that names another repository. Git then pushes to or fetches from that URL.
- `--summary` records what you did in the release event, at most 2000 characters without control characters but newline and tab.
- `--json` prints `{"task", "released", "pushed" or "reset", "branch"}`: `pushed` or `reset` is the worktree's head after the push or reset, with the job's `branch`.
- It refuses a task not taken, and, with `--push`, `--discard` or `--stage`, exits 1 without a release when the task was taken again while it ran.
- One handback runs at a time, from its check of the take through its push or reset and its release; another waits up to a minute, then exits 1.
