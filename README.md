<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CedarLoom/brand/v1.0.0/cedarloom-dark.svg">
    <img src="https://raw.githubusercontent.com/CedarLoom/brand/v1.0.0/cedarloom-light.svg" alt="CedarLoom" width="400">
  </picture>
</p>

# CedarLoom

[![Sponsor](https://img.shields.io/badge/Sponsor-eikelandin-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/eikelandin)
[![Checks](https://github.com/CedarLoom/cedarloom/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/CedarLoom/cedarloom/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/CedarLoom/cedarloom/badge)](https://scorecard.dev/viewer/?uri=github.com/CedarLoom/cedarloom)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](REUSE.toml)
[![Release](https://img.shields.io/github/v/release/CedarLoom/cedarloom?display_name=release)](https://github.com/CedarLoom/cedarloom/releases/latest)

**Label a ticket, get back a green pull request you can merge, and nothing risky happens without you.**

CedarLoom makes your coding agent plan, build and test a change and open the pull request. You use it in one of two ways:

- **In a chat:** type `/workflow` with a change in your agent, and follow it to the pull request ([quick start](#quick-start)). A second agent reviews the change first, unless it is a small one of plain docs text, and a critical change also gets a security review.
- **Unattended, with the watcher:** label a GitHub issue, and a program on your computer starts a worker that builds it and opens the pull request ([hand issues to workers](#hand-issues-to-workers-optional)). By default no agent reviews that change, at any risk: your project's checks decide. To [turn on reviews](https://cedarloom.github.io/cedarloom/guides/decide-how-much-gets-checked), set `flow.default` or add a `flow.select` rule.

It is free and has four parts: a plugin for your agent with its skills, the `cedarloom` command, an optional watcher that builds your issues, and an optional [app](https://cedarloom.github.io/cedarloom/app/getting-started) that shows your projects in the browser. How it works: [Concepts](https://cedarloom.github.io/cedarloom/concepts). What is not ready yet: [Experimental](https://cedarloom.github.io/cedarloom/experimental). What stays stable: [What 1.0 keeps](https://cedarloom.github.io/cedarloom/what-1-0-keeps).

## Requirements

- One supported agent, installed and signed in: [Claude Code](https://code.claude.com/docs/en/setup) 2.1.354 or later, Codex, Antigravity, OpenCode 2 or later, or Copilot CLI 1.0.119 or later (experimental). The `cedarloom` command needs the plugin in Claude Code, Codex, Antigravity or Copilot CLI, which `cedarloom setup` installs. What differs per agent: [Agents](docs/plugins/index.md#agents).
- [Node.js](https://nodejs.org/) on the PATH: 22.18.0 or later in the 22 line, or 24.3.0 or later. Node.js 26 is recommended, as the app needs it. Check with `node --version` in the shell your agent starts from.
- [Git](https://git-scm.com/) and the [GitHub CLI](https://cli.github.com/) (`gh`), signed in with `gh auth login`.

Tests run on Linux and macOS; Windows is untested.

## Quick start

These steps use Claude Code. Another agent: [Use another agent](https://cedarloom.github.io/cedarloom/guides/use-another-agent).

1. Start Claude Code in any project (`claude`) and type these lines at its prompt, one at a time:

   ```text
   /plugin marketplace add CedarLoom/cedarloom#stable
   /plugin install cedarloom@cedarloom
   ```

   The first line adds CedarLoom's plugin marketplace; the second installs `cedarloom` and with it `cedarloom-skills`, the skills its flows use. When the install asks for a scope, "user" turns the plugin on in every project on this computer.
2. Run `/reload-plugins`, or start a new session.
3. Type `/workflow` with a change, for example `/workflow Fix the broken link in the README`. The guide [Your first change with CedarLoom](https://cedarloom.github.io/cedarloom/guides/your-first-change) takes you through one.
4. Optional, once per repository: `npm install --global @cedarloom/cli`, then `cedarloom setup` in the repository's folder. It shows one plan and changes nothing until you approve ([setup](docs/cli/setup.md)).

A chat gets a flow only when you type `/workflow`. The agent then writes one line before its first edit, such as `Risk: high (dependency major)`: the risk class sets how much checking the change gets ([Concepts](https://cedarloom.github.io/cedarloom/concepts#kind-and-risk-class)). At the end you get a short report with each check and its result.

In every session, the plugin also adds six short [working rules](plugins/cedarloom/instructions/global.md), and a guard refuses merges, releases, changes of repository settings and commands that print your GitHub token. The guard has [limits](docs/plugins/github.md#guard), so also protect your main branch and release tags on GitHub.

All commands, and what each one writes: [Skills](docs/skills.md). The skills also run without CedarLoom: [Install the skills alone](docs/skills.md#install-the-skills-alone).

## Hand issues to workers (optional)

The watcher starts a Claude Code, Codex, Antigravity, OpenCode or Copilot CLI worker for each issue you hand it and looks after the pull requests. It merges nothing until you allow it, and releases always stay yours. From the setup to the first pull request: [Let CedarLoom build your tickets](https://cedarloom.github.io/cedarloom/guides/let-cedarloom-build-your-tickets).

Without a [sandbox](docs/providers/sandbox.md), nothing but its worktree isolates a worker.

## Update and uninstall

`cedarloom update` brings the plugins, the command, the app and a running watcher to the newest release. `cedarloom uninstall` removes CedarLoom and keeps your config and records. How to do each without the command: [update](docs/cli/update.md#update-without-the-command), [uninstall](docs/cli/uninstall.md#uninstall-without-the-command).

## More

- [Guides](https://cedarloom.github.io/cedarloom/guides): one task at a time, from the first change to several agents
- [The plugin](docs/plugins/index.md): the features, the hooks, their settings and their limits
- [The `cedarloom` command](cli/README.md) and [the watcher](docs/watcher/index.md)
- [Settings](https://cedarloom.github.io/cedarloom/settings): every key of `cedarloom.json`
- [Stack](docs/stack.md): the tools CedarLoom works with
- [Architecture](docs/architecture.md): how the parts fit together, where state lives and the trust boundaries
- [How to report a vulnerability](SECURITY.md)

## Acknowledgements

- [concurrent.cd](https://concurrent.cd/): its research on concurrent delivery, where humans and coding agents coordinate and ship software together, informs CedarLoom's workflow design.
- [ccusage](https://github.com/ccusage/ccusage): `cedarloom report` and `cedarloom tasks` take the cost of sessions from it, so CedarLoom keeps no price table.
- [Anthropic session-report plugin](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/session-report): its local transcript report for Claude Code sessions served as prior art for CedarLoom's usage report.
- [cskwork/skill-usage-stats](https://github.com/cskwork/skill-usage-stats): its transcript-based skill usage audit served as prior art for CedarLoom's usage report.
- [Agent Skills specification](https://agentskills.io/specification): its open skill directory and front matter specification is the format CedarLoom's skills follow.

Full list: [Acknowledgements on the CedarLoom site](https://cedarloom.github.io/#acknowledgements).

## License

The code and documentation are under the [MIT license](LICENSE). The CedarLoom name and logos are not: see [their terms](LICENSES/LicenseRef-Brand.txt). [`REUSE.toml`](REUSE.toml) maps every file to its license.
