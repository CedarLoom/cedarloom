# Claude Code settings

This page of [the plugin](index.md) states how to switch CedarLoom off per project, and Code Mode.

## Switch off per project

Every switch except the features and one environment variable is a Claude Code setting: in `.claude/settings.json` it holds for everyone in the project, in `.claude/settings.local.json` for you alone, and managed settings override both ([Settings files](https://code.claude.com/docs/en/settings)). A rule denied at one level cannot be allowed at another ([Permissions](https://code.claude.com/docs/en/permissions)).

- A feature: `features.rules`, `features.guard`, `features.away`, `features.scores`, `features.judge` and `features.bench` in the user or local config, `features.kaizen` in the user config ([Features](index.md#features)); the project config only turns a feature on. The monitor: `monitor.scripts`, `monitor.mishaps`, `monitor.analyze`, `monitor.context` and `monitor.issues` in the user config.
- The plugin: `"cedarloom@cedarloom": false` under `enabledPlugins` removes all skills, agents and hooks of CedarLoom in the project ([`enabledPlugins`](https://code.claude.com/docs/en/settings-reference)).
- A copy loaded with `--plugin-dir` has its own key, `cedarloom@inline`, which the `@cedarloom` key does not reach. With only `"cedarloom@inline": false` the installed copy loads instead; set both keys to `false` to remove the plugin ([CLI reference](https://code.claude.com/docs/en/plugins/cli-reference)).
- A skill the model can call on its own, `workflow` and the model-invocable skills ([Skills](../skills.md)): `Skill(cedarloom:workflow)` blocks `workflow` by its plugin name, `Skill(skill:workflow)` by any of its names ([Restrict Claude's skill access](https://code.claude.com/docs/en/skills)), and the same forms block the others.
- The user-only skills, such as `away`, set `disable-model-invocation: true`: the model cannot call them through the Skill tool, but typing the slash command still starts each, and a `Skill` deny rule does not stop that. Switch them off with `enabledPlugins`, or `away` with `features.away`.
- One agent: `Agent(cedarloom:<agent>)`, with the agents `recheck`, `research`, `review` and `verify` ([Subagents](https://code.claude.com/docs/en/sub-agents)). A denied call comes back to the model as a tool error naming the rule; a headless run does not list it in `permission_denials`.

## Code Mode (optional)

[Code Mode](https://code.claude.com/docs/en/code-mode) is an experimental, default-off Claude Code feature in which Claude writes JavaScript that makes several tool calls in one step; it may change or be removed in any release.

- It needs Claude Code at the [minimum version](../../README.md#requirements) on the native build, an interactive terminal session and a supported model; its [requirements](https://code.claude.com/docs/en/code-mode#requirements) list the models and the settings that block it.
- Turn it on: set `"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE": "1"` in the `env` block of `$HOME/.claude/settings.json`; Claude Code ignores it in a project's settings. A Code Mode session resumes only with it on.
- The hooks of the plugin keep working: each tool call the code makes still reaches the `PreToolUse` hooks, and a hook that fails or times out refuses that call.
