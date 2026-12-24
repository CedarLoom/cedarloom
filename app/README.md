<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CedarLoom/brand/v1.0.0/cedarloom-dark.svg">
    <img src="https://raw.githubusercontent.com/CedarLoom/brand/v1.0.0/cedarloom-light.svg" alt="CedarLoom" width="400">
  </picture>
</p>

# CedarLoom app

[![Sponsor](https://img.shields.io/badge/Sponsor-eikelandin-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/eikelandin)
[![Checks](https://github.com/CedarLoom/cedarloom/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/CedarLoom/cedarloom/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](../REUSE.toml)

The CedarLoom app shows your project and CedarLoom's watcher in your browser: the checks, the history of what was done, and every issue from ready to merged. The app belongs to CedarLoom, the [cedarloom plugin](https://cedarloom.github.io/cedarloom/) for Claude Code, Codex, Antigravity, OpenCode and Copilot CLI, releases with it at one version, and works without it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/board-dark.png">
  <img src="docs/screenshots/board-light.png" alt="The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges." width="640">
</picture>

Follow every issue from ready to merged across your repositories.

## Install

You need Git and Node.js 26 or later. Run it in any folder; it shows your project and the watcher:

```bash
npx @cedarloom/app
```

It opens a page on your computer and runs until you press Ctrl+C. For the short name `cedarloom-app`, install it once with `npm i -g @cedarloom/app`.

Every view reads the output of the [`cedarloom` command](https://cedarloom.github.io/cedarloom/cli) at the app's own version, which `cedarloom capabilities --json` prints (`cedarloom update` brings both to one version, and the app's Update CedarLoom button runs it and restarts the app at that version), and Projects and the Shortcuts tab of Settings also read `gh`; without them, those views say how to install the command.

Pull requests lists your open pull requests, those that need you first; each opens a page with what it waits for, its workers, checks, reviews, timeline and cost, from `cedarloom pr`.

Tasks filters by who created a task, its status, model and period, and under More filters by who built it, the work done, its problem, agent, risk, priority and flow; the tiles, trends and list follow, and the address keeps the choice. `cedarloom tasks` takes the same filters as options.

## More

- [Getting started](https://cedarloom.github.io/cedarloom/app/getting-started): the first run and where the app keeps its state
- [Web UI](https://cedarloom.github.io/cedarloom/app/web-ui): each view, in the order of the app's navigation, with its screenshot
- Development: [AGENTS.md](AGENTS.md) lists the commands and rules, with area guides in [docs/agents](docs/agents)
- Licenses: [REUSE.toml](../REUSE.toml)

## Acknowledgements

- [ccusage](https://github.com/ccusage/ccusage): `cedarloom report` and `cedarloom tasks` take the cost of sessions from it, so CedarLoom keeps no price table.

Full list: [Acknowledgements on the CedarLoom site](https://cedarloom.github.io/#acknowledgements).
