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
[![Release](https://img.shields.io/github/v/release/CedarLoom/cedarloom?display_name=release)](https://github.com/CedarLoom/cedarloom/releases/latest)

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
5. Optional, once per repository: run `/cl-repo:setup`. It proposes CedarLoom's settings for this computer and the repository, an `AGENTS.md` file with your project's commands and a dev container. It warns about unsafe settings and changes nothing until you approve.

## What happens next

Before Claude edits anything, it classifies the change and writes one line you can check, such as `Risk: elevated (dependency major)`. The risk class picks how much checking the change gets:

| Risk class | Used for | What Claude does |
|---|---|---|
| routine | effects stay local and are easy to undo | the default flow: builds the change, has a fresh reviewer check it once, fixes once, opens the pull request, then follows CI and review comments until it is merged or handed off; docs, comments and renames skip the review |
| elevated | a mistake can break the build, a release or another component, or the change adds a dependency | the default flow |
| critical | a mistake can weaken security, lose data or money, or cannot be undone | the critical flow: a spec with an acceptance table that a fresh verifier checks, up to 2 review rounds and a security pass |

At the end you get a short report: each check Claude ran and its result.

The plugins also change two things in every session:

- Claude gets a short set of [working rules](plugins/cl-rules/rules/global.md). One example: make the smallest change that does the whole task. For the full simplicity rules, add the [ponytail](https://github.com/DietrichGebert/ponytail) plugin as a companion.
- Claude Code no longer merges pull requests, publishes releases, changes repository settings or prints your GitHub token with `gh`. You do those yourself on GitHub; the one exception is the optional watcher, which merges only where your machine config allows. A hook (a check that runs before each command) refuses the `gh` commands it recognizes and lets through any it cannot read, so also protect your main branch and release tags on GitHub ([details](docs/plugins.md#github-guard)).

## Useful commands

You can just describe a task. These commands start a specific kind of work:

| Command | What it does |
|---|---|
| `/cl-workflow:plan <task>` | Talks a bigger task through with you and writes a plan before any code. |
| `/cl-workflow:away` | Claude stops asking you questions and keeps working on safe choices; it saves the other questions for later. Add a time, such as `/cl-workflow:away 2h`. This applies to every Claude Code session on this computer. |
| `/cl-workflow:away off` | Ends away mode and asks you up to 5 of the saved questions. |
| `/cl-repo:setup` | Prepares a repository and this computer for agents, for example CedarLoom's settings, an `AGENTS.md` file with its commands and a dev container. It shows a plan and changes nothing until you approve it. |

[All commands](#all-commands) are listed further down.

## Hand issues to workers (optional)

The `cl-orchestration` plugin starts a Claude Code worker for each issue you hand it, headless unless you pick another runtime, and its watcher looks after the pull requests.

1. In a Claude Code session, run `/cl-orchestration:coordinate <repository path> <issue numbers>`, or give it a goal instead of numbers. It turns a goal into issues once you approve them.
2. Each worker builds its issue in its own worktree, has fresh review subagents check the change and opens a pull request.
3. Start the [watcher](docs/watcher.md) with `cedarloom start`. It follows up on failed checks and review comments, posts a worker's question on its pull request, and merges only where you turned `merge` on in your machine config. It never merges a change to a sensitive path, or one that deletes a JS or TS test file or adds `.only(` or `.skip(` to one ([limits](docs/watcher.md#sensitive-paths)). Releases always stay yours. At its default level it does nothing else; set `level` to `"b"` and it also builds the issues you mark `cl:ready`, at `"c"` it also runs weekly audits.

`/cl-orchestration:coordinate <repository path> status` shows where the workers stand.

Run this only on a machine you can wipe and restore, or in a [dev container](https://code.claude.com/docs/en/devcontainer). Give it GitHub tokens that reach only the repositories it needs. CedarLoom does not support the Claude Code sandbox.

How an issue moves, step by step: [Lifecycle](https://cedarloom.github.io/cedarloom/lifecycle). Every `cedarloom.json` setting and the watcher's `host.json`: [Settings reference](https://cedarloom.github.io/cedarloom/settings).

## Requirements

- [Claude Code](https://code.claude.com/docs/en/setup) 2.1.330 or later. Check with `claude --version`.
- [Node.js](https://nodejs.org/) on the PATH: 22.18.0 or later in the 22 line, or 24.3.0 or later; an LTS release (22 or 24) is recommended. Check with `node --version` in the shell Claude Code starts from. The plugins run TypeScript files directly in Node.js ([type stripping](https://nodejs.org/api/typescript.html#type-stripping)), which older versions cannot do.
- [Git](https://git-scm.com/) and the [GitHub CLI](https://cli.github.com/) (`gh`), signed in with `gh auth login`.

If something fails:

- Node.js older than 22.18.0: the plugin scripts exit with `ERR_UNKNOWN_FILE_EXTENSION`. The question tool and plan mode stay refused, and the GitHub guard checks nothing.
- Node.js 23.6.0 to 24.2.x runs the scripts but is not supported: it prints an extra two-line `ExperimentalWarning` before each error.
- Node.js does not run these files from a path that contains a `node_modules` folder, so keep the plugins out of one.

## Install

The [quick start](#quick-start) installs `cedarloom`, the bundle of all four plugins. The same from a shell:

```sh
claude plugin marketplace add CedarLoom/cedarloom#stable
claude plugin install cedarloom@cedarloom
```

`#stable` is the branch that moves to each release.

To install one plugin instead, name it, for example `/plugin install cl-workflow@cedarloom`. It brings the plugins it needs with it. Without workers and the watcher, `cl-workflow` and `cl-repo` are enough.

| Plugin | What it gives you | Needs |
|---|---|---|
| `cl-workflow` | Picks the flow for each change by its risk class and runs the reviews it needs; away mode; the guard against merges, releases and GitHub settings changes. | `cl-rules` |
| `cl-repo` | Sets up and maintains a repository for agents: instructions, dev container, audits of docs and code, optimization and hardening passes. Each change is a plan item you approve first. | `cl-rules` |
| `cl-orchestration` | The coordinator, which starts one worker per issue, the [assistant](docs/skills.md#the-assistant), which reports status and files or starts issues on your word from any session, and the [watcher](docs/watcher.md), which follows up on and merges your open pull requests, fixes or reports security alerts and cleans up after its workers. | `cl-workflow` |
| `cl-rules` | The working rules for every session. Works alone. | nothing |
| `cl-orca`, `cl-t3code`, `cl-herdr` | Opt-in runtime adapters: they run the workers in [Orca](plugins/cl-orca/README.md), [T3 Code](plugins/cl-t3code/README.md) or [Herdr](plugins/cl-herdr/README.md) ([Runtime adapters](docs/runtime-adapters.md)). Each runs the workers `cl-orchestration` starts; the bundle leaves them out. | its runtime app |
| `cl-monitor` | Opt-in: a mishap log, one file per cause, and `/cl-monitor:review` to rank the causes and decide on fixes; a [usage report](plugins/cl-monitor/README.md) of the tools, skills and subagents your Claude Code sessions use. Works alone; the bundle leaves it out. | nothing |
| `cedarloom` | Installs `cl-workflow`, `cl-repo`, `cl-orchestration` and `cl-rules`. It has no commands of its own. | all four |

### Codex

Codex reads the same plugins, with two limits. The coordinator runs only in Claude Code, and the `cl-workflow` hooks (away mode and the guard) do not run. Codex installs no dependencies, so add the plugins in this order:

```sh
codex plugin marketplace add CedarLoom/cedarloom@stable
codex plugin add cl-rules@cedarloom
codex plugin add cl-workflow@cedarloom
codex plugin add cl-repo@cedarloom
codex plugin add cl-orchestration@cedarloom
```

In Codex you type `$` instead of `/` before a command.

## All commands

| Command | What it does |
|---|---|
| `/cl-workflow:research <task>` | Runs the task as research, without Claude guessing the kind of task. |
| `/cl-workflow:plan <task>` | Settles one task with you and writes the plan. |
| `/cl-workflow:away` | Every session on this computer works alone until `off` or for a span. |
| `/cl-workflow:away off` | Comes back and asks you up to 5 saved questions. |
| `/cl-repo:setup` | Sets up or updates a repository for agents. |
| `/cl-repo:maintain [full \| incremental \| targeted \| recurring \| resume] [audit-only]` | Optimizes and hardens the repository in passes, or only lists findings ([examples](docs/skills.md#maintenance-passes)). |
| `/cl-repo:audit` | Checks agent instructions, docs or code and lists findings. |
| `/cl-repo:improve` | Turns audit findings into one change each, for you to approve. |
| `/cl-repo:debloat` | Cuts text that says nothing from agent instructions and docs. |
| `/cl-repo:backlog [scope] [depth] [interaction] [execution]` | Cleans up the GitHub issues against the code and applies only the changes you approve. |
| `/cl-repo:skills` | Reviews the skills and plugins installed for your agents and applies only the changes you approve. |
| `/cl-orchestration:coordinate <repository path> [<issue numbers> \| <goal> \| status]` | Starts one worker per issue, or per issue it files for a goal you approve, and shows their state. |
| `/cl-orchestration:assistant [<request>]` | Reports the watcher's state, files the issues you ask for and starts work on an issue only on your word, from any session, your phone included. |
| `/cl-monitor:review` | Ranks the mishap log's causes and proposes a fix for each of the top five, for you to decide. |
| `/cl-monitor:monitor-report [24h \| 7d \| 30d \| all] [--project <name>]` | Shows the most used tools, skills and subagents of your Claude Code sessions, with their errors, and writes a chart page of them and the mishap log. |
| `cedarloom <command>` | In a terminal: starts, stops, pauses and checks the [watcher](docs/watcher.md) and edits the machine config; `cedarloom start`, `stop`, `status`, `list`, `poll` and the rest are in [the `cedarloom` command](cli/README.md), installed with `npm install --global @cedarloom/cli`. |

A command also runs by its short name, such as `/research`, unless another command has that name: `/plan` is Claude Code's own, so use `/cl-workflow:plan`. The long form always works. What each command writes: [Skills](docs/skills.md).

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

Repeat the second line for each plugin you installed. With the [`cedarloom` command](cli/README.md) installed, `cedarloom update` does both for every plugin you installed for the user and restarts a running watcher; while the watcher's work is in progress it refuses and lists that work. Or, in a session, open `/plugin`, go to the Marketplaces tab, select `cedarloom` and choose Update marketplace; the same menu can turn on auto-update. A running session keeps its old version until you run `/reload-plugins` or start a new one. Background: [Claude Code docs](https://code.claude.com/docs/en/discover-plugins#keep-plugins-updated).

## Uninstall

```text
/plugin uninstall cedarloom@cedarloom
/plugin marketplace remove cedarloom
```

Removing the marketplace uninstalls every plugin from it. Files the plugins wrote into your repositories stay, for example `AGENTS.md`, `cedarloom.json` and the `.cedarloom/runs` folder. Delete them yourself if you no longer want them.

## More

- [Guide](https://cedarloom.github.io/cedarloom/concepts): how CedarLoom works, with diagrams and the [terms](https://cedarloom.github.io/cedarloom/concepts#terms) each page uses
- [The plugins](docs/plugins.md): the hooks, their settings and their limits
- [Skills](docs/skills.md): what each skill does, who starts it and what it writes
- [Stack](docs/stack.md): the tools CedarLoom works with
- [How to report a vulnerability](SECURITY.md)

## License

The code and documentation are under the [MIT license](LICENSE). The CedarLoom name and logos are not: see [their terms](LICENSES/LicenseRef-Brand.txt). [`REUSE.toml`](REUSE.toml) maps every file to its license.
