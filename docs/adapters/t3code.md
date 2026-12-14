# CedarLoom T3 Code adapter

Runs CedarLoom's workers as [T3 Code](https://github.com/pingdotgg/t3code) threads. Each worker gets its own thread and its own git worktree, and you can follow it in T3 Code on your computer or phone. CedarLoom starts, watches and cleans up the workers the same way it does on every other runtime.

The adapter is one command, [`adapter/t3code.mts`](../../plugins/cedarloom/adapter/t3code.mts). It keeps the runtime adapter contract of CedarLoom ([docs/runtime-adapters.md](../runtime-adapters.md)) and ships in the `cedarloom` plugin. The rest of the plugin imports none of it.

## Install

The adapter ships in the `cedarloom` plugin, as one command that Node.js runs as it is. Choose it by setting the user config's `runtime` to `"t3code"` ([adapters for other runtimes](../runtime-adapters.md#adapters-for-other-runtimes)). Nothing else installs.

It needs Node.js 22.18 or later in the 22 line, or 24.3 or later.

## What T3 Code must provide

- A running T3 Code server on the same machine: the desktop app, `t3 serve` or the background service (`t3 service install`). The `t3` command must be on `PATH`.
- The repository added as a T3 Code project (`t3 project add <path>`), with `origin` as its remote.
- A default provider and model for that project, which a Claude Code worker runs on. A Codex or Antigravity worker needs that provider's default instance (`codex` or `antigravity`) set up in T3 Code. Its default permission mode decides whether the worker stops to ask for approval. **Full access**, T3 Code's default, asks least, though a provider's own settings can still require an approval. A worker can still ask a question, and `status` then reports `needs-you`.
- **Leave T3 Code's pull request watch off for CedarLoom threads.** CedarLoom follows the pull request itself. The adapter turns on nothing of it, and the watch stays off unless someone asks the agent to watch or babysit a pull request, or clicks the eye icon on the thread.
- T3 Code's automatic worktree cleanup (**Settings → Worktrees → Cleanup**, off by default) can remove a worker's worktree before CedarLoom has read its result. Keep it off for the projects CedarLoom works in, or let it remove only settled or archived threads.

## Commands

Each subcommand prints one JSON object on stdout. A refused `cleanup` exits 1. A usage or runtime error prints a message on stderr and exits 2.

### `start`

Starts a worker on a new branch (`--base`) or an existing one (no `--base`). It passes the brief to the thread on stdin and waits for T3 Code to report the worktree, until 100 seconds after the command started, inside the watcher's two-minute limit. Past that, it prints the job with an empty `worktree` and a stderr line; `status` reports the worktree once T3 Code does. If the thread ends first or cannot be read, the error names the job, and `status`, `stop` and `cleanup` work on it.

```sh
node adapter/t3code.mts start --repo /path/to/repo --base main --branch feat/login --brief-file brief.md --host claude
{"job":"1a86a39b-d859-4460-8da2-c4f1f012f94e","worktree":"/path/to/worktrees/repo/t3-6c1f0a2e-3f0e9b6a91c2d4e7","branch":"feat/login"}
```

T3 Code checks the worktree out on a throwaway branch named `t3/<id>`, or a name it picks for the thread later. The worker pushes `HEAD:refs/heads/<branch>`, as on every runtime.

