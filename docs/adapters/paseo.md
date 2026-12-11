# CedarLoom Paseo adapter

Run CedarLoom's workers in [Paseo](https://paseo.sh). Each worker is a Claude Code, Codex or Antigravity agent in its own Paseo workspace, on its own git worktree. You can watch it and answer its permission requests from the Paseo app on your desktop or phone, while CedarLoom starts, watches, stops and cleans it up through one command.

This adapter keeps the [runtime adapter contract](../runtime-adapters.md) of CedarLoom; its reference is [the plain adapter](../runtime-adapters.md#the-plain-adapter), whose worktree setup, result file and cleanup it shares.

## Install

The adapter ships in the `cedarloom` plugin, as one command that Node.js runs as it is. Choose it by setting the machine config's `runtime` to `"paseo"` ([adapters for other runtimes](../runtime-adapters.md#adapters-for-other-runtimes)). Nothing else installs. It needs Node.js 22.18 or later.

## What the runtime must provide

- A running Paseo daemon, version 0.20.0 or later: the desktop app starts one, else `paseo daemon start`. `start` reaches the daemon that `PASEO_HOST` or `PASEO_HOME` (default `~/.paseo`) picks, and fails when both are set, as Paseo does; later calls for that job keep those values. A daemon with a password reads it from `PASEO_PASSWORD` in the command's environment.
- The worker host's provider working in that daemon (`paseo provider diagnostic claude`, `codex` or `antigravity`).
- `git` and `paseo` in an absolute folder of the PATH of the command.
- A repository whose own git config passes the plain adapter's checks ([the plain adapter](../runtime-adapters.md#the-plain-adapter)).
- Linux or macOS.

## Commands

Each subcommand prints one JSON object. A usage, git or Paseo error prints a message on stderr and exits 2.

### start

```sh
node adapter/paseo.mts start --repo /work/app --base main --branch feat/login --brief-file /tmp/brief.md --host claude --permission-mode auto
{"job":"3f2c…","worktree":"/home/me/.local/state/cedarloom/paseo-adapter/3f2c…/worktree","branch":"feat/login"}
```

It fetches the branch (or, with `--base`, the base) from `origin` and adds a detached worktree at its remote head, as the plain adapter does, also beside the clone with `--worktrees-beside-clone`. The brief goes to `.cedarloom/brief.md` in the worktree; a `.cedarloom` folder the branch tracks is used, a file or link there fails the start. A new Paseo workspace opens on the worktree, titled with the branch, and an agent of the `--host` provider starts in it with a prompt to follow that brief. It refuses a Codex worker with exit 2 while Codex would skip a CedarLoom hook ([Known limits](#known-limits)).

- `--permission-mode <mode>` becomes the agent's Paseo mode. For Claude Code it is the same [permission mode](https://code.claude.com/docs/en/permission-modes): `default`, `acceptEdits`, `auto` or `bypassPermissions`. Paseo has no `dontAsk` mode for Claude Code, so `start` refuses `dontAsk` with exit 2 and starts nothing, and the config loader refuses a machine config with `runtime` `"paseo"` and `workerPermissionMode` `"dontAsk"`. For Codex, `auto` becomes `auto-review` (Codex's auto-reviewer answers approvals) and `bypassPermissions` becomes `full-access`; for Antigravity, `auto` stays `auto` and `bypassPermissions` becomes `full-access`. Another value exits 2.
- `--model <model>` goes to Paseo's `--model`, and `--effort <level>` to its `--thinking`, with the values of [Command](../runtime-adapters.md#command); another value exits 2.

The worker pushes `HEAD:refs/heads/<branch>` and writes `.cedarloom/result.json`, as the brief tells it to. Both files go into the repository's `.git/info/exclude`. Paseo creates the agent even when its first turn does not start (a model that does not offer the effort, say), and then reports it `created`, not `running`: `start` fails then too. When it fails after the workspace opened, it archives the workspace, which archives its agent, and removes the worktree. When that archive fails too, the job stays and the error names it: `cleanup` archives the workspace before it removes the worktree. Each Paseo call has a time limit, 50 seconds for `agent run` and 20 for the others, so a failed start undoes itself within the watcher's two minutes; the job is recorded before the agent starts, so a start killed before it returns leaves a job `cleanup` reaches by its id.

### status

```sh
node adapter/paseo.mts status 3f2c…
{"job":"3f2c…","status":"done","worktree":"…","branch":"feat/login","result":{"pr":"https://github.com/…/pull/7","summary":"…","followUps":[],"question":null,"reason":null}}
```

| Paseo reports for the job's agent | `status` |
|---|---|
| a pending permission request | `needs-you`, with a fixed `reason` and no request text, since the watcher posts it publicly |
| `initializing` or `running` | `running` |
| `idle` or `error`, with a result file | `done`, or `failed` when the result has a `reason` |
| `idle`, without a result file | `needs-you`: it waits at its prompt |
| `error`, without a result file | `failed` |
| archived, `closed` or unknown to Paseo, with a result file | `done` or `failed`, as above |
| archived, `closed` or unknown to Paseo, without a result file | `stopped` after `stop`, else `failed` |

A result file that is not a JSON object, has a field of another type, or has a `pr` that names no pull request of its repository ([Result file](../runtime-adapters.md#result-file)) makes the status `failed` with the parse error as `reason`. `needs-you` is only reported: answer the worker in Paseo, or stop it.

### stop

```sh
node adapter/paseo.mts stop 3f2c…
{"job":"3f2c…","stopped":true}
```

It archives the agent with `--force`, which interrupts a running turn first; the archived agent keeps its history in Paseo. An agent that is archived, `closed` or gone prints `{"job", "stopped": false, "reason"}`. For a worker that wrote its result, it archives the agent and prints `"stopped": false` with a `reason`, so the result still counts.

### cleanup

```sh
node adapter/paseo.mts cleanup 3f2c…
{"job":"3f2c…","removed":false,"reason":"1 commits that no origin branch holds"}
```

It refuses (exit 1) while the worker is `running` or `needs-you`. Otherwise it archives the agent, without `--force` (or the workspace, for a job whose start recorded no agent; a workspace Paseo no longer knows counts as archived), so no message sent to it in Paseo writes in the worktree after the check. Then it refuses (exit 1) while the worktree holds uncommitted changes, untracked files or commits that no `origin` branch holds; the archived agent keeps its history and the worktree stays. Otherwise it removes the worktree, the job's state, the containers of the worktree (running ones stopped first) and the images built for them, archives the Paseo workspace and prints `{"job", "removed": true, "containers"}` ([Command](../runtime-adapters.md#command)). When the workspace archive fails, a stderr line names the workspace and the exit status stays 0, since the worktree is gone.

## How it uses Paseo

From the Paseo 0.20.0 docs and source, not yet run against a real Paseo. Each call adds `--json`:

| Step | Paseo command | Fields read |
|---|---|---|
| open the workspace | `paseo workspace create --isolation local --path <worktree> --title <branch>` | `workspaceId` |
| start the agent | `paseo agent run --no-wait --workspace <workspace> --provider <host> --title <branch> --mode <mode> [--model <model>] [--thinking <effort>] <prompt>` | `agentId`, `status` (`running`, else the first turn did not start) |
| read its state | `paseo agent inspect <agent>` | `Status`, `Archived`, `PendingPermissions`; error code `AGENT_NOT_FOUND` |
| end it | `paseo agent archive <agent> --force` (stop), without `--force` (cleanup) | exit status |
| close the workspace, or undo a failed `start` | `paseo workspace archive <workspace>` | exit status |

Sources: [CLI reference](https://github.com/getpaseo/paseo/blob/v0.20.0/public-docs/cli.md), the commands in [packages/cli/src/commands](https://github.com/getpaseo/paseo/tree/v0.20.0/packages/cli/src/commands), the agent states in [agent-lifecycle.ts](https://github.com/getpaseo/paseo/blob/v0.20.0/packages/protocol/src/agent-lifecycle.ts), and the Claude Code modes and thinking options in [providers/claude](https://github.com/getpaseo/paseo/tree/v0.20.0/packages/server/src/server/agent/providers/claude). Paseo prints errors as `{"error": {"code", "message"}}` on stderr with exit status 1.

Paseo can make worktrees itself, but its worktree modes check out or create a named branch; workers need a detached worktree, so git makes it and Paseo runs the agent in a `local` workspace on that folder. Paseo removes only worktrees it made, so archiving the workspace never removes this one, and `cleanup` archives it only after git removed the worktree. The adapter drops `PASEO_AGENT_ID` and `PASEO_WORKSPACE_ID` from Paseo's environment: inside a Paseo agent or terminal they would make the worker a child of the caller's agent, archived with it.

## Known limits

- **Codex hook trust.** Paseo starts Codex itself, without `--dangerously-bypass-hook-trust`. Codex skips a CedarLoom hook it does not trust, the GitHub guard included, and runs the tool call anyway. So `start` refuses a Codex worker with exit 2 until each CedarLoom hook is trusted for the plugin's files as they are now, the plugin is enabled and Codex's `hooks` and `plugins` features are on, in its `config.toml` and `/etc/codex/config.toml`. It also refuses one where the branch or the main checkout has `.codex/hooks.json`, `.codex/hooks` or `.codex/config.toml`, or a `.codex` that is no folder, since a project config can turn the hooks off. The error names the fix; after a plugin update, that is trusting the hooks again in Codex's `/hooks`. The check reads the `CODEX_HOME` of the caller of `start` (the watcher), else `~/.codex`, not that of the Codex Paseo starts. It counts a hook's declaration hash as present without comparing it, so after a Codex update check `/hooks` too. It does not read a managed `allow_managed_hooks_only` policy, under which Codex runs no plugin hook ([Command](../runtime-adapters.md#command)).
- Not yet tested against a real Paseo: the tests use a fake `paseo` that prints the output shapes above.
- `workerPermissionMode` `dontAsk` does not work with Paseo; the config loader refuses that pair.
- An agent stays open after its turn: a finished worker stays `done` with its agent idle until `cleanup` or `stop` archives it.
- Paseo reports a stored agent as `closed` until it loads it again after a daemon restart: an unfinished worker then reads as `failed`, and as `running` again if you resume it in Paseo.
- Without a running Paseo daemon, `status`, `stop` and `cleanup` fail rather than guess.
- A `start` that fails and cannot archive its workspace, or that the watcher kills at its two-minute limit, leaves a job that no `jobs.json` holds, and nothing sweeps such jobs: run `node adapter/paseo.mts cleanup <job>` with the job id from the error the watcher logs, or from `$XDG_STATE_HOME/cedarloom/paseo-adapter/` (`~/.local/state` when unset).
- The worker's environment comes from the Paseo daemon, not from the caller of `start`.
