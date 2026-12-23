# 0002: An agent-neutral core with runtime adapters

Superseded by [0009](0009-providers-by-capability.md).

## Context

CedarLoom serves four agents: Claude Code, Codex, Antigravity and OpenCode. Their hook events, tool names, commands and agent formats differ ([Agents](../plugins/index.md#agents)). Workers can run in several runtimes: headless, in a terminal window, or in an app such as Orca.

The rules, the workflow and the watcher are the same work on every agent and runtime. Code or text that names one agent or runtime ties that part to it.

## Decision

The rules, skills, agents and hooks name no agent and no runtime. Two thin layers hold the differences.

- **Agents.** The rules, skills, agents and hook scripts are the same on every agent. Each agent's differences live in its agent notes, `packages/hosts/src/agent/<agent>-notes.md`, which the skill that needs them reads. The Claude Code files are the source; `agent-files.mjs` writes the other agents' files from them. The `Agent-neutral text` check fails on an agent's command prefix, tool or built-in command in the rules, skills, agents or hooks.
- **Runtimes.** A runtime adapter is one command with `start`, `status`, `stop` and `cleanup`, and `continue` where it reports a `limit` end, each printing one JSON object ([Session providers](../providers/session.md)). The watcher reaches every runtime through [packages/providers/src/session/run.mts](../../packages/providers/src/session/run.mts). The rest of the plugin runs no adapter itself; it imports only shared helpers of `worker.mts` beside it.

## Consequences

- A new agent needs agent notes, generated agent files and a run of the session features ([Supported agents](../stack.md#supported-agents)). The config loader's `AGENTS` list must name it, and the watcher's agent lists must name it to run its workers and read its usage.
- A new runtime needs one adapter that keeps the contract. A built-in adapter also joins `PROVIDERS` in `packages/contracts/src/session.mts`, so the user config's `session` key can name it; the key can instead name `<extension id>/<provider>`, a session provider declared by an approved extension ([0011](0011-extensions.md)).
- A feature an agent cannot support shows as "no" or "partial" in the agents table and in its agent notes. The rules, skills and hooks do not branch on the agent.
- A skill refers to "your agent notes" and names the command that prints them instead of a command, tool or prefix.
- Every adapter keeps to the contract's surface, even where its runtime offers more.

## Rejected options

- **One plugin per agent.** Each copy of the rules and the workflow would drift from the others.
- **Branches on the agent inside the core.** Every script and skill would grow a case per agent, and each new agent would touch all of them.
- **One runtime built in.** Tying workers to one app would make that app a requirement, against [0001](0001-plugin-and-cli-only.md).
- **Adapters as libraries the watcher imports.** A command with JSON output lets an adapter live outside the plugin, in any language, and keeps a broken adapter's crash out of the watcher.
