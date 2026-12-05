# Stack

This page lists the tools CedarLoom works with and where each part of the plugins lives in this repository. It is for readers who want to know how CedarLoom is built.

CedarLoom ships as plugins for Claude Code and Codex: [workflow](../plugins/cl-workflow), [repo](../plugins/cl-repo), [orchestration](../plugins/cl-orchestration) and [skills](../plugins/cl-skills); the [cedarloom](../plugins/cedarloom) bundle installs the first three together, and workflow depends on skills. Install steps: [README](../README.md#install).

## Components

| Component | Scope | Purpose |
|---|---|---|
| [Dev Containers](https://code.visualstudio.com/docs/devcontainers/devcontainer-cli) | tooling on host, configuration per repo | project commands run in the container, whose configuration `setup` writes |
| [Ponytail](../README.md#recommended-add-on-ponytail) | recommended add-on, separate plugin | implementation simplicity |
| [workflow](../plugins/cl-workflow/skills/workflow/SKILL.md) | global, Claude + Codex | task kind (software change, docs pass, research) and depth (quick, standard, deep), pre-push correctness review, security review for risky changes; uses installed skills that match a step |

## Contents

Each path with what it holds and how it reaches a session.

- [.claude-plugin/marketplace.json](../.claude-plugin/marketplace.json): the marketplace, read by Claude Code and Codex.
  - Linked as `$HOME/.claude/plugins/`, `$HOME/.codex/plugins/`.
- [plugins/cl-repo/rules/project.md](../plugins/cl-repo/rules/project.md): repository rules (standard level and up).
  - Linked as the CedarLoom block `setup` writes.
- [plugins/cl-orchestration/rules/worker.md](../plugins/cl-orchestration/rules/worker.md): conduct rules for the workers a project bot starts.
  - Linked as text in every worker spec and subagent brief of `coordinate`; no setup installs it as a rule file.
- [plugins/cl-skills/rules/global.md](../plugins/cl-skills/rules/global.md): the working rules for every session ([plugins](plugins.md#working-rules)).
  - Linked as context the cl-skills hook adds at session start, in Claude Code and Codex; no setup installs it as a rule file.
- `plugins/*/skills/<name>`: the skills, described in [Skills](skills.md).
  - Linked as plugin skills `cl-workflow:<name>`, `cl-repo:<name>`, `cl-orchestration:<name>` and `cl-skills:<name>`.
- [plugins/cl-workflow/agents](../plugins/cl-workflow/agents): the phase agents, each with its effort and tools. The workflow starts them at standard and deep (plan, implement, test, review) and per item when research runs items in parallel; the workflow skill passes the model in the call.
  - Linked as Claude Code plugin agents `cl-workflow:<role>`; Codex uses general subagents.
- [plugins/cl-workflow/hooks/ask](../plugins/cl-workflow/hooks/ask/ask.mjs): refuses the question tool and plan mode while `/cl-workflow:away` or the plugin option `mode` has the session away, and sets that state ([plugins](plugins.md#terminal-questions)).
  - Linked as Claude Code plugin hooks, on while the plugin is enabled and hooks are not disabled.
- [plugins/cl-workflow/hooks/role-guard](../plugins/cl-workflow/hooks/role-guard/role-guard.mts): denies merge, release, default-branch push, repository settings, account and config commands in every session and subagent; the project bot lands pull requests through `merge.mjs` ([plugins](plugins.md#role-guard)).
  - Linked as a Claude Code plugin hook, on while the plugin is enabled and hooks are not disabled; the bot roles add their own rules ([plugins](plugins.md#bot-roles)).
- [plugins/cl-orchestration/adapter/plain.mts](../plugins/cl-orchestration/adapter/plain.mts): the plain runtime adapter, which runs headless `claude -p` workers in git worktrees ([Runtime adapters](runtime-adapters.md)).
  - Not linked; a caller runs it with `node`.
- [plugins/cl-repo/skills/debloat/token-budget.mjs](../plugins/cl-repo/skills/debloat/token-budget.mjs): measures tokens and checks a cut plan for `debloat`.
  - Also runs the `token-budget` CI job ([Development](development.md#workflows)).
- `plugins/*/CHANGELOG.md`: each plugin's changelog (Releases `cedarloom-v*`), see [Releasing](releasing.md).
  - Not linked.
