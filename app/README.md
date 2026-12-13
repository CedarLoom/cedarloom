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

The CedarLoom app shows the checks of your project and the runs recorded for it in your browser. A run is a recorded change of files in the project, such as below `.claude/`, which the app can undo. The app belongs to CedarLoom, the [cedarloom plugin](https://cedarloom.github.io/cedarloom/) for [Claude Code](https://code.claude.com/docs/en/overview) (Anthropic's coding assistant), and works without it.

## Screenshots

The screenshots show invented sample data and follow the light or dark theme of your system.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/board-dark.png">
  <img src="site/static/img/screenshots/board-light.png" alt="The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/overview-dark.png">
  <img src="site/static/img/screenshots/overview-light.png" alt="The Overview: the watcher's health, its work in progress and the open pull requests with their checks and merge state." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/tasks-dark.png">
  <img src="site/static/img/screenshots/tasks-light.png" alt="Tasks: finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/task-dark.png">
  <img src="site/static/img/screenshots/task-light.png" alt="One task opened on its timeline: build, review, a fix after red CI, CI again and merge." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/cost-dark.png">
  <img src="site/static/img/screenshots/cost-light.png" alt="Cost: tokens per merged change per day and host over the last 7 days." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/flow-dark.png">
  <img src="site/static/img/screenshots/flow-light.png" alt="Flow: median hours from claim to merge, your touches per merged change, and pull requests and jobs per day." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/bench-dark.png">
  <img src="site/static/img/screenshots/bench-light.png" alt="Bench: the configurations with the highest pass rate and the fewest tokens, plotted cost against quality." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/runs-dark.png">
  <img src="site/static/img/screenshots/runs-light.png" alt="Runs: the recorded runs of the project, one undone and one failed." width="640">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/static/img/screenshots/run-dark.png">
  <img src="site/static/img/screenshots/run-light.png" alt="One run: its steps and the diff of each changed file, above the plan of its undo." width="640">
</picture>

## Install

You need Git and Node.js 26 or later. The app runs with `npx`, which fetches it from npm. For the short name `cedarloom-app`, install it once with `npm i -g @cedarloom/app`.

## First run

In your terminal, go to the folder of your project (a Git repository) and start the web UI:

```bash
npx @cedarloom/app
```

It opens a page on your computer with the project's checks and its runs, and runs until you press Ctrl+C.

The [Getting started guide](https://cedarloom.github.io/app/getting-started) walks through the checks and the views.

## CedarLoom on this machine

Where the [`cedarloom` command](https://github.com/CedarLoom/cedarloom/tree/main/cli) (0.30.0 or later) and `gh` are installed, ten more views read their output:

- Filter: under the navigation, the organizations and repositories that Overview, Board, Queue, Tasks, Cost, Flow and Owner steps show (Cost and Flow through `cedarloom measures --repo` or `--owner`), with the items of each in the current view. A note says what the counts cover while it is on; the choice stays in the address and is the default of the next visit.
- Config: each host's config against CedarLoom's suggestions (`cedarloom config compare`), each fix ready to copy. The app writes no config file.
- Agents: the model, host, effort and config layer of each role, and each scheduled run with its state, time and merge count (`cedarloom config show --json`).
- Overview: the watcher's health, its work in progress, your open and merged pull requests, held and next starts (`cedarloom overview --json`), read again every minute.
- Board: one board across the watched repositories (`cedarloom overview --json`, `queue --json` and `todo --json`): Ready in start order with each issue's `cl:p` rank, size and how many issues it unblocks, blocked issues below with their blockers; In progress with each job's age; Review with checks, follow-ups and why a pull request waits on you; Done with the merges since the overview's period. A line shows the workers against their cap, the next start and the count of owner steps, which leads to Owner steps. The board reads the overview and the queue again every minute.
- Queue: what starts next from every source, in start order (`cedarloom queue --json`). To top and To bottom move an entry of your local queue with `cedarloom queue move`.
- Owner steps: the steps only you can take (`cedarloom todo --json`), each with its command or page, and `cedarloom todo --script <file>` ready to copy.
- Setup: the checks of the plugin, gh, the accounts, free disk, the machine config, the rulesets and the watcher (`cedarloom doctor --json`).
- Tasks: the watcher's finished and running tasks (`cedarloom tasks --json`) with score, outcome, time to merge, rounds and tokens, sorted and filtered by model and period, and by repository with the Filter. A task opens its phases with their time and tokens and links its issue and pull request. Charts show the score, first-time green rate and tokens per merged change per week. The view reads the command once when it opens and works on that read.
- Cost: tokens per merged change over the last 7, 30 or 90 days, per day or week (`cedarloom measures --json`, 0.31.0 or later): a chart and a table per host, with merges, first-try rate and failed and repeated tool calls; a period opens its jobs, most tokens first. Below: tokens per merged change per model (`cedarloom tasks --json`), tokens per job kind and the 20 merged changes with the most tokens.
- Flow: for the last 7, 30 or 90 days, the median hours from claim to pull request, pull request to your first step, that step to merge and claim to merge, and your touches per merged change (`cedarloom measures --json`, 0.31.0 or later). Charts show per UTC day the pull requests opened (`cedarloom tasks --json`) against those merged, and the jobs that ended by kind: build, fix, follow-up and conflict.
- Bench: the runs `cedarloom bench run` recorded in `bench.jsonl` in CedarLoom's state folder, one suite at a time. Three cards name the configuration with the highest pass rate (pass@k, then pass^k), the fewest tokens per solved task and the fewest tokens per run, solved or not; a line gives the suite's tokens and runs done. A chart plots each configuration on two axes chosen from pass@k, pass^k, tokens per solved task and wall time. A matrix of tasks by configurations (host, model, effort, harness variant and CedarLoom version) gives each cell's solved runs, pass@k, pass^k, tokens per solved task and wall time, and a table the totals per configuration. A task of an issue in Tasks has an Add to bench button, which runs `cedarloom bench add` (a cedarloom version with `bench add`, after 0.31.0).
- Shortcuts: the usage report, the watcher's status, its last log lines, `cedarloom list` and your open pull requests labeled `needs-owner`. Its buttons run `cedarloom poll`, `cedarloom pause` and `cedarloom resume`, which change only the watcher on this machine.

The app reads only the output of these commands and imports no plugin code. Without the `cedarloom` command, these views say how to install it: `npm install --global @cedarloom/cli`.

## More

- Install and the web UI: [cedarloom.github.io/app](https://cedarloom.github.io/app/)
- Development: [AGENTS.md](AGENTS.md) lists the commands and rules
- Licenses: [REUSE.toml](REUSE.toml)
