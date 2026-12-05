# Runtime adapters

A runtime adapter starts, watches, stops and removes one-shot workers for CedarLoom, so CedarLoom works the same whichever runtime runs them. This page is the contract every adapter keeps. Read it when you write an adapter or call one.

The plain adapter, [plugins/cl-orchestration/adapter/plain.mts](../plugins/cl-orchestration/adapter/plain.mts), ships with cl-orchestration and needs no runtime app. The [watcher](watcher.md) starts its follow-up workers through it. Adapters for other runtimes live in their own repositories and ship this command in their plugin; the core plugins import none of them.

## Command

An adapter is one command with four subcommands. Each prints one JSON object on stdout. A usage or runtime error prints a message on stderr and exits 2.

| Subcommand | Arguments | Prints |
|---|---|---|
| `start` | `--repo <path> --branch <name> [--base <name>] --brief-file <path> --permission-mode <mode>` | `{"job", "worktree", "branch"}` |
| `status` | `<job>` | `{"job", "status", "worktree", "branch", "result"}`, and `reason` when it failed without a result |
| `stop` | `<job>` | `{"job", "stopped": true}`, or `{"job", "stopped": false, "reason"}` when the worker was not running |
| `cleanup` | `<job>` | `{"job", "removed": true}`, or `{"job", "removed": false, "reason"}` and exit 1 |

- `start` makes a detached worktree and starts the worker in it with the brief. Without `--base`, the branch exists on `origin` and the worktree starts at `origin/<branch>`. With `--base`, the branch is new and the worktree starts at `origin/<base>`. The worker pushes `HEAD:refs/heads/<branch>` in both cases: from a detached HEAD, git creates a new branch only from a full ref name. `job` is the id the other subcommands take; `worktree` is the absolute path the runtime chose.
- `--permission-mode` is the Claude Code permission mode the worker runs in: `default`, `acceptEdits`, `auto`, `dontAsk` or `bypassPermissions` ([permission modes](https://code.claude.com/docs/en/permission-modes)); the watcher passes its `workerPermissionMode` ([Config](watcher.md#config)). `plan` does no work headless. An adapter refuses another value.
- `status` is one of five values; the plain adapter reports only `running`, `done` and `failed`:
  - `running`: the worker works.
  - `needs-you`: the worker waits for an answer; `result.question`, else the status's own `reason`, says what it asks.
  - `done`: the worker ended with a result file and no `reason`.
  - `failed`: the worker ended with a `reason`, or without a result file; the plain adapter reports a restart or a `stop` this way too.
  - `stopped`: a `stop` ended the worker without a result file, from an adapter that tells a `stop` apart.
- `result` holds the parsed result file, or `null` while the worker runs or when it left none.
- `stop` ends the worker. Its status then follows the result file it left, if any. An adapter that cannot stop a running worker exits with status 2 and a stderr message, as any runtime error, that names what to stop by hand.
- `cleanup` refuses a running worker and a worktree that holds uncommitted changes, untracked files or commits no `origin` branch holds. Otherwise it removes the worktree and the job's state.

## Result file

The worker writes `.cedarloom/result.json` in its worktree before it ends. The brief tells it to, and to push `HEAD:refs/heads/<branch>`. The pull request stays the real result. Every field is optional:

| Field | Type | Meaning |
|---|---|---|
| `pr` | string or null | the URL of the pull request the worker opened or updated |
| `summary` | string or null | what the worker did, in a few sentences |
| `followUps` | list of strings | work it found and left for later |
| `question` | string or null | what it needs answered before the work can go on; a headless worker cannot ask, so it ends with the question here and its status is `done` |
| `reason` | string or null | why it gave up; its status is then `failed` |

Other fields are ignored. A result file that is not a JSON object, or a field of another type, makes the status `failed` with the parse error as `reason`.

## The plain adapter

- `start` fetches the branch, or the base, from `origin`, adds the worktree with git and runs `claude -p --permission-mode <mode>` in it, the brief on stdin, as a detached process. The user's and the repository's Claude Code settings still apply in that mode: their deny rules hold, and an `ask` rule blocks its call, since nobody can answer a headless worker.
- It adds `/.cedarloom/result.json` to the repository's `.git/info/exclude`, so the worker does not commit its result file and `cleanup` does not count it as untracked.
- Each job has a folder in `$XDG_STATE_HOME/cedarloom/plain-adapter/<job>/` (`~/.local/state` when `XDG_STATE_HOME` is unset): `job.json` (process id and start time, repository, worktree, branch), `worker.log` (the worker's output) and `worktree/`.
- `status` reads a worker as running while a process with its id and start time exists, so a process id the system reused after a restart does not count.
- `stop` sends SIGTERM to the worker's process group and SIGKILL to what remains of it after 10 seconds. A process the worker leaves running after it ends on its own is not tracked.
- Every git call first refuses a repository whose own config (local or worktree scope, which a worker can write) sets a command or a fetch elsewhere: `filter.*`, `core.sshCommand`, `credential.*`, `url.*.insteadOf`, `include.*` and the others `RUNS` lists in [delete-branch.mjs](../plugins/cl-orchestration/skills/coordinate/delete-branch.mjs). The error names the key and the repository; remove the setting to go on. A submodule's repository has its own config: `cleanup` refuses a worktree whose index holds a checked-out submodule, as `git worktree remove` does, and fetches leave submodules out.
- `cleanup` counts commits against the `origin` branches as the clone last saw them; a push updates that view.
- Linux and macOS; `stop` does not work on Windows.
