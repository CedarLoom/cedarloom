# Runtime adapters

A runtime hosts a worker's session; its adapter is the thin command that starts, watches, stops and removes one-shot workers there, so CedarLoom works the same whichever runtime runs them ([terms](https://cedarloom.github.io/cedarloom/concepts#terms)). This page is the contract every adapter keeps. Read it when you write an adapter or call one.

The plugin ships two runtimes that need no runtime app: [the plain adapter](#the-plain-adapter) and [the terminal runtime](#the-terminal-runtime). It ships the adapters for other runtimes too ([Adapters for other runtimes](#adapters-for-other-runtimes)); the rest of the plugin imports none of them. The [watcher](watcher.md) and the coordinator skill start every worker in the runtime the machine config names ([Choose a runtime](#choose-a-runtime)).

## Choose a runtime

The machine config's `runtime` key ([Config](watcher.md#config)) picks the runtime of every worker the watcher or the coordinator starts. A committed `cedarloom.json` and a `repos` section cannot set it.

| `runtime` | Command | Workers |
|---|---|---|
| `"plain"` (default) | `node <plugin folder>/adapter/plain.mts` | headless `claude -p`, `codex exec` or `agy -p`, no window |
| `"terminal"` | `node <plugin folder>/adapter/terminal.mts` | interactive `claude`, `codex` or `agy` in a new window of your terminal app, which you can watch and answer |
| `"orca"`, `"t3code"`, `"herdr"` or `"paseo"` | `node <plugin folder>/adapter/<name>.mts` ([Adapters for other runtimes](#adapters-for-other-runtimes)) | the adapter's runtime |
| an absolute path | the path, with the watcher's Node.js when it ends in `.mts`, `.mjs` or `.js`, else as an executable | the adapter's runtime |

- [adapter/runtime.mts](../plugins/cedarloom/adapter/runtime.mts) runs a runtime for the watcher and the coordinator. It maps a name to `adapter/<name>.mts` beside it and looks up no installed plugin.
- The loader takes a name of a lower-case letter, then lower-case letters, digits and hyphens, or an absolute path. It checks neither a name's adapter nor a path's file, so a plugin update or removal does not refuse the machine config. A name that is no adapter, or a missing file, fails where the runtime runs: the watcher logs it for each start and worker it affects, and the coordinator reports the error.
- The watcher records each worker's runtime, the name or the path, in `jobs.json` and reaches the worker through that runtime later, so a changed `runtime` applies to new workers only.
- Every runtime gets `--host`, `--model` and `--effort` of the `build` candidate the watcher picked from the repository's resolved config ([Model map](plugins.md#model-map)), and `--permission-mode` with the machine config's `workerPermissionMode`; the terminal runtime also gets `--terminal-command` when `terminalCommand` is set. The plain and terminal runtimes, Herdr and Paseo also get `--worktrees-beside-clone` when `worktreesBesideClone` is `true`; Orca and T3 Code place their worktrees by their own settings.

## Command

An adapter is one command with four subcommands, and a fifth, `continue`, where it reports a `limit` end. Each prints one JSON object on stdout. A usage or runtime error prints a message on stderr and exits 2.

| Subcommand | Arguments | Prints |
|---|---|---|
| `start` | `--repo <path> --branch <name> [--base <name>] --brief-file <path> --host <host> --permission-mode <mode> [--model <model>] [--effort <level>] [--worktrees-beside-clone]` | `{"job", "worktree", "branch"}` |
| `status` | `<job>` | `{"job", "status", "worktree", "branch", "result"}`, and `reason` when it failed without a result, with `limit` (`{"host", "resetsAt"}`) when it stopped at its host's usage limit |
| `stop` | `<job>` | `{"job", "stopped": true}`, or `{"job", "stopped": false, "reason"}` when the worker was not running |
| `continue` | `<job> --host <host> --permission-mode <mode> [--model <model>] [--effort <level>]` | `{"job", "worktree", "branch"}` of the new job, `containers` as `cleanup` prints them for the old worktree's, and `left` when the old job's folder stays |
| `cleanup` | `<job>` | `{"job", "removed": true, "containers": {"removed", "images", "kept"}}` (`containers` and `images` optional for an adapter of your own), or `{"job", "removed": false, "reason"}` and exit 1 |

- `start` makes a detached worktree and starts the worker in it with the brief. Without `--base`, the branch exists on `origin` and the worktree starts at `origin/<branch>`. With `--base`, the branch is new and the worktree starts at `origin/<base>`. The worker pushes `HEAD:refs/heads/<branch>` in both cases: from a detached HEAD, git creates a new branch only from a full ref name. `job` is the id the other subcommands take; `worktree` is the absolute path the runtime chose, or empty when the runtime has not reported it within the start (T3 Code); `status` then reports it. The worker outlives the process that started it: `cedarloom update` restarts the watcher while workers run, and the new watcher reads each one's `status` again.
- `--host` is the host the worker runs on: `claude` (Claude Code), `codex` or `antigravity`. Every adapter refuses another value, and refuses a mode, model or effort its host does not take.
- `--permission-mode` is the permission mode the worker runs in, named as Claude Code names it: `default`, `acceptEdits`, `auto`, `dontAsk` or `bypassPermissions` ([permission modes](https://code.claude.com/docs/en/permission-modes)); the watcher and the coordinator pass the machine config's `workerPermissionMode` ([Config](watcher.md#config)). `plan` does no work headless. Codex and Antigravity run a worker unattended in `auto` and `bypassPermissions` only, so an adapter refuses another mode for them:

  | Mode | Claude Code | Codex | Antigravity |
  |---|---|---|---|
  | `auto` | `--permission-mode auto` | `--approve-for-me -c sandbox_workspace_write.network_access=true`: Codex's auto-reviewer answers approvals in the workspace-write sandbox, with the network a push needs | `--mode auto` |
  | `bypassPermissions` | `--permission-mode bypassPermissions` | `--dangerously-bypass-approvals-and-sandbox` | `--dangerously-skip-permissions` |

  A headless run showed what each host's mode lets a worker do in a linked worktree: commit, push, and call `gh`, with the host's own sign-in, git credentials and commit signing.

  - Claude Code in `auto` does all three.
  - Codex in `auto` does all three. The first git write fails on the worktree's read-only git folder, and the rerun with escalated permissions passes.
  - Antigravity's `--mode auto` needs a personal account and the terminal sandbox; elsewhere `agy` warns and runs in its default mode ([modes](https://antigravity.google/docs/cli/modes/)). In the default mode, its terminal sandbox hides `~/.ssh` and `~/.config` from commands, so a signed commit and `gh` fail. Allow rules in `~/.gemini/antigravity-cli/settings.json` help only in part: `command(git)` and `command(gh)` skip the prompt, and `read_file(<home>/.ssh)`, `read_file(<home>/.config/gh)` and `read_url(github.com)` mount those paths and open the network. A signed commit and the push then pass, but `gh` fails with HTTP 401, as a token in the system keyring stays out of reach ([permissions](https://antigravity.google/docs/permissions/), [sandbox](https://antigravity.google/docs/sandbox/)).
  - Antigravity with `--dangerously-skip-permissions` does all three.

  So an unattended Antigravity worker that opens a pull request needs `bypassPermissions`. The trade-off: allow rules keep every other command asking, which a headless run soft-denies (exit 0, a notice on stderr), while the skip flag lets the worker run any tool outside the sandbox. Deny rules still hold under the flag. `auto` stays for an account where Antigravity's auto mode runs; whether it lets a worker push and call `gh` is unverified. `bypassPermissions` on Claude Code and Codex had no such run.

  A Codex worker of the plain or terminal runtime or Herdr also gets `--dangerously-bypass-hook-trust`: Codex skips an enabled plugin hook once any file of its plugin changed since you last trusted it, the CedarLoom GitHub guard included, and runs the tool call anyway. With the flag, your enabled hooks run as they do in Claude Code. It would also run hooks the branch carries, unreviewed and outside the sandbox, and in a linked worktree those of the main checkout, so these runtimes refuse a Codex worker where the worktree or the main checkout has `.codex/hooks.json`, `.codex/hooks` or `.codex/config.toml`, or a `.codex` that is no folder. Orca, T3 Code and Paseo start Codex themselves without the flag, so their `start` refuses a Codex worker with exit 2 while Codex would skip a CedarLoom hook: trust the hooks again in Codex's `/hooks` after each plugin update. They refuse the same `.codex` paths, which can turn the hooks off. The Codex `hooks` row of `cedarloom config compare` runs the same check. Each Codex worker's first prompt also asks it to rerun a git write the sandbox refuses with escalated permissions, since Codex's workspace-write sandbox keeps a linked worktree's git folder read-only. The plain and terminal runtimes, Herdr and Paseo apply the mode. Paseo has no `dontAsk` mode for Claude Code, so its `start` refuses that value with exit 2, and the config loader refuses `runtime` `"paseo"` with `workerPermissionMode` `"dontAsk"`. An adapter whose runtime owns the permission setting ignores the value with one stderr line and documents that: Orca (its agent permission setting) and T3 Code (the project's mode).
- `--model` and `--effort` are the model and effort the worker runs on, the values a config role takes for the host: for Claude Code a model of `haiku`, `sonnet`, `opus` or `fable` and an effort of `medium`, `high`, `xhigh` or `max`; for Codex its model name and an effort of `medium`, `high` or `xhigh` (`-m` and `-c model_reasoning_effort`); for Antigravity its model name, which holds the effort, so `--effort` is refused. The plain and terminal runtimes and Herdr start the host's CLI with them; Paseo passes them as its `--model` and `--thinking`; T3 Code passes a Codex or Antigravity model as `--provider <host> --model <model>` and a Codex effort as `--option reasoningEffort=<effort>`. Orca passes them as its `--model` and `--effort`. T3 Code ignores them for Claude Code, whose models it names by full model ids: the worker runs on the project's own model. Without them, the host's CLI picks its default model and effort.
- `--worktrees-beside-clone` puts the worktree at `<repo>.worktrees/<job>`, one folder beside the clone for all its worktrees; the job's other files stay in the runtime's state folder. The watcher and the coordinator pass it when the machine config's `worktreesBesideClone` is `true`, to the runtimes that accept it: the plain and terminal runtimes, Herdr and Paseo. `cleanup` removes the worktree wherever it is, with the same refusals.
- `status` is one of five values; the plain adapter reports only `running`, `done` and `failed`, the terminal runtime all five:
  - `running`: the worker works.
  - `needs-you`: the worker waits for an answer; `result.question`, else the status's own `reason`, says what it asks.
  - `done`: the worker ended with a result file and no `reason`.
  - `failed`: the worker ended with a `reason`, or without a result file; the plain adapter reports a restart or a `stop` this way too.
  - `stopped`: a `stop` ended the worker without a result file, from an adapter that tells a `stop` apart.
- `limit` marks a `failed` status whose run stopped at its host's usage limit: the worker left no result file, and the host's own output says so. `host` is the host it ran on, `resetsAt` the reset time the output names (ISO), else `null`. Any other end has no `limit`. Only the plain adapter reads its host's output, so only it reports `limit` ([The plain adapter](#the-plain-adapter)).
- `continue` starts a new run of a job that stopped at its usage limit, on the host, mode, model and effort it names. The new job takes over the job's worktree and branch as they are, uncommitted edits included, and its brief is the job's brief with the line `The previous run stopped at its usage limit; continue from the worktree's state.` added. The old job is gone afterwards: `status`, `stop` and `cleanup` take the new job. It refuses a running job. The watcher calls it only for a job whose `status` reported `limit`.
- `result` holds the parsed result file, or `null` while the worker runs or when it left none.
- `stop` ends the worker. Its status then follows the result file it left, if any. An adapter that cannot stop a running worker exits with status 2 and a stderr message, as any runtime error, that names what to stop by hand.
- `cleanup` refuses a running worker and a worktree that holds uncommitted changes, untracked files or commits no `origin` branch holds. Otherwise it removes the worktree and the job's state.
- `cleanup` of each built-in adapter also handles the containers a worker started from its worktree: each `podman` and `docker` container whose `devcontainer.local_folder` (the dev container CLI's) or `com.docker.compose.project.working_dir` (Compose's) label is the worktree or a folder inside it. It reads them before the worktree goes. After the worktree and the job's state are gone, it removes the stopped ones with `rm --volumes` (no `--force`), with their anonymous volumes, and lists them in `containers.removed`. Right after each one it removes, it removes the images built for it with `rmi` (no `--force`), a `-uid` or `-features` build before the image it builds on, and lists them in `containers.images`: Compose's `<project>_<service>` or `<project>-<service>` by the container's `com.docker.compose.project` and `com.docker.compose.service` labels, when the project ends with the first 8 characters of the job id in the folder label that matched, as `COMPOSE_PROJECT_NAME` of the plain and terminal runtimes names it, and the dev container CLI's `vsc-<folder name>-<SHA-256 of the folder>` by its `devcontainer.local_folder` label, when that label matched too. The engine refuses an image a container uses, and of an image with more names it removes only that name. A running, paused or restarting container stays, never stopped, and so does a container or image it cannot remove, a container whose engine cannot list its images, and a container it did not reach within 20 seconds; each is a line in `containers.kept`, as is an engine it cannot list (its service is off), which holds nothing back. No other container or image is touched, except the untagged parent images that `rmi` removes with an image when no other image, tag or container uses them.
- The watcher's daily cleanup removes ignored dependency folders in the `worktree` that `status` names for an ended worker it keeps ([Daily cleanup](watcher.md#daily-cleanup)), when that folder is the top of a linked git worktree.

## Result file

The worker writes `.cedarloom/result.json` in its worktree before it ends. The brief tells it to, and to push `HEAD:refs/heads/<branch>`. The pull request stays the real result. Every field is optional:

| Field | Type | Meaning |
|---|---|---|
| `pr` | string, number or null | the URL of the pull request the worker opened or updated, in the repository its clone's `origin` names; a positive whole number `n` stands for `https://github.com/<owner>/<repo>/pull/<n>` (the `GH_HOST` host when set), and `status` reports either form as that URL |
| `summary` | string or null | what the worker did, in a few sentences |
| `followUps` | list of strings | work it found and left for later |
| `question` | string or null | what it needs answered before the work can go on; nobody may be watching its session, so it ends with the question here and its status is `done` |
| `reason` | string or null | why it gave up; its status is then `failed` |

Other fields are ignored. A result file that is not a JSON object, a field of another type, or a `pr` that names no pull request of that repository makes the status `failed` with the parse error as `reason`. `status` reads `origin` when it checks `pr`, and a worker can change it, so the check holds for an honest worker only.

## The plain adapter

- `start` fetches the branch, or the base, from `origin`, adds the worktree with git, copies the brief to `.cedarloom/brief.md` in it, and runs the host's CLI there under a detached process of its own, with the options of [Command](#command) and the prompt `Read .cedarloom/brief.md in this folder and do what it says.`: `claude -p --output-format json`, `codex exec --json` or `agy --output-format json ... -p`. The user's and the repository's settings of that CLI still apply: Claude Code's deny rules hold, and an `ask` rule blocks its call, since nobody can answer a headless worker.
- It adds `/.cedarloom/result.json` and `/.cedarloom/brief.md` to the repository's `.git/info/exclude`, so the worker does not commit them and `cleanup` does not count them as untracked.
- Each job has a folder in `$XDG_STATE_HOME/cedarloom/plain-adapter/<job>/` (`~/.local/state` when `XDG_STATE_HOME` is unset): `job.json` (process id and start time, repository, worktree, branch, host), `brief.md` (the job's copy of its brief, which `continue` runs again), `output.jsonl` (the CLI's JSON output with the run's token usage, one JSON value per line: Claude Code's and Antigravity's one result object per run with its `usage`, Codex's events with `usage` in `turn.completed`), `worker.log` (its stderr) and `worktree/`, or the worktree at `<repo>.worktrees/<job>` with `--worktrees-beside-clone`.
- The worker runs with `COMPOSE_PROJECT_NAME` set to `<repo>-<first 8 characters of the job id>`, with `<repo>` the clone's folder name in lowercase, without characters other than `a-z`, `0-9`, `_` and `-`. Without it, `devcontainer up` derives the Compose project from the worktree's folder, `worktree` for every job unless `--worktrees-beside-clone` is set, and attaches parallel workers to one container. The worker, follow-up and security-fix briefs have each `devcontainer up` and `devcontainer exec` keep that name.
- The recorded process is the adapter's own `run`, which runs the CLI. A Claude Code worker whose result object counts a subagent the session stopped (`subagent_stats.killed.system`), and that wrote no result file, ended its turn while that subagent still ran: `run` resumes it once with `--resume <session_id>` and a prompt to run the subagent again in the foreground. A second such end makes the status `failed` with that reason. Codex and Antigravity workers are not resumed.
- `status` of a worker that ended without a result file reports `limit` when its host's last output in `output.jsonl` is that host's usage-limit error, never the model's own text ([hosts.mts](../plugins/cedarloom/adapter/hosts.mts) `limitOf`):
  - Claude Code: the last result object, with `is_error` and `You've hit your [session|weekly|usage|<model>] limit · resets 2pm` (or `3:45pm`, `Mon 12:00am`). A spend or credit limit is none.
  - Codex: the last of its `error`, `turn.failed` and `turn.completed` events, an `error` or `turn.failed` with `You've hit your usage limit[ for <model>]. ... try again at 2:00 PM.` (or `at Dec 11th, 2026 2:00 PM`).
  - Antigravity: the `error` object of its last JSON object, a `TerminalQuotaError` or `exhausted your capacity`, with `reset after 2h30m5s`. A `RetryableQuotaError`, a per-minute limit it retries itself, is none.

  Output with no JSON object on one line is read as one JSON document. A reset given as a clock time counts in this machine's time zone, from the time the output was last written, and a wait counts from then too; a time followed by another zone's name gives no reset. The formats come from each host's source and docs, not from a captured run, so an end in another format stays `failed`.
- `continue` reads the old job's `brief.md`, removes the stopped containers of its worktree as `cleanup` does, moves the worktree with `git worktree move` into the new job's folder, or beside the clone under the new job's id, writes the brief with the line added there and to the new job's `brief.md`, starts the host's CLI as `start` does and removes the old job's folder. A start that fails moves the worktree back. An old job folder that cannot be removed stays, and `left` names why.
- `status` reads a worker as running while a process with its id and start time exists, so a process id the system reused after a restart does not count.
- `stop` sends SIGTERM to the worker's process group and SIGKILL to what remains of it after 10 seconds. A process the worker leaves running after it ends on its own is not tracked.
- Every git call first refuses a repository whose own config (local or worktree scope, which a worker can write) sets a command or a fetch elsewhere: `filter.*`, `core.sshCommand`, `credential.*`, `url.*.insteadOf`, `include.*` and the others `RUNS` lists in [delete-branch.mjs](../plugins/cedarloom/watcher/delete-branch.mjs). The error names the key and the repository; remove the setting to go on. A submodule's repository has its own config: `cleanup` refuses a worktree whose index holds a checked-out submodule, as `git worktree remove` does, and fetches leave submodules out.
- `cleanup` counts commits against the `origin` branches as the clone last saw them; a push updates that view.
- Linux and macOS; `stop` does not work on Windows.

## The terminal runtime

[plugins/cedarloom/adapter/terminal.mts](../plugins/cedarloom/adapter/terminal.mts) opens a new window of your terminal app for each worker and runs the host's interactive CLI there (`claude`, `codex` or `agy`), in the job's worktree, as if you typed it. You watch the worker, answer its permission prompts and questions, and type to it. It needs a logged-in desktop session; Linux and macOS, Windows untested.

- `start` sets up the worktree as the plain adapter does, with the same git checks, and copies the brief to `.cedarloom/brief.md` in it; info/exclude gets that path too. It writes a launch script and runs the launch prefix with the script's path as the last argument: by default `open -a Terminal` on macOS and `x-terminal-emulator -e` on Linux, else the machine config's `terminalCommand` (an argv list), passed as `--terminal-command '<JSON list>'`. The launcher runs detached and is never waited on, since some terminals' commands run as long as their window stays open; status, stop and cleanup never look at it. `start` returns once the window recorded its worker, and fails after 30 seconds without one, naming the launcher's first output line, so a terminal that opens nothing costs no follow-up.
- The script sets `COMPOSE_PROJECT_NAME` as the plain adapter does, since the window does not inherit the environment of `start`. It records its process id and start time, then runs the CLI with the options of [Command](#command) and the prompt `"Read .cedarloom/brief.md in this folder and do what it says."`: `exec claude <options> --settings <job folder>/settings.json "<prompt>"`, `exec codex <options> "<prompt>"` or `exec agy <options> -i "<prompt>"`. Each starts working on the prompt at once and stays open after its turn.
- For Claude Code, the job's `settings.json` adds hooks to your settings for that session ([hooks](https://code.claude.com/docs/en/hooks)): a Notification for a permission prompt, an idle prompt or a form writes `needs-you` and the notification's text to the job folder; UserPromptSubmit, PreToolUse and PostToolUse write `running`.
- `status`: a result file written means `done`, or `failed` with its `reason`, even while the session stays open, as an interactive session does not end on its own. A file that is no JSON yet counts as not written while the recorded process runs; a refused one means `failed`. Without one: `needs-you` (the notification's text as `reason`) or `running` by the hooks while the recorded process runs; `stopped` once it is gone. A Codex or Antigravity session gets no such hooks, so it reads as `running` while its process runs.
- `stop` sends SIGTERM to the recorded process and SIGKILL after 10 seconds if the same process still runs. Processes the worker started may outlive it. For a worker that wrote its result and whose session is still open, it closes the session and prints `"stopped": false`, so the result still counts.
- `cleanup` refuses a `running` or `needs-you` worker. For a `done` or `failed` one whose session is still open, it ends the session as `stop` does, then removes the worktree as the plain adapter does.
- Each job has a folder in `$XDG_STATE_HOME/cedarloom/terminal-adapter/<job>/`: `job.json`, `run.sh`, `launch.log`, for Claude Code `settings.json` and the hooks' `state` and `notice.json`, and `worktree/`, or the worktree beside the clone as in the plain adapter.
- The CLI may first ask in the window whether you trust the worktree's folder, and asks again for each new clone the watcher makes. With hooks turned off (`disableAllHooks`, or `allowManagedHooksOnly` in managed settings), a running worker never reads as `needs-you`.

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
