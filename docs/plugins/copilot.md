# GitHub Copilot CLI

This page of [the plugin](index.md) states how CedarLoom runs in [GitHub Copilot CLI](https://docs.github.com/en/copilot/concepts/agents/about-copilot-cli): the install, what loads, and what a real run has shown. The comparison with the other agents: [Agents](index.md#agents).

Copilot support is experimental: it has run on the real program with a model of fixed answers, and no real model has built a ticket on it yet ([What a real run has shown](#what-a-real-run-has-shown)).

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
- **Workflows.** The guard refuses Copilot CLI's workflow tool, but for its lists and its guide, and `copilot workflow run` (`copilot-workflow`). A worker starts without the tool.
- **The shell's folder.** Each `bash` call starts a new shell in the session's folder, which the hook input names. A call that names a shell (`shellId`) starts where that shell was made, and where a `powershell` call starts has not been tried, so the guard takes the folder of both as unknown. There, a command that starts with `cd <absolute folder> &&` names its folder. In any other one, the guard reads a relative path as one that may lead to a file it guards, so it refuses a write of a `config.json` or a `cd` to a folder named `cedarloom` or `flows`. A bare name a `git push` gives counts as a tag, unless the session's repository has a branch of that name or the command makes it in the push's own folder and `&&` joins the two. The refusal says to start the command with that `cd`. A `cd` into the installed plugin or a folder only the owner writes is refused in every form.
- **`gh copilot`.** The guard judges it as `copilot`.
- **Away mode.** While away, `ask_user` is refused. Copilot has no prompt-expansion hook, so the away skill runs the away script.
- **Agents.** `cedarloom:cedarloom-<agent>` with the default model of its role, and its tools as Copilot's [tool aliases](https://docs.github.com/en/copilot/reference/custom-agents-configuration#tool-aliases).

## Workers

A worker on Copilot is experimental too, and runs in the `plain` and `terminal` session providers ([Session providers](../providers/session.md#the-plain-provider)). It runs `copilot -p` ([programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference)). It does not start where the branch or the main checkout holds hooks, settings, MCP servers, language servers or extensions Copilot would load, or a custom agent in `.github/agents` or `.claude/agents` that declares MCP servers or hooks. Copilot has no command that prints its usage, so its room reads as unknown, and the [bench](bench.md) refuses a run on it.

A worker starts without `GH_TOKEN` and `GITHUB_TOKEN`, which Copilot would take over the sign-in `copilot login` stored ([authentication](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli)). To sign Copilot in by a variable, set `COPILOT_GITHUB_TOKEN`. The worker's own `gh` gets neither token too, so sign it in with `gh auth login`.

## What a real run has shown

`node .github/scripts/live-agents.mjs copilot` runs a worker on the real Copilot CLI, at a pinned version, against a server on this machine that plays the model with fixed answers. [What a real run has shown](index.md#what-a-real-run-has-shown) names the version. CI runs it [by hand](../development.md#live-providers).

- **Proven there:** the install commands of both plugins on a release build; the hooks at the start of a session and of a subagent and before a tool call, with the plugin's folder in `PLUGIN_ROOT`; the plugin's agents; an `auto` worker of the plain session provider on a model endpoint of your own, which writes and commits a file; the guard's refusal of a call in the session and of one in a subagent; a worker without the workflow tool; the end at a usage limit; the session ID, the messages and the transcript as CedarLoom reads them.
- **Not proven:** that a real model builds a ticket, so Copilot support stays experimental; a GitHub sign-in, the usage limit of a subscription, and that your plan offers the models of the [grade table](index.md#model-map); the calls of `edit`, `str_replace_editor`, `apply_patch`, `powershell`, `ask_user` and MCP tools; an interactive session and its slash commands; the terminal session provider; the removal of the old marketplace by [`cedarloom update`](../cli/update.md); versions other than the pinned one.
