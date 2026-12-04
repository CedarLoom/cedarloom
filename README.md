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

CedarLoom makes Claude Code plan, test and review its own work before it hands a change to you. A risky task gets more checks than a small one. It is for developers who already use Claude Code on GitHub repositories.

It is a set of free plugins. You install them inside Claude Code; there is no separate app to run.

## Quick start

1. Check that you have the [requirements](#requirements). In a terminal, `claude --version` should print 2.1.330 or later, `node --version` 22.18.0 or later in the 22 line, or 24.3.0 or later, and `gh --version` any version.
2. Start Claude Code in any project (`claude`) and type these two lines at its prompt, one at a time:

   ```text
   /plugin marketplace add CedarLoom/cedarloom#stable
   /plugin install cedarloom@cedarloom
   ```

   The first line adds CedarLoom's plugin list (a marketplace); the second installs from it. When the install asks for a scope, "user" turns the plugins on in every project on this computer.
3. Run `/reload-plugins`, or start a new session. Type `/cl-workflow:` to see the new commands.
4. Ask for a change as you normally would, for example `Fix the broken link in the README`.
5. Optional, once per repository: run `/cl-repo:setup`. It proposes an `AGENTS.md` file with your project's commands, a dev container and similar setup, and changes nothing until you approve.

## What happens next

Before Claude edits anything, it sizes the task and writes one line you can check, such as `Depth: standard (bug)`. The depth sets how much checking the task gets:

| Depth | Used for | What Claude does |
|---|---|---|
| quick | a change you can describe in one sentence | makes the edit, runs the checks, commits |
| standard | one behavior, or a bug | plans first, runs the existing tests, has the change reviewed before it is pushed |
| deep | several behaviors, a new feature, or anything risky (login, permissions, secrets, production data) | settles the goal with you, writes a detailed plan, builds it in steps, reviews it in rounds |

At the end you get a short report: each check Claude ran, its result, and which steps it skipped.

The plugins also change two things in every session:

- Claude gets a short set of [working rules](plugins/cl-skills/rules/global.md). One example: make the smallest change that does the whole task.
- Claude Code can no longer merge pull requests, publish releases, push to your main branch or change repository settings. You do those yourself on GitHub; the one exception is the optional project bot, which merges only through its own script where your settings allow. A hook (a check that runs before each command) enforces this. A command written to get around it can still pass, so also protect your main branch on GitHub ([details](docs/plugins.md#role-guard)).

## Useful commands

You can just describe a task. These commands start a specific kind of work:

| Command | What it does |
|---|---|
| `/cl-workflow:plan <task>` | Talks a bigger task through with you and writes a plan before any code. |
| `/cl-workflow:away` | Claude stops asking you questions and keeps working on safe choices; it saves the other questions for later. Add a time, such as `/cl-workflow:away 2h`. This applies to every Claude Code session on this computer. |
| `/cl-workflow:away off` | Ends away mode and asks you up to 5 of the saved questions. |
| `/cl-repo:setup` | Prepares a repository for agents, for example an `AGENTS.md` file with its commands and a dev container. It shows a plan and changes nothing until you approve it. |
| `/cl-skills:diagnose <symptom>` | Finds the cause of a bug, a failing check or a slowdown. It fixes it only after you approve the fix. |

[All commands](#all-commands) are listed further down.

## Let a bot work your issues (optional)

The `cl-orchestration` plugin adds a project bot: a Claude Code session that works through your GitHub issues on its own. It runs in [Orca](https://github.com/stablyai/orca), an app that manages many agent sessions. There is one project bot per project, and a project can span several repositories.

1. Install [Orca](https://github.com/stablyai/orca) 1.4.259 or later.
2. If you have no Orca bot whose name does not start with `cl-`, create one by hand. In that bot's chat, run `/cl-repo:setup` in your repository.
3. Setup writes `cedarloom.json`, the file that says what the bot may do. It also puts a card in that chat for each CedarLoom bot. Press Create bot on each card.
4. Merge `cedarloom.json` into your default branch, then run `/cl-repo:setup` again in the same chat. That run creates the bot's automations. Without them, the bot starts nothing.
5. Add the label `cl:ready-for-agent` to an issue. That is the label setup writes unless you pick another.

The bot then plans the issue and builds it in a separate session. That session has fresh review subagents check the change and fixes what they find. When that review is clean, the bot approves the pull request and merges it, only where `cedarloom.json` allows it. On a pull request the bot opened, its approval is a comment: GitHub lets no author approve their own. A branch rule that requires an approving review then blocks the bot's merges. A critical change gets an independent re-check and lands only with your yes in Orca. Releases always stay yours. `/cl-orchestration:coordinate .` shows where things stand.

When the bot needs you, it opens an issue labeled `cl:needs-human`. With issues turned off, it keeps a local list instead. `/cl-workflow:away off` asks you those questions. Use a private repository: on a public one its questions are public.

Run this only on a machine you can wipe and restore, or in a [dev container](https://code.claude.com/docs/en/devcontainer). Give it GitHub tokens that reach only the repositories the bot needs. CedarLoom does not support the Claude Code sandbox yet ([#185](https://github.com/CedarLoom/cedarloom/issues/185)).

How an issue moves, step by step: [Lifecycle](https://cedarloom.github.io/cedarloom/lifecycle). Each bot and its limits: [Bots](https://cedarloom.github.io/cedarloom/bots). Three ready-made combinations of settings (Careful, Balanced, Hands-off): [What you can set up](https://cedarloom.github.io/cedarloom/setup). Every `cedarloom.json` setting, the two modes and every automation: [Settings reference](https://cedarloom.github.io/cedarloom/settings).

## Requirements

- [Claude Code](https://code.claude.com/docs/en/setup) 2.1.330 or later. Check with `claude --version`.
- [Node.js](https://nodejs.org/) on the PATH: 22.18.0 or later in the 22 line, or 24.3.0 or later; an LTS release (22 or 24) is recommended. Check with `node --version` in the shell Claude Code starts from. The plugins run TypeScript files directly in Node.js ([type stripping](https://nodejs.org/api/typescript.html#type-stripping)), which older versions cannot do.
- [Git](https://git-scm.com/) and the [GitHub CLI](https://cli.github.com/) (`gh`), signed in with `gh auth login`.
- For the project bots only: [Orca](https://github.com/stablyai/orca) 1.4.259 or later ([release](https://github.com/stablyai/orca/releases/tag/v1.4.259)).

If something fails:

- Node.js older than 22.18.0: the plugin scripts exit with `ERR_UNKNOWN_FILE_EXTENSION`, and the guard then blocks every command it checks.
- Node.js 23.6.0 to 24.2.x runs the scripts but is not supported: it prints an extra two-line `ExperimentalWarning` before each error.
- Node.js does not run these files from a path that contains a `node_modules` folder, so keep the plugins out of one.

## Install

The [quick start](#quick-start) installs `cedarloom`, the bundle of all four plugins. The same from a shell:

```sh
claude plugin marketplace add CedarLoom/cedarloom#stable
claude plugin install cedarloom@cedarloom
```

`#stable` is the branch that moves to each release.

To install one plugin instead, name it, for example `/plugin install cl-workflow@cedarloom`. It brings the plugins it needs with it. Without the project bots, `cl-workflow` and `cl-repo` are enough.

| Plugin | What it gives you | Needs |
|---|---|---|
| `cl-workflow` | Sizes each task and runs the planning, tests and reviews its depth needs; away mode; the guard against merges, releases and pushes to the main branch. | `cl-skills` |
| `cl-repo` | Sets up and maintains a repository for agents: instructions, dev container, audits of docs and code, optimization and hardening passes. Each change is a plan item you approve first. | `cl-skills` |
| `cl-orchestration` | The project bots, which work your labeled issues through Orca. | `cl-workflow` |
| `cl-skills` | Small tools you start yourself (`diagnose`, `e2e`, `grill`, `slice`, `zoom-out`) and the working rules for every session. Works alone. | nothing |
| `cedarloom` | Installs all of the above. It has no commands of its own. | all four |

### Codex

Codex reads the same plugins, with two limits. The project bots run only in Claude Code, and the `cl-workflow` hooks (away mode and the guard) do not run. Codex installs no dependencies, so add the plugins in this order:

```sh
codex plugin marketplace add CedarLoom/cedarloom@stable
codex plugin add cl-skills@cedarloom
codex plugin add cl-workflow@cedarloom
codex plugin add cl-repo@cedarloom
codex plugin add cl-orchestration@cedarloom
```

In Codex you type `$` instead of `/` before a command.

## All commands

| Command | What it does |
|---|---|
| `/cl-workflow:dev <task>` | Runs the task as a code change, without Claude guessing the kind of task. |
| `/cl-workflow:research <task>` | Runs the task as research, without Claude guessing the kind of task. |
| `/cl-workflow:lite <task>` | Makes a one-sentence change with its checks, but no plan or review. |
| `/cl-workflow:full <task>` | Runs a code change at deep depth, with every review round. |
| `/cl-workflow:plan <task>` | Settles one task with you and writes the plan. |
| `/cl-workflow:away` | Every session on this computer works alone until `off` or for a span. |
| `/cl-workflow:away off` | Comes back and asks you up to 5 saved questions. |
| `/cl-repo:setup` | Sets up or updates a repository for agents. |
| `/cl-repo:maintain [full \| incremental \| targeted \| recurring \| resume] [audit-only]` | Optimizes and hardens the repository in passes, or only lists findings ([examples](docs/skills.md#maintenance-passes)). |
| `/cl-repo:audit` | Checks agent instructions, docs or code and lists findings. |
| `/cl-repo:improve` | Turns audit findings into one change each, for you to approve. |
| `/cl-repo:debloat` | Cuts text that says nothing from agent instructions and docs. |
| `/cl-repo:backlog [scope] [depth] [interaction] [execution]` | Cleans up the GitHub issues against the code and applies only the changes you approve. |
| `/cl-orchestration:coordinate <repository path> [setup \| status \| pick \| catch-up \| reconcile \| maintain]` | Sets up the project bots, shows their state and nudges them. |
| `/cl-orchestration:digest [since <date> \| run <id>]` | Sums up the project bots' work when you ask. |
| `/cl-skills:diagnose <symptom>` | Finds the cause of a bug, a failing check or a slowdown; fixes it only after you approve. |
| `/cl-skills:e2e <flow or URL> [cli \| mcp \| chrome]` | Clicks through a flow in the running app in a browser and reports pass or fail per step. |
| `/cl-skills:grill <plan, idea or open question>` | Asks you questions in rounds until the goal, scope and risks are clear. |
| `/cl-skills:slice <plan path, spec or goal>` | Cuts a plan into tickets that each fit one pull request. |
| `/cl-skills:zoom-out <plan or design path, or an idea>` | Looks for a simpler route to a plan, a design or an idea. |

A command also runs by its short name, such as `/digest`, unless another command has that name: `/plan` is Claude Code's own, so use `/cl-workflow:plan`. The long form always works. What each command writes: [Skills](docs/skills.md).

## Recommended add-on: Ponytail

[Ponytail](https://github.com/DietrichGebert/ponytail) is a separate plugin that steers the agent to write only the code a task needs. CedarLoom works without it and does not install it. In Claude Code, paste these two lines one at a time:

```text
/plugin marketplace add DietrichGebert/ponytail
/plugin install ponytail@ponytail
```

For other agents, follow its own README.

## Update

Plugins from this marketplace do not update on their own. To update:

```sh
claude plugin marketplace update cedarloom
claude plugin update cl-workflow@cedarloom
```

Repeat the second line for each plugin you installed. Or, in a session, open `/plugin`, go to the Marketplaces tab, select `cedarloom` and choose Update marketplace; the same menu can turn on auto-update. A running session keeps its old version until you run `/reload-plugins` or start a new one. Background: [Claude Code docs](https://code.claude.com/docs/en/discover-plugins#keep-plugins-updated).

## Uninstall

```text
/plugin uninstall cedarloom@cedarloom
/plugin marketplace remove cedarloom
```

Removing the marketplace uninstalls every plugin from it. Files the plugins wrote into your repositories stay, for example `AGENTS.md`, `cedarloom.json` and the `.cedarloom/runs` folder. Delete them yourself if you no longer want them.

## More

- [Guide](https://cedarloom.github.io/cedarloom/concepts): how CedarLoom works, with diagrams
- [The plugins](docs/plugins.md): the hooks, their settings and their limits
- [Skills](docs/skills.md): what each skill does, who starts it and what it writes
- [Stack](docs/stack.md): the tools CedarLoom works with
- [How to report a vulnerability](SECURITY.md)

## License

The code and documentation are under the [MIT license](LICENSE). The CedarLoom name and logos are not: see [their terms](LICENSES/LicenseRef-Brand.txt). [`REUSE.toml`](REUSE.toml) maps every file to its license.
