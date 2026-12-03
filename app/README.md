<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CedarLoom/cedarloom/main/brand/cedarloom-dark.svg">
    <img src="https://raw.githubusercontent.com/CedarLoom/cedarloom/main/brand/cedarloom-light.svg" alt="CedarLoom" width="400">
  </picture>
</p>

# CedarLoom app

[![Sponsor](https://img.shields.io/badge/Sponsor-eikelandin-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/eikelandin)
[![Checks](https://github.com/CedarLoom/app/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/CedarLoom/app/actions/workflows/checks.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](REUSE.toml)

The CedarLoom app lets you see and change the workflows of the [cl-workflow plugin](https://cedarloom.github.io/cedarloom/) in your project: the steps [Claude Code](https://code.claude.com/docs/en/overview) (Anthropic's coding assistant) takes for a task, such as plan, build, test and review. It is for people who use that plugin and want a workflow of their own, for example one without the security review step.

## Install

You need Git and Node.js 22 (22.18 or later) or 24.3 or later. The commands run with `npx`, which fetches them from npm.

If Claude Code does not have the cl-workflow plugin yet, type these lines into the Claude Code prompt, not into your terminal:

```text
/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cl-workflow@cedarloom
```

`/plugin install` opens a panel: pick a scope there, such as the project, and the plugin installs.

## First run

In your terminal, go to the folder of your project (a Git repository) and check that everything is in place, then open the web UI:

```bash
npx @cedarloom/cli doctor   # checks the project
npx @cedarloom/app          # starts the web UI
```

Each line of `doctor` says `pass`, `warn`, `fail` or `skipped`. After the lines, `doctor` prints notes, such as what to fix after a `warn` or `fail`. When all lines pass, you are ready. The web UI opens a page on your computer and runs until you press Ctrl+C.

For the short names `cedarloom`, `cloom` and `cedarloom-app`, install them once with `npm i -g @cedarloom/cli @cedarloom/app`. The commands below use them.

## What happens next

A command that changes files never changes them at once. It first prints a plan: the files it would create, replace or delete. You run the same command again with `--yes` to apply it. One exception: before its plan, a command that changes the project settles a step that a crashed run left half done, to the state the run's journal records, also without `--yes`. Each applied plan is saved as a run, which you can undo.

| Goal                                           | Command                                       |
| ---------------------------------------------- | --------------------------------------------- |
| See the workflows the plugin comes with        | `cedarloom workflows list`                    |
| Copy the `full` workflow under a name you pick | `cedarloom workflows new careful --from full` |
| See the runs, each with its id                 | `cedarloom runs list`                         |
| Undo a run                                     | `cedarloom undo <run id>`                     |

Your copy becomes a skill of the project: you start it in Claude Code with `/careful`.

The [Getting started guide](https://cedarloom.github.io/app/getting-started) walks through each step with its output.

## More

- Install and commands: [cedarloom.github.io/app](https://cedarloom.github.io/app/)
- Development: [AGENTS.md](AGENTS.md) lists the commands and rules
- Licenses: [REUSE.toml](REUSE.toml)
