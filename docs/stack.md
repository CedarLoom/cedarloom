# Stack

This page lists the tools CedarLoom works with and where each part of the plugin lives in this repository. It is for readers who want to know how CedarLoom is built. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts). How the parts work together: [Architecture](architecture.md).

CedarLoom ships as one plugin, [cedarloom](../plugins/cedarloom), for Claude Code, Codex, Antigravity, OpenCode and Copilot CLI ([agents](plugins/index.md#agents)). It holds the workflow, repository, orchestration, rules and monitor features and the session provider for Orca; `features` in `cedarloom.json` switch the hooks ([plugins](plugins/index.md#features)). The [`cedarloom` command](../cli/README.md) is an npm package. Install steps: [README](../README.md#install).

## Supported agents

CedarLoom supports Claude Code, Codex, Antigravity, OpenCode and Copilot CLI. Copilot CLI is experimental: built from GitHub's documentation, with no recorded real run yet ([GitHub Copilot CLI](plugins/copilot.md)). What each feature does on each of them: [Agents](plugins/index.md#agents).

Other agents that read `AGENTS.md` or Claude Code files may load parts of CedarLoom. That is untested and unsupported: the guard and the workers are not enforced there.

A further agent is added only when the first two hold, and counts as experimental until the third does:

- A user asks for it in an issue.
- The agent documents a command hook that can deny a tool call, and a session-start hook that adds context.
- A recorded real run of the session features passes on that agent, on an account the maintainer can get free or for one month.

## Components

| Component | Scope | Purpose |
|---|---|---|
| [Dev Containers](https://code.visualstudio.com/docs/devcontainers/devcontainer-cli) | tooling on host, configuration per repo | project commands run in the container, whose configuration `setup` writes |
| [Ponytail](../README.md#recommended-add-on-ponytail) | recommended add-on, separate plugin | implementation simplicity |
| [workflow](../plugins/cedarloom/skills/workflow/SKILL.md) | global, Claude + Codex | task kind (software change, docs pass, research) and risk class (routine, elevated, critical), one review and fix before the pull request, security review for critical changes |

## Contents

Each path with what it holds and how it reaches a session.

  - Linked as `$HOME/.claude/plugins/`, `$HOME/.codex/plugins/`.
- [plugins/cedarloom/skills/setup/assets/project.md](../plugins/cedarloom/skills/setup/assets/project.md): lines that point at the sections of a project's `AGENTS.md`.
  - Offered by `setup` for the project's `AGENTS.md`, each line alone; no hook loads it.
- [plugins/cedarloom/instructions/worker.md](../plugins/cedarloom/instructions/worker.md): the brief template of the workers the watcher starts.
  - Filled by the watcher for each build worker (`packages/watcher/src/ready.mts`); no setup installs it as a rule file.
- [plugins/cedarloom/instructions/global.md](../plugins/cedarloom/instructions/global.md): the working rules for every session ([plugins](plugins/rules.md#working-rules)).
  - Linked as context the rules hook adds at session start, in Claude Code, Codex, Antigravity and Copilot CLI, and before each model request in OpenCode; no setup installs it as a rule file.
- [plugins/cedarloom/instructions/style.md](../plugins/cedarloom/instructions/style.md): the working rules' section Write for the reader ([plugins](plugins/rules.md#output-style)).
  - Linked as the output style the Claude Code manifest names, applied where the `outputStyle` setting selects it; `agent-files.mjs` writes it as Antigravity's `rules/writing.md`, and the rules hook adds it elsewhere.
- `plugins/*/skills/<name>`: the skills, described in [Skills](skills.md).
  - Linked as plugin skills `cedarloom:<name>`.
- [plugins/cedarloom/instructions/agents](../plugins/cedarloom/instructions/agents): the sources of the workflow's subagents (review, recheck, verify, research), each with its tools; `agent-files.mjs` adds its role's default model and effort. The workflow starts the reviewers for each change, the rechecker for a fix of a critical change (and a watcher follow-up worker for its own commits), the verifier for a research answer a critical change builds on, and one research agent per item when research runs items in parallel.
  - Linked as Claude Code plugin agents `cedarloom:<role>`; generated as Codex and Copilot CLI agents `cedarloom-<role>` and Antigravity subagents `<role>` in `agents/` ([agents](plugins/index.md#agents)).
- [plugins/cedarloom/hooks/ask](../plugins/cedarloom/hooks/ask/ask.mts): refuses the question tool and plan mode while `/cedarloom:away` or the config key `mode` has the session away, and sets that state ([plugins](plugins/questions.md#terminal-questions)).
  - Linked as Claude Code plugin hooks, on while the plugin is enabled and hooks are not disabled.
- [plugins/cedarloom/hooks/guard](../plugins/cedarloom/hooks/guard/guard.mts): refuses merges outside the merge path, releases, admin operations and token commands of `gh`, and the same requests of `curl`, `wget` and HTTPie to GitHub's API, in every session and subagent, with one judge per host CLI and one for the HTTP clients; fails closed on its own error and when its config cannot load ([plugins](plugins/github.md#guard)).
  - Linked as a Claude Code plugin hook, on while the plugin is enabled and hooks are not disabled.
- [packages/providers/src/session/plain.mts](../packages/providers/src/session/plain.mts): the plain session provider, which runs headless `claude -p`, `codex exec`, `agy -p`, `opencode run` or `copilot -p` workers in git worktrees ([Session providers](providers/session.md)). Its subcommands are in [start.mts](../packages/providers/src/session/start.mts), [status.mts](../packages/providers/src/session/status.mts) and [cleanup.mts](../packages/providers/src/session/cleanup.mts), and a job's own process in [runner.mts](../packages/providers/src/session/runner.mts). Beside it, the session providers and the watcher share [process.mts](../packages/providers/src/session/process.mts) (job records), [process-group.mts](../packages/shared/src/process-group.mts) (a worker's process group), [containers.mts](../packages/providers/src/session/containers.mts) (a job's containers and images), [worker-files.mts](../packages/providers/src/session/worker-files.mts) (the brief, result and excluded files in a worktree) and [worker.mts](../packages/providers/src/session/worker.mts) (what sets up a worker whichever tool hosts it).
- [packages/providers/src/session/terminal.mts](../packages/providers/src/session/terminal.mts): the terminal provider, which runs interactive `claude`, `codex` or `agy` workers in new terminal windows, on the plain provider's worktree setup.
  - Not linked; a caller runs it with `node`.
- [.github/scripts/token-budget.mjs](../.github/scripts/token-budget.mjs): runs `@cedarloom/skills`'s `token-budget.mts` to measure tokens and check budgets.
  - Also writes a pull request's token change into the summary of the `static` CI job ([Development](development.md#token-budget)).
- `CHANGELOG.md`: the changelog of the plugin and the command (Releases `v*`), and `plugins/cedarloom/CHANGELOG.md` the plugin's up to 0.13.0, see [Releasing](releasing.md).
  - Not linked.
