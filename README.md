<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/cedarloom-dark.svg">
    <img src="brand/cedarloom-light.svg" alt="CedarLoom" width="400">
  </picture>
</p>

# CedarLoom

[![Sponsor](https://img.shields.io/badge/Sponsor-eikelandin-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/eikelandin)
[![Checks](https://github.com/CedarLoom/cedarloom/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/CedarLoom/cedarloom/actions/workflows/checks.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/CedarLoom/cedarloom/badge)](https://scorecard.dev/viewer/?uri=github.com/CedarLoom/cedarloom)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](REUSE.toml)
[![Release](https://img.shields.io/github/v/release/CedarLoom/cedarloom?sort=semver)](https://github.com/CedarLoom/cedarloom/releases/latest)

CedarLoom gives Claude Code a workflow: it sizes the planning, checks and review of each task to its risk, sets up and maintains your repositories for agents, and has a project bot per repository work its labeled issues. It installs as plugins from a marketplace; there is no app or package to run.

## Requirements

- [Claude Code](https://code.claude.com/docs/en/setup) 2.1.330 or later, the minimum for every CedarLoom feature.
- [Node.js](https://nodejs.org/) on the PATH: the plugins' hooks run `node`. CI runs the plugin tests on Node.js 22.
- Git and the [GitHub CLI](https://cli.github.com/) (`gh`), for setting up repositories and coordinating issue work.
- For `cl-orchestration`: [Orca](https://github.com/stablyai/orca) 1.4.259 or later ([release](https://github.com/stablyai/orca/releases/tag/v1.4.259)), which runs the project bots and their workers. The project bot starts workers only through Orca and reads its `orchestration` guide with `orca skills get orchestration`.
- An isolated environment for unattended CedarLoom work: run it on a dedicated machine or VM you can restore, or in a [dev container](https://code.claude.com/docs/en/devcontainer), with tokens scoped to the repositories and rights the work needs. CedarLoom does not support the Claude Code sandbox yet ([#185](https://github.com/CedarLoom/cedarloom/issues/185)).

## Install

In a Claude Code session, add the marketplace on its `stable` branch, which moves to each release, then install the bundle:

```text
/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cedarloom@cedarloom
```

The install dialog asks for a scope: user scope enables the plugins in every project on the machine. Run `/reload-plugins` or start a new session, then type `/cl-workflow:` to see the commands.

The same from a shell:

```sh
claude plugin marketplace add CedarLoom/cedarloom#stable
claude plugin install cedarloom@cedarloom
```

To install one plugin instead of the bundle, name it: `/plugin install cl-workflow@cedarloom`. `cl-orchestration` installs `cl-workflow` with it. The bundle leaves out `cl-skills`: install it by name (`/plugin install cl-skills@cedarloom`).

Codex reads the same marketplace. There `cl-orchestration` gives the skill text only: its bots run in Claude Code. Codex installs no dependencies, so add each plugin you want, `cl-workflow` before `cl-orchestration`:

```sh
codex plugin marketplace add CedarLoom/cedarloom@stable
codex plugin add cl-workflow@cedarloom
codex plugin add cl-repo@cedarloom
codex plugin add cl-orchestration@cedarloom
codex plugin add cl-skills@cedarloom
```

The hooks of `cl-workflow` do not run in Codex ([The plugins](docs/plugins.md)).

## What each plugin gives

| Plugin | Gives you | Commands you type |
|---|---|---|
| `cedarloom` | The bundle: installs `cl-workflow`, `cl-repo` and `cl-orchestration` together. | none of its own |
| `cl-workflow` | The `workflow` skill, which the agent starts before the first edit: it picks the task kind (software change, docs pass, research) and the depth (quick, standard, deep), then runs the planning, test, review and verify agents that depth needs. Hooks that keep terminal questions and plan mode off while you are away, a role guard that refuses merges, releases and pushes to the default branch outside a person's session that may merge and release. | `/cl-workflow:dev <task>` and `/cl-workflow:research <task>` run a task as a software change or as research, without the kind guess; `/cl-workflow:lite <task>` runs a one-sentence change with its checks but no plan, subagents or review; `/cl-workflow:full <task>` runs a deep software change with its review rounds held by a workflow script. `/cl-workflow:plan <task>` settles one task and writes the plan. `/cl-workflow:away` works alone until `off` or for a span; `/cl-workflow:away off` comes back, asks you up to 5 open questions and records each answer. The `workflow` skill is not a command: `/cl-workflow:dev`, `/cl-workflow:full`, `/cl-workflow:plan` and `/cl-workflow:research` load it. |
| `cl-repo` | Skills that set up and maintain a repository: agent instructions, the dev container, the project bot's policy file, a maintenance pass and audits of rule files, docs and code. Each change is a plan item you approve first. | `/cl-repo:setup`, `/cl-repo:maintain`, `/cl-repo:audit`, `/cl-repo:improve`, `/cl-repo:debloat` |
| `cl-orchestration` | Per repository a project bot that works its labeled issues with builder runs or fresh workers, has a fresh reviewer check each pull request and merges only where the repository's written policy allows. `coordinate` sets up the bots, shows their state and nudges them; `digest` sums up their work when you ask. | `/cl-orchestration:coordinate <repository path> [setup \| status \| pick \| catch-up \| reconcile \| maintain]`, `/cl-orchestration:digest [since <date> \| run <id>]` |
| `cl-skills` | Single-purpose skills you start yourself; each works with no other CedarLoom plugin installed. Not part of the bundle. | none yet |

The role guard is a hook, not a boundary: a command written to get around it can pass, so rulesets on the default branch and a token without those rights stay the binding layer ([The plugins](docs/plugins.md#role-guard)).

## Recommended add-on: Ponytail

[Ponytail](https://github.com/DietrichGebert/ponytail) is a separate plugin, recommended with CedarLoom, that steers the agent to write only what the task needs. CedarLoom works without it and does not install it. In Claude Code, install it from its own marketplace, as two separate prompts:

```text
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
```

For other agents, follow its own README.

## Typical flow

1. [Install](#install) the `cedarloom` bundle; `cl-workflow` plus `cl-repo` is enough without the project bots.
2. Once per repository, run `claude` there and then `/cl-repo:setup`. Where the cl-orchestration plugin is installed, it also writes the project bot's policy, `cedarloom.json` at the repository root, whose `startLabel` names the label that lets the project bot start an issue ([policy](plugins/cl-orchestration/skills/coordinate/policy.md)), and offers to set up the bots in [Orca](plugins/cl-orchestration/skills/coordinate/setup-bots.md); `/cl-orchestration:coordinate . setup` sets them up later. The project bot starts nothing until the policy is on the default branch.
3. Per task, without the project bots:
   - Describe the task: the workflow picks the kind and the depth. Start a bigger one with `/cl-workflow:plan <task>`, and run `/cl-workflow:away` when you leave the terminal, so the agent works alone and asks nothing.
4. Per issue, with the project bots (needs `cl-orchestration`):
   - Label the issues with the `startLabel` (`cl:ready-for-agent` by default). The project bot picks them on its sweep, starts a builder run or a fresh worker per issue and a fresh reviewer per pull request.
   - `/cl-orchestration:coordinate .` shows where things stand; `/cl-orchestration:coordinate . pick` runs the pick sweep now.
   - Its questions go to the project's repository as issues when it has issues on, else to a local queue; `/cl-workflow:away off` asks them. Where they go, the labels and why a private repository is recommended: [owner questions](docs/plugins.md#owner-questions).
   - Releases, tags and merges the policy does not allow stay yours. Run them in a session started with `CEDARLOOM_ROLE=coordinator claude`, the role of a person's session that may merge and release; the [role guard](docs/plugins.md#role-guard) refuses them in every other session and subagent.

## Update

Marketplaces other than Anthropic's have auto-update off, so a plugin changes only when you update it and its version changed in a release ([Claude Code docs](https://code.claude.com/docs/en/discover-plugins#keep-plugins-updated)).

```sh
claude plugin marketplace update cedarloom
claude plugin update cl-workflow@cedarloom
```

Repeat the second line for each installed plugin. In a session you can instead open `/plugin`, go to the Marketplaces tab, select `cedarloom` and choose Update marketplace to update them all; the same menu turns auto-update on. A running session keeps the version it loaded: run `/reload-plugins` or start a new session.

## Uninstall

```text
/plugin uninstall cedarloom@cedarloom
/plugin marketplace remove cedarloom
```

Removing the marketplace uninstalls every plugin installed from it. Files the skills wrote into your repositories stay (for example `AGENTS.md`, `cedarloom.json` and the `.cedarloom/runs` folder): delete them yourself if you no longer want them.

## More

- [The plugins](docs/plugins.md): the hooks, their settings and their limits
- [Skills](docs/skills.md): what each skill does, who starts it and what it writes
- [Stack](docs/stack.md): the components CedarLoom works with
- [How to report a vulnerability](SECURITY.md)

## License

The code and documentation are under the [MIT license](LICENSE). The CedarLoom name and logos are not: see [their terms](LICENSES/LicenseRef-Brand.txt). [`REUSE.toml`](REUSE.toml) maps every file to its license.
