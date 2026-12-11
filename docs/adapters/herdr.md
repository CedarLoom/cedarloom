# CedarLoom Herdr adapter

Run CedarLoom's workers in [Herdr](https://github.com/herdrdev/herdr). Each worker is an interactive Claude Code, Codex or Antigravity agent in its own Herdr workspace, on its own git worktree. You can watch it, attach to it and answer it from Herdr, while CedarLoom starts, watches, stops and cleans it up through one command.

This adapter keeps the [runtime adapter contract](../runtime-adapters.md) of CedarLoom; its reference is [the plain adapter](../runtime-adapters.md#the-plain-adapter).

## Install

The adapter ships in the `cedarloom` plugin, as one command that Node.js runs as it is. Choose it by setting the machine config's `runtime` to `"herdr"` ([adapters for other runtimes](../runtime-adapters.md#adapters-for-other-runtimes)). Nothing else installs. It needs Node.js 22.18 or later.

## What the runtime must provide

- A running Herdr server (`herdr`, or `herdr server` for a headless one), version 0.9.5 or later. `start` reaches the server that `HERDR_SESSION`, `HERDR_SOCKET_PATH`, `XDG_CONFIG_HOME` and `HOME` pick; later calls for that job keep those values.
- The worker host's CLI (`claude`, `codex` or `agy`) on the PATH of the Herdr server's panes, and its folder trust given once for `~/.local/state/cedarloom/herdr-adapter` (or `$XDG_STATE_HOME/cedarloom/herdr-adapter`), where the worktrees go, or for `<repo>.worktrees` of each repository with `--worktrees-beside-clone`. Otherwise the CLI asks at startup and `start` fails.
- `git` and `herdr` in an absolute folder of the PATH of the command.
- A repository whose own git config (local or worktree scope) sets no filter command, credential helper, `core.sshCommand`, `core.gitProxy`, `core.askPass`, `core.alternateRefsCommand`, `url.*.insteadOf`, origin upload or receive pack, origin proxy, origin `vcs` or include, and an origin URL that names a remote helper (`<transport>::<address>`, or a scheme other than http, https, ftp, ftps, ssh, git and file). The worker shares that config and could make the adapter's git calls run a command through any of them, so the adapter refuses such a repository.
- Linux or macOS.

## Commands

Each subcommand prints one JSON object. A usage, git or Herdr error prints a message on stderr and exits 2.

### start

```sh
node adapter/herdr.mts start --repo /work/app --base main --branch feat/login --brief-file /tmp/brief.md --host claude
{"job":"3f2c…","worktree":"/home/me/.local/state/cedarloom/herdr-adapter/3f2c…/worktree","branch":"feat/login"}
```

It fetches the branch (or, with `--base`, the base) from `origin` and adds a detached worktree at its remote head, at `<repo>.worktrees/<job>` with `--worktrees-beside-clone`. The brief goes to `.cedarloom/brief.md` in the worktree; a `.cedarloom` folder the branch tracks is used, a file or link there fails the start. A new Herdr workspace opens on the worktree, labelled with the branch, and Claude Code starts in it with a prompt to follow that brief. `--permission-mode <mode>` starts Claude Code in that [permission mode](https://code.claude.com/docs/en/permission-modes): `default`, `acceptEdits`, `auto`, `dontAsk` or `bypassPermissions`; another value exits 2. Without it, Claude Code starts in the mode its settings give. `--model <model>` (`haiku`, `sonnet`, `opus` or `fable`) and `--effort <level>` (`medium`, `high`, `xhigh` or `max`) start it on that model and effort; another value exits 2. The worker pushes `HEAD:refs/heads/<branch>` and writes `.cedarloom/result.json`, as the brief tells it to. Both files go into the repository's `.git/info/exclude`. When `start` fails after the workspace opened and Herdr cannot close it, the error names the workspace and the job, and `stop` and `cleanup` reach that job.

### status

```sh
node adapter/herdr.mts status 3f2c…
{"job":"3f2c…","status":"done","worktree":"…","branch":"feat/login","result":{"pr":"https://github.com/…/pull/7","summary":"…","followUps":[],"question":null,"reason":null}}
```

| Herdr reports for the agent in the worktree or a folder inside it | `status` |
|---|---|
| `working` or `unknown` | `running` |
| `blocked` (an approval or a question on screen) | `needs-you`, with a fixed `reason` and no screen text, since the watcher posts it publicly |
| `idle` or `done`, with a result file | `done`, or `failed` when the result has a `reason` |
| `idle` or `done`, without a result file | `needs-you`: it waits at its prompt |
| no agent left, with a result file | `done` or `failed`, as above |
| no agent left, without a result file | `stopped` after `stop`, else `failed` |

A result file that is not a JSON object, has a field of another type, or has a `pr` that names no pull request of its repository ([Result file](../runtime-adapters.md#result-file)) makes the status `failed` with the parse error as `reason`. `needs-you` is only reported: answer the worker in Herdr, or stop it.

### stop

```sh
node adapter/herdr.mts stop 3f2c…
{"job":"3f2c…","stopped":true}
```

It closes the panes where an agent runs in the worktree or a folder inside it, which ends the agent; a workspace closes with its last pane, and the user's other panes stay. With no agent left it prints `{"job", "stopped": false, "reason"}`. For a worker that wrote its result, it closes the panes and prints `"stopped": false` with a `reason`, so the result still counts.

### cleanup

```sh
node adapter/herdr.mts cleanup 3f2c…
{"job":"3f2c…","removed":false,"reason":"1 commits that no origin branch holds"}
```

It refuses (exit 1) while the worker is `running` or `needs-you`, and while the worktree holds uncommitted changes, untracked files or commits that no `origin` branch holds. Otherwise it closes every pane in the worktree or a folder inside it, checks the worktree again for what the worker did before its pane closed, removes the worktree, the job's state, the containers of the worktree (running ones stopped first) and the images built for them and prints `{"job", "removed": true, "containers"}` ([Command](../runtime-adapters.md#command)). It exits 2 for a worktree that holds a checked-out submodule, whose own git config `git status` would use.

## How it uses Herdr

From the Herdr 0.9.5 docs and source, not yet run against a real Herdr:

| Step | Herdr command | Fields read |
|---|---|---|
| open the workspace | `herdr workspace create --cwd <worktree> --label <branch>` | `.result.workspace.workspace_id`, `.result.root_pane.pane_id` |
| start the agent | `herdr agent start <name> --kind <claude, codex or agy> --pane <pane>`, with `--` and then the host's options for the mode, model and effort `start` got ([Command](../runtime-adapters.md#command); Herdr passes what follows `--` to the CLI) | exit status |
| give it the brief | `herdr agent prompt <name> <text> --wait --until working --until blocked --until idle --until done --timeout 60000` | exit status |
| read its state | `herdr pane list` | `.result.panes[]`: `pane_id`, `cwd`, `foreground_cwd`, `agent`, `agent_status` |
| end it | `herdr pane close <pane>` | error code `pane_not_found` |
| undo a failed `start` | `herdr workspace close <workspace>` | error code `workspace_not_found` |

Sources: [CLI reference](https://herdr.dev/docs/cli-reference/), [Agent automation](https://herdr.dev/docs/agent-automation/), [Session state](https://herdr.dev/docs/session-state/), and the API schema in [docs/next/api/herdr-api.schema.json](https://github.com/herdrdev/herdr/blob/master/docs/next/api/herdr-api.schema.json). Herdr prints errors as `{"id", "error": {"code", "message"}}` on stderr with exit status 1.

The adapter finds a job's panes by `cwd` or `foreground_cwd` naming the worktree or a folder inside it, not by a stored pane id, since Herdr can hand those out again after a restart. `cwd` follows the folder a program reports through a terminal escape (OSC 7); `foreground_cwd` is the folder the system gives for the pane's foreground process. `herdr worktree create` checks out or creates a named branch; workers need a detached worktree, so git makes it and Herdr only runs the agent in it.

## Known limits

- Not yet tested against a real Herdr: the tests use a fake `herdr` that prints the output shapes above.
- An interactive agent stays open after its turn: a finished worker stays `done` with its agent idle until `cleanup` or `stop` closes it.
- `status` reads whether a turn is running from Herdr's screen detection. When Herdr cannot classify the agent (`unknown`), the worker counts as running, and `cleanup` waits for a `stop`.
- After a Herdr server restart, Herdr may resume the agent's session in the same pane (native agent session restore); the adapter then reads that agent as the worker again.
- Without a running Herdr server, `status`, `stop` and `cleanup` fail rather than guess.
- The worker's environment comes from the Herdr server, not from the caller of `start`.