`start` checks `--host`, `--permission-mode`, `--model` and `--effort` as every adapter does ([Command](../runtime-adapters.md#command); a value the host does not take exits 2 and starts nothing). It ignores the mode with one line on stderr: the thread runs in the T3 Code project's own permission mode (see Known limits). A Codex or Antigravity worker needs `--model`: the thread starts on `--provider <host> --model <model>`, with a Codex effort as `--option reasoningEffort=<effort>`. For Claude Code it ignores `--model` and `--effort` with one line on stderr, since T3 Code names Claude models by full model id: the thread runs on the project's own provider and model. It refuses a Codex worker with exit 2 while Codex would skip a CedarLoom hook ([Known limits](#known-limits)).

### `status`

Prints `running`, `needs-you`, `done`, `failed` or `stopped`. When the thread has ended, `result` holds the parsed `.cedarloom/result.json`, which decides between `done` and `failed`. A thread that ended without one is `stopped` when someone stopped or rolled back its run, `failed` when the run failed, and `needs-you` when the agent went idle without finishing.

```sh
node adapter/t3code.mts status 1a86a39b-d859-4460-8da2-c4f1f012f94e
{"job":"1a86a39b-...","status":"done","worktree":"/path/to/worktrees/repo/t3-...","branch":"feat/login","result":{"pr":"https://github.com/o/r/pull/7","summary":"Added the login form.","followUps":[],"question":null,"reason":null}}
```

### `stop`

The `t3` command has no way to stop a thread (see Known limits). For a worker that has already ended, `stop` reports that:

```sh
node adapter/t3code.mts stop 1a86a39b-d859-4460-8da2-c4f1f012f94e
{"job":"1a86a39b-...","stopped":false,"reason":"the worker is not running"}
```

For a running worker it exits 2 and names the thread to stop in T3 Code.

### `cleanup`

Refuses a running worker, one that waits for an answer, and a worktree that holds uncommitted changes, untracked files or commits no `origin` branch holds. It reads the thread again right before it removes the worktree, and refuses a thread that resumed since the first read. It exits 2 for a worktree whose index holds a submodule, whose own git config `git status` would use. Otherwise it removes:

- the worktree,
- T3 Code's throwaway branch, once `origin` holds all its commits (a branch with an upstream stays),
- the thread's checkpoint refs (`refs/t3/orchestration-v2/checkpoints/<key>/`),
- the job's state.

```sh
node adapter/t3code.mts cleanup 1a86a39b-d859-4460-8da2-c4f1f012f94e
{"job":"1a86a39b-...","removed":false,"reason":"1 commits that no origin branch holds"}
```

The adapter keeps each job in `$XDG_STATE_HOME/cedarloom/t3code-adapter/<job>/job.json`, or under `~/.local/state` when `XDG_STATE_HOME` is unset.

## How it maps to T3 Code

T3 Code is not installed where this adapter was written. The mapping comes from T3 Code's docs and source at commit [`f200e72`](https://github.com/pingdotgg/t3code/tree/f200e72a30c8d0a396e6d2e3aafed695e00432d1) and is **untested against a real T3 Code**. The tests use a fake `t3` ([`test/fake-t3.mjs`](../../plugins/cedarloom/test/fake-t3.mjs)) that prints the output shapes of that source.

| Subcommand | T3 Code | Confidence |
|---|---|---|
| `start` | `git fetch origin <branch or base>`, then `t3 thread start <repo> - --worktree origin/<branch or base> [--provider <host> --model <model> [--option reasoningEffort=<effort>]] --json`. It prints `{threadId, projectId, runId}`, then the adapter polls `t3 thread show <id> --messages 0 --json` until `thread.worktreePath` is set. | medium: the flags and output come from the source; the timing of the worktree path comes from reading the launch service |
| `status` | `t3 thread show <id> --messages 0 --json` gives `{thread, messages, error}`. If `thread.pendingRequestCount > 0`, the status is `needs-you`. If `thread.status` is `idle`, `completed`, `failed`, `cancelled`, `interrupted` or `rolled_back`, the thread has ended and the result file decides; without one, `cancelled`, `interrupted` and `rolled_back` give `stopped`, `failed` gives `failed`, and `idle` and `completed` give `needs-you`. Every other state (`preparing`, `queued`, `starting`, `running`, `waiting`) counts as `running`. | high |
| `stop` | none: see Known limits | gap |
| `cleanup` | the `status` read, then `git worktree remove`, `git branch -D` of T3 Code's branch, and `git update-ref --stdin` deletes for the thread's checkpoint refs | medium: the ref name is derived from T3 Code internals that could change |

Sources:

- The `t3 thread` commands, their flags and their JSON output: [apps/server/src/cli/thread.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/cli/thread.ts#L1004-L1207). The ended run states are `TERMINAL_RUN_STATUSES` ([L49-L55](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/cli/thread.ts#L49-L55)).
- User docs: [Host scripts (`t3 thread`)](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/docs/user/outside-agents.md#host-scripts-t3-thread) and [CLI reference](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/docs/user/cli.md).
- The thread detail that `show` prints: `OrchestratorMcpThreadDetail` in [packages/contracts/src/orchestratorMcp.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/packages/contracts/src/orchestratorMcp.ts#L464-L506). The run states are `OrchestrationV2RunStatus` in [packages/contracts/src/orchestrationV2.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/packages/contracts/src/orchestrationV2.ts#L792-L803).
- The worktree is made by `git branch --no-track -- <branch> <start>`, then `git worktree add -- <path> <branch>`, in [apps/server/src/vcs/GitVcsDriverCore.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/vcs/GitVcsDriverCore.ts#L6566-L6569) and [L7595-L7601](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/vcs/GitVcsDriverCore.ts#L7595-L7601).
- The launch service [apps/server/src/orchestration-v2/ThreadLaunchService.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/orchestration-v2/ThreadLaunchService.ts):
  - It refuses a `--branch` that exists locally ([L545-L550](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/orchestration-v2/ThreadLaunchService.ts#L545-L550)).
  - Without one it names a temporary branch `t3/<id>` ([L738-L755](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/orchestration-v2/ThreadLaunchService.ts#L738-L755)).
  - It records the worktree path only after the checkout ([L1000-L1006](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/orchestration-v2/ThreadLaunchService.ts#L1000-L1006)).
- Checkpoint refs: the name is `refs/t3/orchestration-v2/checkpoints/<base64url of the first 32 hex characters of sha256(scope id)>/`. It comes from [apps/server/src/orchestration-v2/CheckpointService.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/orchestration-v2/CheckpointService.ts#L288-L299). A thread's root scope id is `checkpoint-scope:thread:<thread id>:name:root`, set in [packages/provider-core/src/server/IdAllocator.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/packages/provider-core/src/server/IdAllocator.ts#L409-L414).
- Stop: the MCP tool `t3_thread_interrupt` with `stop: true`, in [apps/server/src/mcp/toolkits/orchestrator/tools.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L316) and [packages/contracts/src/orchestratorMcp.ts](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/packages/contracts/src/orchestratorMcp.ts#L624-L636).
- Pull request watch: [docs/user/source-control.md](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/docs/user/source-control.md#linked-pull-requests-and-watching). Worktree cleanup: [docs/user/project-settings.md](https://github.com/pingdotgg/t3code/blob/f200e72a30c8d0a396e6d2e3aafed695e00432d1/docs/user/project-settings.md).

## Known limits

- **Codex hook trust.** T3 Code starts Codex itself, without `--dangerously-bypass-hook-trust`. Codex skips a CedarLoom hook it does not trust, the GitHub guard included, and runs the tool call anyway. So `start` refuses a Codex worker with exit 2 until each CedarLoom hook is trusted for the plugin's files as they are now, the plugin is enabled and Codex's `hooks` and `plugins` features are on, in its `config.toml` and `/etc/codex/config.toml`. It also refuses one where the branch or the main checkout has `.codex/hooks.json`, `.codex/hooks` or `.codex/config.toml`, or a `.codex` that is no folder, since a project config can turn the hooks off. The error names the fix; after a plugin update, that is trusting the hooks again in Codex's `/hooks`. The check reads the `CODEX_HOME` of the caller of `start` (the watcher), else `~/.codex`, not that of the Codex T3 Code starts. It counts a hook's declaration hash as present without comparing it, so after a Codex update check `/hooks` too. It does not read a managed `allow_managed_hooks_only` policy, under which Codex runs no plugin hook ([Command](../runtime-adapters.md#command)).
- **No permission mode per worker.** `t3 thread start` has no flag for a thread's permission mode (its flags: [apps/server/src/cli/thread.ts](https://github.com/pingdotgg/t3code/blob/6c0626ae605ac2fa390dba27e0bc6013c050719a/apps/server/src/cli/thread.ts#L1004-L1047)), so a thread starts in its project's default, which decides what the worker may do. `start` ignores `--permission-mode`, and the CedarLoom watcher's `workerPermissionMode` has no effect with T3 Code. For Claude Code, T3 Code maps Full access to `bypassPermissions`, Auto-accept edits to `acceptEdits`, Auto to `auto` and Supervised to `default` ([ClaudeAdapterV2.ts](https://github.com/pingdotgg/t3code/blob/6c0626ae605ac2fa390dba27e0bc6013c050719a/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L4021-L4031)).
- **No Claude model per worker.** A Claude Code worker runs on its project's default provider and model, so the CedarLoom `build` role picks only the host for it. A project whose default provider is not Claude Code runs that provider instead.
- **No stop.** The `t3` command offers `thread start`, `send`, `show` and `list`, and none of them stops a thread. T3 Code stops a thread with its Stop button, or with the MCP tool `t3_thread_interrupt` and `stop: true`. Both need a person or an OAuth-signed MCP client. `stop` exits 2 for a running worker and names the thread to stop in T3 Code.
- **No detached worktree.** T3 Code always checks a worktree out on a branch. It also refuses `--branch <name>` when that branch exists locally, which is the case for the branch of an earlier worker that has not been cleaned up. So the adapter passes no `--branch`. The throwaway branch stands in for a detached HEAD, and `cleanup` deletes it. Inside T3 Code, the thread shows that branch instead of the CedarLoom branch.
- **Checkpoint refs of nested repositories stay.** `cleanup` deletes the refs of the thread's root scope. Refs of nested repositories or submodules use a path the `t3` command does not report. T3 Code's storage cleanup removes them after you delete the thread in T3 Code.
- **The thread stays in T3 Code.** The `t3` command cannot archive or delete a thread. After `cleanup`, archive or delete it in T3 Code, and send it no more messages: workers are one-shot.
- **Delete threads only after `cleanup`.** Every subcommand but `start` reads the thread through `t3 thread show`. Once the thread is deleted in T3 Code, `status`, `stop` and `cleanup` fail for that job.
- T3 Code fetches all of `origin` when it creates a worktree from `origin/<branch>`, with the project setting **new worktrees start from origin** (on by default).
- **Repository config that runs a command or redirects a fetch is refused.** A worker shares the repository's git config, and the adapter's git runs outside the worker's sandbox. So `start` and `cleanup` exit 2 when the repository's own config sets a command or a fetch elsewhere (the settings `RUNS` lists in [delete-branch.mjs](../../plugins/cedarloom/watcher/delete-branch.mjs)), and when `remote.origin.url` names a remote helper (`<transport>::<address>`, or a scheme other than http, https, ftp, ftps, ssh, git and file). The error names the setting to remove.
- Linux and macOS. Windows is untested.
