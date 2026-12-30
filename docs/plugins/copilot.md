# GitHub Copilot CLI

This page of [the plugin](index.md) states how CedarLoom runs in [GitHub Copilot CLI](https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli): the install, what loads, and what no recorded run has shown yet. The comparison with the other agents: [Agents](index.md#agents).

Copilot support is experimental: it is built from GitHub's documentation and has not run in a live Copilot session ([What only a real run proves](#what-only-a-real-run-proves)).

## Install

You need Copilot CLI 1.0.119 or later, which runs a plugin's hooks in a folder you have not trusted too ([changelog](https://github.com/github/copilot-cli/blob/main/changelog.md#10119---2026-12-02)), and the Node.js version of the [README](../../README.md#requirements). Linux and macOS; Windows is untested.

[`cedarloom setup`](../cli/setup.md) installs both plugins where Copilot CLI is among your agents. By hand: [Install without the command](../install.md#copilot-cli). The second plugin holds skills such as `/refine`.

Copilot reads `.github/plugin/marketplace.json` of the generated branch, which names the Copilot build in `plugins/copilot` and the skills in `plugins/cedarloom-skills` ([plugin reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference)). The `cedarloom` command moves the install to each new release ([cedarloom update](../cli/update.md)).

## What loads

- **Manifest.** `plugin.json` at the plugin root names `skills/`, `copilot/agents/` and `copilot/hooks.json`. `agent-files.mjs` writes it, the agents and the hooks from the shared sources and `packages/hosts/src/copilot.mts`.
- **Hooks.** Copilot starts each hook through `hooks/copilot.mts`, which maps Copilot's [hook input](https://docs.github.com/en/copilot/reference/hooks-reference) to the shape the scripts read and maps the answer back. A refusal becomes `permissionDecision` `deny` with its reason. A call the scripts let through gets no answer, so Copilot's own approval still applies.
- **Mishap line.** The skills plugin's manifest names the Agent Plugins schema, so Copilot reads its hook from `com.github.copilot/hooks/hooks.json` ([plugin reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#components)). It adds the [mishap line](rules.md#mishap-log) at the start of a session, not of a resumed one.
- **A failed hook.** A tool hook that fails, or gives no answer within 25 seconds, refuses the call with the cause. A start hook that fails tells the session that it runs without it.
- **Guard.** It judges the calls of `bash`, `powershell`, `create`, `edit`, `str_replace_editor` and `apply_patch`, and those of [MCP tools](guard.md#mcp-tools), whose names have a hyphen. Copilot documents the path of a file call but not the names of its text fields, so `create`, `edit` and `str_replace_editor` may not change a host's settings file at all ([Guard](github.md#guard)).
- **Running shells and subagents.** The guard refuses `write_bash` and `write_powershell`: they type into a running program, which it cannot see. Give the whole command, with its input, to a new `bash` or `powershell` call. `stop_bash`, `stop_powershell`, `task` and `write_agent` reach the guard and pass: they only end a shell or start or message a subagent, whose own calls the guard judges. The shell, file and agent tools that only read (`view`, `list_bash`, `read_bash`, `list_powershell`, `read_powershell`, `list_agents`, `read_agent`) run no hook. The list follows Copilot's [tool reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#tool-availability-values).
- **The shell's folder.** Copilot's shell keeps its folder from one call to the next, and the hook input names only the session's. A command that starts with `cd <absolute folder> &&` names its folder. In any other command, the guard reads a relative path as one that may lead to a file it guards, so it refuses a write of a `config.json` or a `cd` to a folder named `cedarloom` or `flows`. A bare name a `git push` gives counts as a tag, unless the session's repository has a branch of that name or the command makes it in the push's own folder and `&&` joins the two. The refusal says to start the command with that `cd`. A `cd` into the installed plugin or a folder only the owner writes is refused in every form.
- **`gh copilot`.** The guard judges it as `copilot`.
- **Away mode.** While away, `ask_user` is refused. Copilot has no prompt-expansion hook, so the away skill runs the away script.
- **Agents.** `cedarloom-<agent>` with the default model of its role, and its tools as Copilot's [tool aliases](https://docs.github.com/en/copilot/reference/custom-agents-configuration#tool-aliases).

## Workers

A worker on Copilot is experimental too, and runs in the `plain` and `terminal` session providers ([Session providers](../providers/session.md#the-plain-provider)). It runs `copilot -p` ([programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)). It does not start where the branch or the main checkout holds hooks, settings, MCP servers, language servers or extensions Copilot would load, or a custom agent in `.github/agents` or `.claude/agents` that declares MCP servers or hooks. Copilot has no command that prints its usage, so its room reads as unknown, and the [bench](bench.md) refuses a run on it.

## What only a real run proves

- The hook input: field names, the arguments of each tool, and that a matcher takes the tool names above.
- That Copilot sets `PLUGIN_ROOT` for each hook and loads the agents and skills the manifest names.
- The plugin commands of `cedarloom update`: that `copilot plugin marketplace remove cedarloom --force` also uninstalls the plugin, that `marketplace add` and `install` then bring the pinned release, and that they read no repository settings in the private folder they run in ([cedarloom update](../cli/update.md)).
- That the marketplace command picks `.github/plugin/marketplace.json` over the Claude Code file beside it.
- The worker's options together, its JSON events, and the event of a usage limit.
- That the models of the [grade table](index.md#model-map) are offered on your plan.
