# Install without the command

[`cedarloom setup`](cli/setup.md) installs CedarLoom in Claude Code, Codex, Antigravity and Copilot CLI. This page installs the plugin by hand, for use in a chat without the `cedarloom` command. The watcher and the app need the command.

There are two plugins: `cedarloom`, and `cedarloom-skills` with the skills its flows use. `stable` is the generated branch that moves to each release. The versions you need: [Requirements](../README.md#requirements). Start your agent again after the install, then type its [`workflow` command](https://cedarloom.github.io/cedarloom/guides/use-another-agent#step-2-learn-how-to-call-a-skill) with a change. Later: [update](cli/update.md#update-without-the-command) and [uninstall](cli/uninstall.md#uninstall-without-the-command) without the command.

## Claude Code

```sh
claude plugin marketplace add CedarLoom/cedarloom#stable
claude plugin install cedarloom@cedarloom
```

The second line installs `cedarloom-skills` too. `claude plugin list` then shows both with the status `enabled`.

Or type these lines in a session, one at a time. When the install asks for a scope, "user" turns the plugin on in every project on this computer:

```text
/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cedarloom@cedarloom
/reload-plugins
```

## Codex

```sh
codex plugin marketplace add CedarLoom/cedarloom@stable
codex plugin add cedarloom@cedarloom
codex plugin add cedarloom-skills@cedarloom
```

Then type `/hooks` in Codex and trust the hooks of CedarLoom, again after each update of the plugin. Until you do, do not count on the guard: Codex can run commands and file edits without it, or refuse each one with `PreToolUse hook failed`. Codex takes no review agents from a plugin: only the `cedarloom` command puts them in Codex's own folder.

## Antigravity

The same commands again update the installed copy:

```sh
repo=https://github.com/CedarLoom/cedarloom
agy plugin install "$repo/tree/stable/plugins/antigravity"
agy plugin install "$repo/tree/stable/plugins/cedarloom-skills"
```

## Copilot CLI

Support is [experimental](plugins/copilot.md). Run the commands in your home folder, as Copilot also reads the settings of the repository it runs in:

```sh
cd ~
copilot plugin marketplace add CedarLoom/cedarloom#stable
copilot plugin install cedarloom@cedarloom
copilot plugin install cedarloom-skills@cedarloom
```

## OpenCode

OpenCode loads the plugin from a clone, with or without the command: [its steps](https://cedarloom.github.io/cedarloom/guides/use-another-agent#opencode).
