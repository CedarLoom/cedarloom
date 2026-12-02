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

CedarLoom gives Claude Code a workflow: it sizes the planning, checks and review of each task to its risk, sets up and maintains your repositories for agents, and has a project bot per project, of one or more repositories, work their labeled issues. It installs as plugins from a marketplace; there is no app or package to run.

## Requirements

- [Claude Code](https://code.claude.com/docs/en/setup) 2.1.330 or later, the minimum for every CedarLoom feature.
- [Node.js](https://nodejs.org/) on the PATH, 22.18.0 or later in the 22 line, or 24.3.0 or later; an LTS release (22 or 24) is recommended. The plugin scripts written in TypeScript (`.mts`) run in `node` as they are, through its [type stripping](https://nodejs.org/api/typescript.html#type-stripping). CI runs the plugin tests on Node.js 22.18.0 and 22.23.4.
  - On an older Node.js such a script, and every script that imports one, exits with `ERR_UNKNOWN_FILE_EXTENSION`. In Claude Code every tool call the guard hooks check is then blocked and the terminal-questions hook adds no session-start context; in Codex the skill steps that run such a script fail. Check with `node --version` in the environment Claude Code or Codex starts from.
  - Node.js 23.6.0 to 24.2.x runs these scripts but first prints a two-line `ExperimentalWarning` on stderr, so a script that reports an error in one line prints three.
  - Node.js strips no types under a `node_modules` folder: a plugin cache or `--plugin-dir` path that contains `node_modules` makes those hooks and scripts fail.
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

To install one plugin instead of the bundle, name it: `/plugin install cl-workflow@cedarloom`. `cl-workflow` and `cl-repo` install `cl-skills` with them, which carries the working rules they build on, and `cl-orchestration` installs `cl-workflow` and `cl-skills`.

Codex reads the same marketplace. There `cl-orchestration` gives the skill text only: its bots run in Claude Code. Codex installs no dependencies, so add each plugin you want, `cl-skills` before `cl-workflow` and `cl-repo`, and `cl-workflow` before `cl-orchestration`:

```sh
codex plugin marketplace add CedarLoom/cedarloom@stable
codex plugin add cl-skills@cedarloom
codex plugin add cl-workflow@cedarloom
codex plugin add cl-repo@cedarloom
codex plugin add cl-orchestration@cedarloom
```

The hooks of `cl-workflow` do not run in Codex ([The plugins](docs/plugins.md)).

## What each plugin gives

| Plugin | Gives you |
|---|---|
| `cedarloom` | The bundle: installs `cl-workflow` and `cl-repo` (both with `cl-skills`) and `cl-orchestration` together. It has no commands of its own. |
| `cl-workflow` | The `workflow` skill, which the agent starts before the first edit: it picks the task kind (software change, docs pass, research) and the depth (quick, standard, deep), then runs the planning, test, review and verify agents that depth needs. Hooks keep terminal questions and plan mode off while you are away, and a role guard refuses merges, releases and pushes to the default branch in every session; the project bot lands pull requests through `merge.mjs`. |
| `cl-repo` | Skills that set up and maintain a repository: agent instructions, the dev container, the project bot's policy file, a maintenance pass and audits of rule files, docs and code. Each change is a plan item you approve first. |
| `cl-orchestration` | Per project of one or more repositories a project bot that works their labeled issues in one queue with build chats of its own or fresh workers, has fresh review subagents check each change in its build chat, approves only a head that review cleared and merges only where the repository's written policy allows. |
| `cl-skills` | Single-purpose skills you start yourself; each works with no other CedarLoom plugin installed. It also adds the [working rules](docs/plugins.md#working-rules) to each session and subagent; `cl-workflow` and `cl-repo` depend on it. Commands: `/cl-skills:diagnose`, `/cl-skills:e2e`, `/cl-skills:grill`, `/cl-skills:slice` and `/cl-skills:zoom-out`. |

The role guard is a hook, not a boundary: a command written to get around it can pass, so rulesets on the default branch and a token without those rights stay the binding layer ([The plugins](docs/plugins.md#role-guard)).

## Commands

| Command | What it does |
|---|---|
| `/cl-workflow:dev <task>` | Runs the task as a software change, without the kind guess. |
| `/cl-workflow:research <task>` | Runs the task as research, without the kind guess. |
| `/cl-workflow:lite <task>` | Runs a one-sentence change with its checks but no plan, subagents or review. |
| `/cl-workflow:full <task>` | Runs a deep software change with its review rounds held by a workflow script. |
| `/cl-workflow:plan <task>` | Settles one task and writes the plan. |
| `/cl-workflow:away` | Every session on this machine works alone until `off` or for a span. |
| `/cl-workflow:away off` | Comes back, asks you up to 5 open questions and records each answer. |
| `/cl-repo:setup` | Sets up or updates a repository's agent setup. |
| `/cl-repo:maintain` | Runs a repository-wide maintenance pass. |
| `/cl-repo:audit` | Audits agent instructions, docs or code and reports findings. |
| `/cl-repo:improve` | Turns audit findings into one diff per finding. |
| `/cl-repo:debloat` | Cuts text that carries no information from agent instructions and docs. |
| `/cl-orchestration:coordinate <repository path> [setup \| status \| pick \| catch-up \| reconcile \| maintain]` | Sets up the project bots, shows their state and nudges them. |
| `/cl-orchestration:digest [since <date> \| run <id>]` | Sums up the project bots' work when you ask. |
| `/cl-skills:diagnose <symptom>` | Finds the cause of a bug, a failing check or a slowdown; fixes it only after you approve the fix. |
| `/cl-skills:e2e <flow or URL> [cli \| mcp \| chrome]` | Drives a browser flow through the running app and reports pass or fail per step. |
| `/cl-skills:grill <plan, idea or open question>` | Interviews you in rounds until goal, scope, acceptance criteria and risks are settled. |
| `/cl-skills:slice <plan path, spec or goal>` | Cuts a settled plan into tickets that each fit one pull request. |
| `/cl-skills:zoom-out <plan or design path, or an idea>` | Checks a plan, a design or an idea from one level up for a simpler route. |

The `workflow` skill is not a command: `/cl-workflow:dev`, `/cl-workflow:full`, `/cl-workflow:plan` and `/cl-workflow:research` load it. What each skill writes: [Skills](docs/skills.md).

In Claude Code a command also runs by its bare name, `/digest` for `/cl-orchestration:digest`, unless another command takes that name: `/plan` is Claude Code's own, so use `/cl-workflow:plan`. The namespaced form is the stable one.

## Recommended add-on: Ponytail

[Ponytail](https://github.com/DietrichGebert/ponytail) is a separate plugin, recommended with CedarLoom, that steers the agent to write only what the task needs. CedarLoom works without it and does not install it. In Claude Code, install it from its own marketplace, as two separate prompts:

```text
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
```

For other agents, follow its own README.

## Typical flow

1. [Install](#install) the `cedarloom` bundle; `cl-workflow` plus `cl-repo` is enough without the project bots.
2. Once per repository, run `claude` there and then `/cl-repo:setup`. Where the cl-orchestration plugin is installed, it also:
   - writes the project bot's policy, `cedarloom.json` at the repository root, whose `startLabel` names the label that lets the project bot start an issue ([policy](plugins/cl-orchestration/skills/coordinate/policy.md)). The project bot starts nothing until the policy is on the default branch.
   - offers to set up the bots in [Orca](plugins/cl-orchestration/skills/coordinate/setup-bots.md); `/cl-orchestration:coordinate . setup` sets them up later.
3. Per task, without the project bots: describe the task, and the workflow picks the kind and the depth. Start a bigger one with `/cl-workflow:plan <task>`, and run `/cl-workflow:away` when you leave the terminal, so the agent works alone and asks nothing.
4. Per issue, with the project bots (needs `cl-orchestration`):
   - Label the issues with the `startLabel` (`cl:ready-for-agent` by default). The project bot picks them on its sweep, starts a build chat or a fresh worker per issue, which reviews its change with fresh subagents, and approves the head that review cleared.
   - `/cl-orchestration:coordinate .` shows where things stand; `/cl-orchestration:coordinate . pick` runs the pick sweep now.
   - Its questions go to the project's repository as issues when it has issues on, else to a local queue; `/cl-workflow:away off` asks them. Where they go, the labels and why a private repository is recommended: [owner questions](docs/plugins.md#owner-questions).
   - Releases, tags and merges the policy does not allow stay yours: take them on GitHub or in a shell outside Claude Code. The [role guard](docs/plugins.md#role-guard) refuses them in every Claude Code session and subagent.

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
