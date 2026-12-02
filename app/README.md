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

The CedarLoom app designs, checks and writes the workflow definitions of a project for the CedarLoom Claude Code plugins, through a command line and a local web UI. Every change is shown as a plan before it is applied and can be undone.

Start in the folder of your project, with Node.js 26 and the cl-workflow plugin installed:

```bash
npx @cedarloom/cli doctor   # checks the project
npx @cedarloom/app          # starts the web UI
```

For the short names `cedarloom`, `cloom` and `cedarloom-app`, install them once with `npm i -g @cedarloom/cli @cedarloom/app`.

- Install and commands: [cedarloom.github.io/app](https://cedarloom.github.io/app/)
- Development: [AGENTS.md](AGENTS.md) lists the commands and rules
- Licenses: [REUSE.toml](REUSE.toml)
