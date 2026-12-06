# Stack

This page lists the tools CedarLoom works with and where each part of the plugins lives in this repository. It is for readers who want to know how CedarLoom is built.

CedarLoom ships as plugins for Claude Code and Codex: [workflow](../plugins/cl-workflow), [repo](../plugins/cl-repo), [orchestration](../plugins/cl-orchestration) and [rules](../plugins/cl-rules); the [cedarloom](../plugins/cedarloom) bundle installs the first three together, with rules, which workflow depends on. [cl-monitor](../plugins/cl-monitor) and the runtime adapters [cl-orca](../plugins/cl-orca), [cl-t3code](../plugins/cl-t3code) and [cl-herdr](../plugins/cl-herdr) are opt-in; the bundle leaves them out. The [`cedarloom` command](../cli/README.md) is an npm package. Install steps: [README](../README.md#install).

## Components

| Component | Scope | Purpose |
|---|---|---|
| [Dev Containers](https://code.visualstudio.com/docs/devcontainers/devcontainer-cli) | tooling on host, configuration per repo | project commands run in the container, whose configuration `setup` writes |
| [Ponytail](../README.md#recommended-add-on-ponytail) | recommended add-on, separate plugin | implementation simplicity |
| [workflow](../plugins/cl-workflow/skills/workflow/SKILL.md) | global, Claude + Codex | task kind (software change, docs pass, research) and risk class (routine, elevated, critical), one review and fix before the pull request, security review for critical changes |

## Contents

Each path with what it holds and how it reaches a session.

- [.claude-plugin/marketplace.json](../.claude-plugin/marketplace.json): the marketplace, read by Claude Code and Codex.
  - Linked as `$HOME/.claude/plugins/`, `$HOME/.codex/plugins/`.
- [plugins/cl-repo/rules/project.md](../plugins/cl-repo/rules/project.md): lines that point at the sections of a project's `AGENTS.md`.
  - Offered by `setup` for the project's `AGENTS.md`, each line alone; no hook loads it.
- [plugins/cl-orchestration/rules/worker.md](../plugins/cl-orchestration/rules/worker.md): the brief template of the workers the coordinator starts.
  - Linked as text in every worker spec and subagent brief of `coordinate`; no setup installs it as a rule file.
- [plugins/cl-rules/rules/global.md](../plugins/cl-rules/rules/global.md): the working rules for every session ([plugins](plugins.md#working-rules)).
  - Linked as context the cl-rules hook adds at session start, in Claude Code and Codex; no setup installs it as a rule file.
- `plugins/*/skills/<name>`: the skills, described in [Skills](skills.md).
  - Linked as plugin skills `cl-workflow:<name>`, `cl-repo:<name>` and `cl-orchestration:<name>`.
- [plugins/cl-workflow/agents](../plugins/cl-workflow/agents): the workflow's subagents (review, recheck, verify, gather, research), each with its role's model and effort and its tools. The workflow starts the reviewer and the rechecker for each change, the verifier in the critical flow, and one research agent per item when research runs items in parallel.
  - Linked as Claude Code plugin agents `cl-workflow:<role>`; Codex uses general subagents.
- [plugins/cl-workflow/hooks/ask](../plugins/cl-workflow/hooks/ask/ask.mjs): refuses the question tool and plan mode while `/cl-workflow:away` or the plugin option `mode` has the session away, and sets that state ([plugins](plugins.md#terminal-questions)).
  - Linked as Claude Code plugin hooks, on while the plugin is enabled and hooks are not disabled.
- [plugins/cl-workflow/hooks/github-guard](../plugins/cl-workflow/hooks/github-guard/github-guard.mts): refuses `gh` merges outside the merge path, releases, GitHub admin operations and gh token commands in every session and subagent, and fails open ([plugins](plugins.md#github-guard)).
  - Linked as a Claude Code plugin hook, on while the plugin is enabled and hooks are not disabled.
- [plugins/cl-orchestration/adapter/plain.mts](../plugins/cl-orchestration/adapter/plain.mts): the plain runtime adapter, which runs headless `claude -p` workers in git worktrees ([Runtime adapters](runtime-adapters.md)).
- [plugins/cl-orchestration/adapter/terminal.mts](../plugins/cl-orchestration/adapter/terminal.mts): the terminal runtime, which runs interactive `claude` workers in new terminal windows, on the plain adapter's worktree setup.
  - Not linked; a caller runs it with `node`.
- [plugins/cl-repo/skills/debloat/token-budget.mjs](../plugins/cl-repo/skills/debloat/token-budget.mjs): measures tokens and checks a cut plan for `debloat`.
  - Also runs the `token-budget` CI job ([Development](development.md#workflows)).
- `CHANGELOG.md`: the changelog of all plugins (Releases `cedarloom-v*`), and `plugins/*/CHANGELOG.md` each plugin's up to 0.13.0, see [Releasing](releasing.md).
  - Not linked.
