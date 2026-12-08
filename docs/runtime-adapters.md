# Runtime adapters

A runtime hosts a worker's session; its adapter is the thin command that starts, watches, stops and removes one-shot workers there, so CedarLoom works the same whichever runtime runs them ([terms](https://cedarloom.github.io/cedarloom/concepts#terms)). This page is the contract every adapter keeps. Read it when you write an adapter or call one.

The plugin ships two runtimes that need no runtime app: [the plain adapter](#the-plain-adapter) and [the terminal runtime](#the-terminal-runtime). It ships the adapters for other runtimes too ([Adapters for other runtimes](#adapters-for-other-runtimes)); the rest of the plugin imports none of them. The [watcher](watcher.md) and the coordinator skill start every worker in the runtime the machine config names ([Choose a runtime](#choose-a-runtime)).

## Choose a runtime

The machine config's `runtime` key ([Config](watcher.md#config)) picks the runtime of every worker the watcher or the coordinator starts. A committed `cedarloom.json` and a `repos` section cannot set it.

| `runtime` | Command | Workers |
|---|---|---|
| `"plain"` (default) | `node <plugin folder>/adapter/plain.mts` | headless `claude -p`, no window |
| `"terminal"` | `node <plugin folder>/adapter/terminal.mts` | interactive `claude` in a new window of your terminal app, which you can watch and answer |
| `"orca"`, `"t3code"`, `"herdr"` or `"paseo"` | `node <plugin folder>/adapter/<name>.mts` ([Adapters for other runtimes](#adapters-for-other-runtimes)) | the adapter's runtime |
| an absolute path | the path, with the watcher's Node.js when it ends in `.mts`, `.mjs` or `.js`, else as an executable | the adapter's runtime |

- [adapter/runtime.mts](../plugins/cedarloom/adapter/runtime.mts) runs a runtime for the watcher and the coordinator. It maps a name to `adapter/<name>.mts` beside it and looks up no installed plugin.
- The loader takes a name of a lower-case letter, then lower-case letters, digits and hyphens, or an absolute path. It checks neither a name's adapter nor a path's file, so a plugin update or removal does not refuse the machine config. A name that is no adapter, or a missing file, fails where the runtime runs: the watcher logs it for each start and worker it affects, and the coordinator reports the error.
- The watcher records each worker's runtime, the name or the path, in `jobs.json` and reaches the worker through that runtime later, so a changed `runtime` applies to new workers only.
- Every runtime gets `--permission-mode` with the machine config's `workerPermissionMode`, and `--model` and `--effort` with the `build` role of the repository's resolved config ([Model map](plugins.md#model-map)); the terminal runtime also gets `--terminal-command` when `terminalCommand` is set. The plain and terminal runtimes, Herdr and Paseo also get `--worktrees-beside-clone` when `worktreesBesideClone` is `true`; Orca and T3 Code place their worktrees by their own settings.

## Command

An adapter is one command with four subcommands. Each prints one JSON object on stdout. A usage or runtime error prints a message on stderr and exits 2.

| Subcommand | Arguments | Prints |
|---|---|---|
| `start` | `--repo <path> --branch <name> [--base <name>] --brief-file <path> --permission-mode <mode> [--model <model>] [--effort <level>] [--worktrees-beside-clone]` | `{"job", "worktree", "branch"}` |
| `status` | `<job>` | `{"job", "status", "worktree", "branch", "result"}`, and `reason` when it failed without a result |
| `stop` | `<job>` | `{"job", "stopped": true}`, or `{"job", "stopped": false, "reason"}` when the worker was not running |
| `cleanup` | `<job>` | `{"job", "removed": true}`, or `{"job", "removed": false, "reason"}` and exit 1; `containers` when it removed any |

- `start` makes a detached worktree and starts the worker in it with the brief. Without `--base`, the branch exists on `origin` and the worktree starts at `origin/<branch>`. With `--base`, the branch is new and the worktree starts at `origin/<base>`. The worker pushes `HEAD:refs/heads/<branch>` in both cases: from a detached HEAD, git creates a new branch only from a full ref name. `job` is the id the other subcommands take; `worktree` is the absolute path the runtime chose, or empty when the runtime has not reported it within the start (T3 Code); `status` then reports it. The worker outlives the process that started it: `cedarloom update` restarts the watcher while workers run, and the new watcher reads each one's `status` again.
- `--permission-mode` is the Claude Code permission mode the worker runs in: `default`, `acceptEdits`, `auto`, `dontAsk` or `bypassPermissions` ([permission modes](https://code.claude.com/docs/en/permission-modes)); the watcher and the coordinator pass the machine config's `workerPermissionMode` ([Config](watcher.md#config)). `plan` does no work headless. Every adapter accepts the option and refuses another value. The plain and terminal runtimes, Herdr and Paseo apply it; Paseo has no `dontAsk` mode for Claude Code, so its `start` refuses that value with exit 2, and the config loader refuses `runtime` `"paseo"` with `workerPermissionMode` `"dontAsk"`. An adapter whose runtime owns the permission setting ignores the value with one stderr line and documents that: Orca (its agent permission setting) and T3 Code (the project's mode).
- `--model` (`haiku`, `sonnet`, `opus` or `fable`) and `--effort` (`low`, `medium`, `high`, `xhigh` or `max`) are the model and effort the worker runs on, the values a config role takes; the watcher and the coordinator pass the `build` role. Every adapter accepts both and refuses another value. The plain and terminal runtimes and Herdr start `claude` with them; Paseo passes them as its `--model` and `--thinking`. Orca and T3 Code ignore them with one stderr line: Orca's `worktree create` takes no Claude Code flag, and `t3 thread start` has no model option, so the worker runs on the runtime's own model. Without them, Claude Code picks its default model and effort.
- `--worktrees-beside-clone` puts the worktree at `<repo>.worktrees/<job>`, one folder beside the clone for all its worktrees; the job's other files stay in the runtime's state folder. The watcher and the coordinator pass it when the machine config's `worktreesBesideClone` is `true`, to the runtimes that accept it: the plain and terminal runtimes, Herdr and Paseo. `cleanup` removes the worktree wherever it is, with the same refusals.
- `status` is one of five values; the plain adapter reports only `running`, `done` and `failed`, the terminal runtime all five:
  - `running`: the worker works.
  - `needs-you`: the worker waits for an answer; `result.question`, else the status's own `reason`, says what it asks.
  - `done`: the worker ended with a result file and no `reason`.
  - `failed`: the worker ended with a `reason`, or without a result file; the plain adapter reports a restart or a `stop` this way too.
  - `stopped`: a `stop` ended the worker without a result file, from an adapter that tells a `stop` apart.
- `result` holds the parsed result file, or `null` while the worker runs or when it left none.
- `stop` ends the worker. Its status then follows the result file it left, if any. An adapter that cannot stop a running worker exits with status 2 and a stderr message, as any runtime error, that names what to stop by hand.
- `cleanup` refuses a running worker and a worktree that holds uncommitted changes, untracked files or commits no `origin` branch holds. Otherwise it removes the worktree and the job's state.
- When `cleanup` removes the worktree, it first removes, through `podman` and `docker` where PATH has them, each container whose label `devcontainer.local_folder` (set by the Dev Container CLI) is exactly the worktree, or the worktree under the real path of its parent folder, running or not, with its anonymous volumes. A worktree it keeps keeps its containers, so a person can open it in its dev container. A worktree with no `.devcontainer.json`, `.devcontainer/devcontainer.json` or `.devcontainer/<name>/devcontainer.json` skips the engines. `containers` lists each removed one as `<engine> <name>`. An engine on PATH that cannot be read (no daemon, a stopped machine) makes `cleanup` refuse with a reason that names it and remove nothing, so a later `cleanup` still finds the containers: start the engine or take it off PATH. A removal that fails is a runtime error that names the containers removed before it; the job stays for the next `cleanup`. The other services of a Compose dev container carry no such label and stay.

## Result file

The worker writes `.cedarloom/result.json` in its worktree before it ends. The brief tells it to, and to push `HEAD:refs/heads/<branch>`. The pull request stays the real result. Every field is optional:

| Field | Type | Meaning |
|---|---|---|
| `pr` | string or null | the URL of the pull request the worker opened or updated |
| `summary` | string or null | what the worker did, in a few sentences |
| `followUps` | list of strings | work it found and left for later |
| `question` | string or null | what it needs answered before the work can go on; nobody may be watching its session, so it ends with the question here and its status is `done` |
| `reason` | string or null | why it gave up; its status is then `failed` |

Other fields are ignored. A result file that is not a JSON object, or a field of another type, makes the status `failed` with the parse error as `reason`.

## The plain adapter

- `start` fetches the branch, or the base, from `origin`, adds the worktree with git and runs `claude -p --permission-mode <mode>` in it, with `--model` and `--effort` when `start` got them, the brief on stdin, as a detached process. The user's and the repository's Claude Code settings still apply in that mode: their deny rules hold, and an `ask` rule blocks its call, since nobody can answer a headless worker.
- It adds `/.cedarloom/result.json` to the repository's `.git/info/exclude`, so the worker does not commit its result file and `cleanup` does not count it as untracked.
- Each job has a folder in `$XDG_STATE_HOME/cedarloom/plain-adapter/<job>/` (`~/.local/state` when `XDG_STATE_HOME` is unset): `job.json` (process id and start time, repository, worktree, branch), `worker.log` (the worker's output) and `worktree/`, or the worktree at `<repo>.worktrees/<job>` with `--worktrees-beside-clone`.
- `status` reads a worker as running while a process with its id and start time exists, so a process id the system reused after a restart does not count.
- `stop` sends SIGTERM to the worker's process group and SIGKILL to what remains of it after 10 seconds. A process the worker leaves running after it ends on its own is not tracked.
- Every git call first refuses a repository whose own config (local or worktree scope, which a worker can write) sets a command or a fetch elsewhere: `filter.*`, `core.sshCommand`, `credential.*`, `url.*.insteadOf`, `include.*` and the others `RUNS` lists in [delete-branch.mjs](../plugins/cedarloom/skills/coordinate/delete-branch.mjs). The error names the key and the repository; remove the setting to go on. A submodule's repository has its own config: `cleanup` refuses a worktree whose index holds a checked-out submodule, as `git worktree remove` does, and fetches leave submodules out.
- `cleanup` counts commits against the `origin` branches as the clone last saw them; a push updates that view.
- Linux and macOS; `stop` does not work on Windows.

## The terminal runtime

[plugins/cedarloom/adapter/terminal.mts](../plugins/cedarloom/adapter/terminal.mts) opens a new window of your terminal app for each worker and runs interactive `claude` there, in the job's worktree, as if you typed it. You watch the worker, answer its permission prompts and questions, and type to it. It needs a logged-in desktop session; Linux and macOS, Windows untested.

- `start` sets up the worktree as the plain adapter does, with the same git checks, and copies the brief to `.cedarloom/brief.md` in it; info/exclude gets that path too. It writes a launch script and runs the launch prefix with the script's path as the last argument: by default `open -a Terminal` on macOS and `x-terminal-emulator -e` on Linux, else the machine config's `terminalCommand` (an argv list), passed as `--terminal-command '<JSON list>'`. The launcher runs detached and is never waited on, since some terminals' commands run as long as their window stays open; status, stop and cleanup never look at it. `start` returns once the window recorded its worker, and fails after 30 seconds without one, naming the launcher's first output line, so a terminal that opens nothing costs no follow-up.
- The script records its process id and start time, then runs `exec claude --permission-mode <mode> [--model <model>] [--effort <level>] --settings <job folder>/settings.json "Read .cedarloom/brief.md in this folder and do what it says."`. `claude "<prompt>"` starts working on the prompt at once ([CLI reference](https://code.claude.com/docs/en/cli-reference)).
- The job's `settings.json` adds hooks to your settings for that session ([hooks](https://code.claude.com/docs/en/hooks)): a Notification for a permission prompt, an idle prompt or a form writes `needs-you` and the notification's text to the job folder; UserPromptSubmit, PreToolUse and PostToolUse write `running`.
- `status`: a result file written means `done`, or `failed` with its `reason`, even while the session stays open, as an interactive session does not end on its own. Without one: `needs-you` (the notification's text as `reason`) or `running` by the hooks while the recorded process runs; `stopped` once it is gone.
- `stop` sends SIGTERM to the recorded process and SIGKILL after 10 seconds if the same process still runs. Processes the worker started may outlive it. For a worker that wrote its result and whose session is still open, it closes the session and prints `"stopped": false`, so the result still counts.
- `cleanup` refuses a `running` or `needs-you` worker. For a `done` or `failed` one whose session is still open, it ends the session as `stop` does, then removes the worktree as the plain adapter does.
- Each job has a folder in `$XDG_STATE_HOME/cedarloom/terminal-adapter/<job>/`: `job.json`, `run.sh`, `settings.json`, `launch.log`, the hooks' `state` and `notice.json`, and `worktree/`, or the worktree beside the clone as in the plain adapter.
- Claude Code may first ask in the window whether you trust the worktree's folder, and asks again for each new clone the watcher makes. With hooks turned off (`disableAllHooks`, or `allowManagedHooksOnly` in managed settings), a running worker never reads as `needs-you`.

`terminalCommand` examples; each takes the script path as its last argument:

| Terminal | `terminalCommand` | Tested |
|---|---|---|
| macOS Terminal (the default) | `["open", "-a", "Terminal"]` | yes, macOS |
| iTerm2 | `["open", "-a", "iTerm"]` | no |
| Ghostty on macOS | `["open", "-na", "Ghostty", "--args", "-e"]` | no |
| tmux, a window in the running server | `["tmux", "new-window"]` | no |
| Debian's default terminal (the Linux default) | `["x-terminal-emulator", "-e"]` | no |
| GNOME Terminal | `["gnome-terminal", "--"]` | no |
| Konsole | `["konsole", "-e"]` | no |
| kitty | `["kitty"]` | no |

## Adapters for other runtimes

The adapters of the [Orca](adapters/orca.md), [T3 Code](adapters/t3code.md), [Herdr](adapters/herdr.md) and [Paseo](adapters/paseo.md) runtimes ship in the `cedarloom` plugin, in `plugins/cedarloom/adapter/`, and version with it. Each page says what its runtime needs.

Set the machine config's `runtime` to its name: `"orca"`, `"t3code"`, `"herdr"` or `"paseo"`. Nothing else needs installing.

The name finds the adapter in the plugin's current folder each time, so an update needs no change, and workers started before it stay reachable: each adapter keeps its job state in its own state folder, not in the plugin folder.

An absolute path to an adapter command also works, but the plugin folder holds the version: set `runtime` again after an update. A worker keeps the path it started with, and Claude Code removes the old version's folder 14 days after the update; a worker still waiting then can no longer be read, stopped or removed by the watcher, so run `cedarloom stop`, which stops the watcher and all its workers, before then.
