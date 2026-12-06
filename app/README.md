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

The CedarLoom app shows the workflows of the [cl-workflow plugin](https://cedarloom.github.io/cedarloom/) in your project in your browser: the steps [Claude Code](https://code.claude.com/docs/en/overview) (Anthropic's coding assistant) takes for a task, such as plan, build, test and review. It is for people who use that plugin and want a workflow of their own, for example one without the security review step.

## Install

You need Git and Node.js 22 (22.18 or later) or 24.3 or later. The app runs with `npx`, which fetches it from npm.

If Claude Code does not have the cl-workflow plugin yet, type these lines into the Claude Code prompt, not into your terminal:

```text
/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cl-workflow@cedarloom
```

`/plugin install` opens a panel: pick a scope there, such as the project, and the plugin installs.

## First run

In your terminal, go to the folder of your project (a Git repository) and start the web UI:

```bash
npx @cedarloom/app
```

It opens a page on your computer with the project's checks, its runs and its workflows, and runs until you press Ctrl+C. For the short name `cedarloom-app`, install it once with `npm i -g @cedarloom/app`.

The [Getting started guide](https://cedarloom.github.io/app/getting-started) walks through the checks and the views. The `cedarloom` command line, which copies, edits and switches off workflows and undoes runs, has its own [README](https://github.com/CedarLoom/cedarloom/tree/main/cli).

## More

- Install and the web UI: [cedarloom.github.io/app](https://cedarloom.github.io/app/)
- Development: [AGENTS.md](AGENTS.md) lists the commands and rules
- Licenses: [REUSE.toml](REUSE.toml)
