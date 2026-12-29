# CedarLoom Orca provider

Runs CedarLoom's workers in [Orca](https://github.com/stablyai/orca). Each worker is a Claude Code, Codex or Antigravity terminal agent in its own Orca worktree, so you see it in Orca's sidebar, can watch its terminal and answer it there when it asks for something. CedarLoom starts, watches, stops and removes the workers through this provider the same way it does through every session provider ([session providers](session.md)).

## Install

The provider ships in the `cedarloom` plugin as a package of its own, [`packages/session-orca`](../../packages/session-orca): one command that Node.js runs as it is, and that loads only where the config or a job's record names it. Choose it by setting the user config's `session` to `"orca"` ([other providers](session.md#other-providers)). Nothing else installs.

## What Orca must provide

- Orca running on this machine (tested with Orca 1.4.287), with its CLI as `ORCA_CLI_COMMAND`, an absolute path such as `/Applications/Orca.app/Contents/Resources/bin/orca` (set in Orca's own terminals), else `orca` on PATH (`orca-ide` on Linux, where a bare `orca` is often the screen reader).
- The repository you pass as `--repo`, with an `origin` remote. When Orca does not know it yet, `start` adds it (`orca repo add --path <repo>`).
- The worker's agent installed where Orca can start it (`orca agent installed` lists `claude`, `codex` or `antigravity`), with Orca's hooks for it, so Orca reports the agent's state (`orca agent hooks status`).
- Node.js as in the [Requirements](../../README.md#requirements), and git. Linux and macOS; Windows is untested.

## Subcommands

Each prints one JSON object. A usage, git or Orca error prints a message on stderr and exits 2.

`capabilities --agent <agent>` prints `{"permissionMode":false,"plugins":false,"worktreesBesideClone":false,"terminalCommand":false,"needsYou":true,"limit":true,"link":true,"account":false,"worktree":true,"read":true,"note":true}` for every worker agent it runs (`claude`, `codex`, `antigravity`).

`start` creates an Orca worktree at `origin/<branch>` (or `origin/<base>` for a new branch), named `<repo>-<issue>-<short>`: the repository's folder name, the issue number a segment of the branch starts with (`12` in `feat/12-login`), and the first 8 characters of the job id; a branch without one gives `<repo>-<short>`. For a Claude Code worker it writes the [worker settings](#worker-settings), then starts the agent of `--agent` in the worktree with the brief as its first prompt. It prints the job id and the worktree path Orca chose. When the start fails after Orca made the worktree and the worktree does not come off again, the error names the job, and `stop` and `cleanup` reach it. It checks `--agent`, `--permission-mode`, `--model` and `--effort` as every provider does ([Command](session.md#command); a value the agent does not take exits 2), then ignores the mode with one line on stderr: Orca's agent permission setting applies ([Known limits](#known-limits)). It refuses a Codex worker with exit 2 while Codex would not run a CedarLoom hook ([Known limits](#known-limits)). It passes the model and effort to Orca's `--model` and `--effort`, and reports `plugins: false` in `capabilities` because Orca's agent launch takes no `--plugin-dir`. Orca runs no setup for the worker: not the branch's `orca.yaml` setup or default tab commands, nor the setup script in Orca's repository settings. The brief or the worker installs what it needs.

`start --worktree <path>` starts the agent in a linked worktree of the clone that its caller made, which Orca lists with the clone's repository, found with `orca worktree show --worktree=path:<path>`: Orca makes no worktree, and none is fetched. It refuses a worktree an agent runs in or another job holds until its cleanup, and for a Claude Code worker one that already holds `.claude/settings.local.json`. The result file an earlier job left there goes first. `cleanup` of such a job closes the agent's terminal, removes the containers created there since the job took the worktree, the worker settings it wrote and the job's state, and keeps the worktree ([Command](session.md#command)).

```sh
$ node packages/session-orca/src/orca.mts start --repo /work/app --base main --branch fix/12-login --brief-file brief.md --agent claude
{"job":"4d73a13f-5b1e-418f-b66e-b22c403bc2da","worktree":"/Users/me/orca/workspaces/app/app-12-4d73a13f","branch":"fix/12-login"}
```

`status` prints `running`, `needs-you` (the worker waits for a person: at a question or a permission prompt, or at its prompt after a turn that left no result file), `done`, `failed` or `stopped` (stopped without a result file), with the parsed `.cedarloom/result.json` once the worker wrote it, and `session` (`{"id", "open"}` with the agent's Orca session id and `orca terminal switch --terminal <handle>` while both exist, else `null`). It only reads. When the worker ended its turn or exited without a result file and was not stopped, `status` reads the worker's terminal screen (`orca terminal read --screen`) and reports `failed` with `limit` (`{"agent", "resetsAt"}`) when it holds that agent's usage-limit message, using the same patterns as the plain provider. Otherwise, a worker at its prompt without a result file that had no nudge yet reads `needs-you` with `"nudge": true`.

`nudge` gives such a worker its one nudge ([Command](session.md#command)): it records the nudge in the job's `job.json`, sends a prompt to finish the brief's work and write the result file, waits up to 20 seconds for the turn to start, and prints `"nudged": true`. Any other worker, and one that had its nudge, gets `"nudged": false` with a `reason`. A send that fails exits 2 and leaves the nudge spent. The watcher's poll is its only caller.

```sh
$ node packages/session-orca/src/orca.mts status 4d73a13f-5b1e-418f-b66e-b22c403bc2da
{"job":"4d73a13f-...","worktree":"/Users/me/orca/workspaces/app/app-12-4d73a13f","branch":"fix/12-login","status":"done","result":{"pr":"https://github.com/o/app/pull/7","summary":"Fixed the login redirect.","followUps":[],"question":null,"reason":null},"session":{"id":"7c500e29-...","open":"orca terminal switch --terminal term_bb156068"}}
```

`stop` closes the worker's terminal, which ends the agent and what it runs. For a worker that wrote its result and whose agent is still open, it closes the terminal and prints `"stopped": false` with a `reason`, so the result still counts.

```sh
$ node packages/session-orca/src/orca.mts stop 4d73a13f-5b1e-418f-b66e-b22c403bc2da
{"job":"4d73a13f-5b1e-418f-b66e-b22c403bc2da","stopped":true}
```

`continue` starts a new run of a job that stopped at its usage limit or its usage cap, or that a take stopped, on the `--agent`, `--model` and `--effort` it names, as a new agent in the job's worktree: the worktree keeps its path, branch and uncommitted edits. Its brief is the `--brief-file`'s text, else the job's brief with the line `The previous run stopped before its end; continue from the worktree's state.` added. It moves the old run's `.cedarloom/result.json`, brief and [review command](../review-loop.md#review-command) answer aside, writes the worker settings again for a Claude Code worker, and prints the new job, whose id `status`, `stop` and `cleanup` take from then on; the old job is gone. It checks the worker's options and refuses a Codex worker as `start` does, and refuses a worker that is `running` or `needs-you` (exit 2). An agent of the job still open at its prompt closes first. A launch that fails closes each agent terminal it opened, also when Orca's reply was lost, moves those files back, and the old job stays; once the new run started, they go. The worktree's containers stay, as its path does not change, so `continue` prints no `containers`.

```sh
$ node packages/session-orca/src/orca.mts continue 4d73a13f-5b1e-418f-b66e-b22c403bc2da --agent claude --model opus
{"job":"9b0c41e2-7d3a-4f61-a2c8-51e0d6f3b7a4","worktree":"/Users/me/orca/workspaces/app/app-12-4d73a13f","branch":"fix/12-login"}
```

`cleanup` refuses a worker that is `running` or `needs-you`, and a worktree with an unfinished git operation, uncommitted changes, untracked files or commits no `origin` branch holds (exit 1); with `--salvage <folder>` it saves such work first ([Salvage](../watcher/scheduled.md#salvage)), and `--dry-run` removes nothing, as the plain provider's do. It exits 2 for a worktree whose index holds a submodule, whose own git config `git status` would use. Otherwise it removes the worktree with `--force` and its local branch through Orca, and the job's state. When Orca no longer knows the worktree, git removes what is left of it and the local branch stays.

```sh
$ node packages/session-orca/src/orca.mts cleanup 4d73a13f-5b1e-418f-b66e-b22c403bc2da
{"job":"4d73a13f-5b1e-418f-b66e-b22c403bc2da","removed":false,"reason":"1 commits that no origin branch holds"}
```

## How it maps to Orca

| Subcommand | Orca command |
|---|---|
| `start` | `orca repo show --repo=path:<repo>` (and `orca repo add --path=<repo>` when Orca does not know it), then `orca worktree create --repo=path:<repo> --name=<repo>-<issue>-<short> --base-branch=refs/remotes/origin/<branch or base> --no-parent --setup=skip`, then `git merge --no-commit --no-ff <commit>` in it for `--merge`, then `orca agent launch --worktree=id:<worktree> --agent=<agent> [--model=<model>] [--effort=<effort>] --surface=terminal --prompt=<brief>` |
| `status` | `orca agent list --worktree=id:<worktree>`: `working` is running, `blocked` and `waiting` are needs-you, `done` reads the result file, checks `orca terminal read --terminal=<handle> --screen` for the agent's usage-limit message when no result file exists (reporting `failed` with `limit`), and otherwise is needs-you with `nudge` until the worker had its nudge. The agent counts as alive while `orca terminal list` shows the worker's terminal with an `agentIdentity`: with no agent row (before it first reports to Orca) that is running, and once it exited the result file and terminal limit check decide |
| `nudge` | `status`'s reads, then `orca terminal send --terminal=<the worker's terminal> --text=<nudge> --enter --wait-submit=20` |
| `stop` | `orca terminal close --terminal=<the worker's terminal>` |
| `continue` | `orca agent launch` in the job's worktree, as for `start` |
| `cleanup` | the refusals above, then `orca worktree rm --worktree=id:<worktree> --force --delete-branch`: forced, as the refusals read the worktree through the git folder `start` recorded, and git's own clean check would read its `.git` file |

The worker is found by its terminal's pane key, which survives an Orca restart, so another agent you open in the same worktree is not taken for it. The job's state is in `$XDG_STATE_HOME/cedarloom/session/orca/<job>/` (`~/.local/state` when `XDG_STATE_HOME` is unset): `job.json` and `brief.md`, the job's copy of its brief, which `continue` runs again. The provider creates no Orca automation: CedarLoom asks `status` itself.

## Worker settings

Orca's agent launch takes no `--settings`. So for a Claude Code worker, `start` and `continue` write the [worker settings](session.md#worker-settings) of the plain provider (the denied commands, hooks on, short answers, and every plugin off but CedarLoom and its dependencies) to `.claude/settings.local.json` in the worktree before the agent starts. Claude Code ranks local settings above the user's and the project's, key by key, and below `--settings` and managed settings ([settings](https://code.claude.com/docs/en/settings)). In a linked worktree it also reads the main checkout's `.claude/settings.local.json`, which ranks above the worktree's ([settings](https://code.claude.com/docs/en/settings#where-claude-code-keeps-the-local-file-in-a-git-repository)). So `start` and `continue` refuse a Claude Code worker with exit 2 while that file sets `disableAllHooks` to `true`: `refused start: Claude Code would run the worker without its hooks`. They also refuse while that file sets any `env` variable, which would outrank the worker's [environment](session.md#worker-environment). The checks run at the start, so a change there during the run is not caught. The environment is pinned to what `start` or `continue` is called with, as Orca's terminal is not read; `env.sh` lies in the job's folder. The repository's `info/exclude` gets that path, so the file stays out of the worker's commits and out of `cleanup`'s count. They then refuse a worker that Claude Code would run without CedarLoom, as the plain provider does, and an Antigravity worker whose CedarLoom plugin is off (exit 2). `start` and `continue` refuse a branch that tracks the file, or whose `.claude` is no folder (exit 2). The worker can edit the file, which the plain provider's job folder keeps out of its reach.

## Known limits

- **Codex hook trust.** Orca starts Codex itself, without `--dangerously-bypass-hook-trust`. Codex does not run a CedarLoom hook it does not trust, the guard included: it runs the tool call anyway or, from 0.173.0 where a plugin update ended the trust, refuses it ([The plugin](../plugins/index.md)). So `start` and `continue` refuse a Codex worker with exit 2 until each CedarLoom hook is trusted for the plugin's files as they are now, the plugin is enabled and Codex's `hooks` and `plugins` features are on, in its `config.toml` and `/etc/codex/config.toml`. It also refuses one where the branch or the main checkout has `.codex/hooks.json`, `.codex/hooks` or `.codex/config.toml`, or a `.codex` that is no folder, since a project config can turn the hooks off, and one whose guard hook does not run ([GitHub](../plugins/github.md)). The error names the fix; after a plugin update, that is trusting the hooks again in Codex's `/hooks`. The check reads the `CODEX_HOME` of the caller of `start` (the watcher), else `~/.codex`, not that of the Codex Orca starts. It counts a hook's declaration hash as present without comparing it, so after a Codex update check `/hooks` too. It does not read a managed `allow_managed_hooks_only` policy, under which Codex runs no plugin hook ([Command](session.md#command)).
- **Permissions.** Orca's agent permission setting (Settings, Agents) decides what a worker may do: Orca starts the agent with its flag, and `orca worktree create` takes no permission flag of its own. So `--permission-mode`, and the CedarLoom watcher's `workerPermissionMode`, have no effect with Orca. We recommend its auto choice, with which Orca starts Claude Code with `--permission-mode auto`: Claude Code then decides itself which calls need a person, and those show as `needs-you`. At Orca's default, full access, Orca passes `--dangerously-skip-permissions`: the worker runs every tool without asking.
- **No detached worktree.** Orca checks out a new local branch, named from the worktree, at the remote head. The worker still pushes `HEAD:refs/heads/<branch>`; `cleanup` deletes that local branch with the worktree, unless Orca no longer knows the worktree or cannot prove the branch merged, as after a salvage of commits no `origin` branch holds.
- **The brief is on a command line.** Orca passes it to the agent as an argument, so other users of the machine can read it in the process list, and a brief longer than the system's argument limit (about 1 MB on macOS) fails to start.
- **Processes left behind.** A process the worker starts and that outlives its agent, such as a command still running when the agent crashed, is not tracked; `stop` ends what runs in the worker's terminal.
- **A worker ends its turn, not its process.** The agent stays at its prompt after it finished; `status` reads that as ended. A worker whose workspace Orca put to sleep mid-turn, or that Orca lost in a restart, reads as `failed` when it left no result file.
- **Usage-limit detection reads the terminal screen.** Unlike the plain provider, which reads structured JSON error records, Orca reads the bottom 20 non-empty lines of the rendered terminal screen (`orca terminal read --screen`) and matches each agent's limit message at the start of a line. Output from a command or model that starts a line near the bottom with that pattern when the worker exits without `.cedarloom/result.json` can still trigger a limit end; parsed reset times past 14 days are ignored so a bogus timestamp cannot pause an agent indefinitely.
- **Orca's own git.** Orca runs git in the worker's worktree (to create and remove it, and for its source control view) with the repository's config, which the worker can change, such as `core.fsmonitor`. The provider's own git calls go through `hookFreeGit` in [packages/shared/src/git.mts](../../packages/shared/src/git.mts), as the plain provider's do: they turn hooks, fsmonitor, the commit-graph, automatic maintenance, submodules and the `ext::` transport off, and refuse to run while the repository's own config sets a command or a fetch elsewhere (the settings `RUNS` lists there). `start` also refuses to fetch while any value of `remote.origin.url` names a remote helper (`<transport>::<address>`, or a scheme other than http, https, ftp, ftps, ssh, git and file); Orca's git cannot be told to.
- **One machine.** Every Orca command runs with `--environment=local`; paired Orca servers and SSH workspaces are not supported, as git checks the worktree locally.
- `cleanup` counts commits against the `origin` branches as the clone last saw them; a push updates that view.

## Development

- The provider keeps the result-file handling, git calls, worker settings, continued brief and cleanup refusals of [the plain provider](session.md#the-plain-provider): it imports them from `packages/providers`. No other package imports `packages/session-orca`.
- The tests run it against a fake `orca` on PATH ([`packages/session-orca/test/fake-orca.mts`](../../packages/session-orca/test/fake-orca.mts)), never a real Orca, and hold the answers against the published schema, `cli/contract/providers/session.schema.json`, which binds extension providers and has no field for the built-in providers' own `lastOutput` in a `status`, `cleanup --dry-run` and `--salvage`; the tests leave `lastOutput` out before they check a `status`. When Orca's output shape changes, update the fake from a real reply and name the Orca version in its first line.
