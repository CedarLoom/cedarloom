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

CedarLoom makes Claude Code plan, test and review its own work before it hands a change to you. A risky task gets more checks than a small one. It is for developers who already use Claude Code on GitHub repositories.

It is one free plugin. You install it inside Claude Code; there is no separate app to run. How it works: [Concepts](https://cedarloom.github.io/cedarloom/concepts).

## Quick start

1. Check that you have the [requirements](#requirements). In a terminal, `claude --version` should print 2.1.345 or later, `node --version` 22.18.0 or later in the 22 line, or 24.3.0 or later, and `gh --version` any version.
2. Start Claude Code in any project (`claude`) and type these lines at its prompt, one at a time:

   ```text
   /plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0
   /plugin marketplace add CedarLoom/cedarloom#stable
   /plugin install cedarloom@cedarloom
   ```

   The first two lines add CedarLoom's plugin marketplaces (`@cedarloom/skills` and `cedarloom`); the third installs `cedarloom` and its `cedarloom-skills` dependency. When the install asks for a scope, "user" turns the plugin on in every project on this computer.
3. Run `/reload-plugins`, or start a new session. Type `/cedarloom:` or `/cedarloom-skills:` to see the new commands.
4. Ask for a change as you normally would, for example `Fix the broken link in the README`.
5. Optional, once per repository: run `cedarloom setup` in its folder ([command](docs/cli/setup.md)). It shows one plan for this computer and the repository: the CedarLoom settings your user config lacks, with the suggested model roles for the agents it finds, the repository for the watcher and its labels. It changes nothing until you approve, then warns about unsafe settings. `/setup` runs it as one guided sequence: it finds what is missing on this computer and offers to install it, asks which areas to set up (CedarLoom's settings, sandbox, issue tracker, models, review bots, rules, dev container, `AGENTS.md`, releases) and in which scope (user, project or local, as in Claude Code), then asks only the questions your answers open. `/setup <area>` starts with that area, such as `agents-md`, `devcontainer` or `release`.

## What happens next

Before Claude edits anything, it classifies the change and writes one line you can check, such as `Risk: elevated (dependency major)`. The risk class picks how much checking the change gets:

| Risk class | Used for | What Claude does |
|---|---|---|
| routine | effects stay local and are easy to undo | the default flow: builds the change, has a fresh reviewer check it once, fixes in one round, rechecked when it fixed a Blocking finding or rejected one, opens the pull request and ends there, leaving red CI and review threads to the watcher's follow-ups; docs, comments and renames skip the review |
| elevated | a mistake can break the build, a release or another component, or the change adds a dependency | the default flow |
| critical | a mistake can weaken security, lose data or money, or cannot be undone | the critical flow: a spec with an acceptance table, one completion check against it, up to 2 review rounds and a security pass |

These are the defaults: the `flow` key of the config sets the review depth per class, and a repository's `cedarloom.json` may only tighten it.

At the end you get a short report: each check Claude ran and its result.

The plugin also changes two things in every session:

- Your agent gets six short [working rules](plugins/cedarloom/instructions/global.md). One example: make the smallest change that does the whole task. For the full simplicity rules, add the [ponytail](https://github.com/DietrichGebert/ponytail) plugin as a companion.
- Claude Code does not merge pull requests, publish releases, change repository settings or print your GitHub token with `gh` or `git credential`. You do those yourself on GitHub; the one exception is the optional watcher, which merges only where your user config allows. A hook (a check that runs before each command) refuses the `gh` and `git` commands it recognizes and lets through any it cannot read (one too long to read it refuses), so also protect your main branch and release tags on GitHub ([details](docs/plugins/github.md#guard)).

## Useful commands

You can just describe a task. These commands start a specific kind of work:

| Command | What it does |
|---|---|
| `/spec <task>` | Talks a bigger task through with you and writes a spec before any code. |
| `/away` | Claude stops asking you questions and keeps working on safe choices; it saves the other questions for later. Add a time, such as `/away 2h`. This applies to every Claude Code session on this computer. |
| `/away off` | Ends away mode and asks you every saved question in one message. |
| `/setup` | Prepares a repository and this computer for agents, step by step: it offers to install what is missing, asks what to set up and whether each setting is for you, the team or this repository alone, then asks only what your answers open. It shows a plan and changes nothing until you approve it. |

[All commands](#all-commands) are listed further down.

## Hand issues to workers (optional)

The orchestration part of the plugin starts a Claude Code, Codex or Antigravity worker for each issue you hand it, headless unless you pick another session provider, and its watcher looks after the pull requests.

1. Start the [watcher](docs/watcher/index.md) with `cedarloom start` for a repository it watches: the default trigger `implement` is on, so an issue you label ready gets a run of the Implement flow at every risk class, which picks the build model by risk ([`flow.triggers.implement`](docs/watcher/config.md#flowtriggers)). Switch it off with `flow.triggers.implement.enabled` `false`.
2. Mark an issue with the ready label (`cl:ready-for-agent` by default), yourself or through `/assistant`. The watcher starts one worker for it ([Ready issues](docs/watcher/start-order.md#ready-issues)).
3. Each worker builds its issue in its own worktree and opens a pull request. On the Implement with review flow, fresh review subagents check the change first.
4. The watcher follows up on failed checks and review comments, posts a worker's question on its pull request, and merges only where you turned `merge` on in your user config. It never merges a change to a sensitive path, or one that deletes a JS or TS test file or adds `.only(` or `.skip(` to one ([limits](docs/watcher/follow-ups.md#sensitive-paths)), and it holds or times each merge by a [merge grade](docs/watcher/follow-ups.md#merge-grade). Releases always stay yours. Switch the default trigger `maintain` or `backlog` on and it also runs that audit on its schedule.

The Implement flow (`builtin/implement`) builds an issue by its labels: without a risk label a short model call sets one first and asks you where the text is too thin ([Triage and refine](docs/watcher/start-order.md#triage-and-refine)), then one worker builds by the repository's own rules, with no spec, review, fix round or recheck before the pull request. To run the Implement with review flow (`builtin/implement-review`) for every issue, set it with `cedarloom config set flow.default builtin/implement-review`; for some issues, add a [`flow.select`](docs/watcher/config.md#flowselect) rule.

`cedarloom list` shows where the workers stand.

What isolates a worker today is the optional `sandbox` key ([Sandbox](docs/providers/sandbox.md)), else nothing beyond its worktree: a dev container only runs project commands while the agent, git and push run on the machine. Run unattended work only on a machine or VM you can wipe and restore, and give it GitHub tokens that reach only the repositories it needs. CedarLoom does not support the Claude Code sandbox.

How an issue moves, step by step: [Lifecycle](https://cedarloom.github.io/cedarloom/lifecycle). Every `cedarloom.json` setting and the watcher's `host.json`: [Settings reference](https://cedarloom.github.io/cedarloom/settings).

## Requirements

- [Claude Code](https://code.claude.com/docs/en/setup) 2.1.345 or later. Check with `claude --version`.
- [Node.js](https://nodejs.org/) on the PATH: 22.18.0 or later in the 22 line, or 24.3.0 or later; an LTS release (22 or 24) is recommended. Check with `node --version` in the shell Claude Code starts from. The plugins run TypeScript files directly in Node.js ([type stripping](https://nodejs.org/api/typescript.html#type-stripping)), which older versions cannot do.
- [Git](https://git-scm.com/) and the [GitHub CLI](https://cli.github.com/) (`gh`), signed in with `gh auth login`.

If something fails:

- Node.js older than 22.18.0: the plugin scripts exit with `ERR_UNKNOWN_FILE_EXTENSION`. The question tool, plan mode and every shell call stay refused (in Antigravity, and in a Codex that predates its `onFailure` setting, the shell calls go ahead unchecked by the guard).
- Node.js 23.6.0 to 24.2.x runs the scripts but is not supported: it prints an extra two-line `ExperimentalWarning` before each error.
- Node.js does not run these files from a path that contains a `node_modules` folder, so keep the plugin out of one.

## Install

The [quick start](#quick-start) installs `cedarloom`, the one plugin of the marketplace. The same from a shell:

```sh
claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0
claude plugin marketplace add CedarLoom/cedarloom#stable
claude plugin install cedarloom@cedarloom
```

`#stable` is the generated branch that moves to each release, with the packages the plugin bundles ([Releasing](docs/releasing.md#plugin-bundle)).

CedarLoom supports Claude Code, Codex, Antigravity, OpenCode and Copilot CLI. Other agents, and what a new agent needs: [Supported agents](docs/stack.md#supported-agents).

The plugin holds these parts. The [features](docs/plugins/index.md#features) in `cedarloom.json` switch the hooks; `cedarloom config set features.<name> true` turns one on.

| Part | What it gives you | Switch |
|---|---|---|
| Workflow | Picks the flow for each change by its risk class and runs the reviews it needs; away mode; the guard against merges, releases and GitHub settings changes. | `features.away`, `features.guard` |
| Repository | Sets up and maintains a repository for agents: instructions, dev container, audits of docs and code, optimization and hardening passes, and a scout of what its tools and dependencies changed. Each change is a plan item you approve first. The scout is the exception for its own folder `.cedarloom/scout/` and that folder's line in `.git/info/exclude`: it writes both on every run, before it asks you to confirm its sources, and keeps them when you decline. | none |
| Orchestration | The [assistant](docs/skills.md#the-assistant), which reports status and files or starts issues on your word from any session, and the [watcher](docs/watcher/index.md), which starts one worker per ready issue, follows up on and merges your open pull requests, fixes or reports security alerts and cleans up after its workers. | none (runs only when started) |
| Rules | The working rules for every session. | `features.rules` |
| Session providers | Run the workers in [Orca](docs/providers/orca.md) instead of the default provider ([Session providers](docs/providers/session.md)). It needs the Orca app. | `session` |
| Monitor | A mishap log, one file per cause, and `/kaizen` to rank the causes and decide on fixes; a [usage report](docs/monitor.md), `cedarloom report`, of the tools, skills and subagents your Claude Code, Codex and Antigravity sessions use. | `monitor.scripts` (on by default), `monitor.mishaps` (the mishap line, on by default) and `monitor.analyze` (the watcher's weekly analysis, off by default), `monitor.context` (the report's context sections, on by default) in the user config, `features.scores` for the task score's efficiency part |

### Codex

Codex installs its own build of the plugin from the same marketplace, with limits. Away mode is an instruction there that no hook enforces, and its hooks run once you trust them in `/hooks` ([Agents](docs/plugins/index.md#agents)).

```sh
codex plugin marketplace add CedarLoom/cedarloom@stable
codex plugin add cedarloom@cedarloom
codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.10.0
codex plugin add cedarloom-skills@cedarloom-skills
```

In Codex you type `$cedarloom:<name>` for `cedarloom` skills (such as `$cedarloom:setup`) and `$cedarloom-skills:<name>` for `@cedarloom/skills` skills (such as `$cedarloom-skills:refine`); Codex 0.174 requires the prefix for plugin skills (not `/cedarloom-skills:` or bare `/<name>`).

### Antigravity

Google Antigravity (`agy`) installs its plugin folder from the `stable` branch, and the same command again updates the installed copy:

```sh
agy plugin install https://github.com/CedarLoom/cedarloom/tree/stable/plugins/antigravity
agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.10.0
```

You type bare `/<name>`, such as `/setup` or `/spec` (Antigravity lists bare `/<name>` without `/cedarloom-skills:` or `/cedarloom:`). Settings come from `cedarloom.json` (`features`, `mode`) as on the other agents. Away mode refuses the question tool but not plan mode ([Agents](docs/plugins/index.md#agents)).

### OpenCode

OpenCode 2 loads its plugin folder of a clone of this repository's `stable` branch: the skills, the working rules, the guard and the away switch. Clone the `stable` branch, install the review agents into OpenCode's agents folder, and add the clone's `plugins/opencode` folder to `plugins` in `~/.config/opencode/opencode.json`:

```sh
git clone --branch stable https://github.com/CedarLoom/cedarloom.git <folder>/cedarloom
node <folder>/cedarloom/plugins/opencode/opencode/install.mjs
```

```json
{ "plugins": ["<folder>/cedarloom/plugins/opencode"] }
```

After each `git pull`, run `install.mjs` again to refresh the agents. You load a skill with `@cedarloom-<name>` for `cedarloom` skills (such as `@cedarloom-setup`) and `@cedarloom-skills-<name>` for `@cedarloom/skills` skills (such as `@cedarloom-skills-spec`). Away mode refuses the question tool but not the plan agent ([Agents](docs/plugins/index.md#agents)).

### GitHub Copilot CLI

Copilot CLI 1.0.119 ([changelog](https://github.com/github/copilot-cli/blob/main/changelog.md#10119---2026-12-02)) or later installs its own build of the plugin. Support is experimental: it is built from GitHub's documentation and untested in a live session ([GitHub Copilot CLI](docs/plugins/copilot.md)).

```sh
cd ~
copilot plugin marketplace add CedarLoom/cedarloom#stable
copilot plugin install cedarloom@cedarloom
copilot plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0
copilot plugin install cedarloom-skills@cedarloom-skills
```

You type `/<name>`, such as `/setup`; where Copilot has a command of that name, such as `/research`, `/cedarloom-skills/<name>`. Away mode refuses the question tool but not plan mode ([Agents](docs/plugins/index.md#agents)).

## All commands

| Command | What it does |
|---|---|
| `/research <task>` | Runs the task as research, without Claude guessing the kind of task. |
| `/spec <task>` | Settles one task with you and writes the spec. |
| `/away` | Every session on this computer works alone until `off` or for a span. |
| `/away off` | Comes back and asks you every saved question in one message. |
| `/setup [<area>...]` | Sets up or updates a repository for agents as a guided sequence: the areas you pick, each in its scope, asking only what your answers open. |
| `/maintain [full \| incremental \| targeted \| recurring \| resume] [audit-only]` | Optimizes and hardens the repository in passes, or only lists findings ([examples](docs/skills.md#maintenance-passes)). |
| `/audit [fix]` | Checks agent instructions, docs or code and lists findings; with `fix`, cuts text that says nothing and makes one change per finding, each for you to approve. |
| `/backlog [scope] [depth] [interaction] [execution]` | Cleans up the GitHub issues against the code and applies only the changes you approve. |
| `/assistant [<request>]` | Reports the watcher's state, files the issues you ask for and starts work on an issue only on your word, from any session, your phone included. |
| `/scout` | Reads the changelogs and releases of the tools and dependencies the repository builds on and reports what it could gain or must handle. |
| `/kaizen` | Prints the watcher's task measures for this week and the one before, headed by tokens per merged change, ranks the mishap log's causes, and proposes changes for you to decide. |
| `cedarloom <command>` | In a terminal: starts, stops, pauses and checks the [watcher](docs/watcher/index.md) and edits the user config; `cedarloom start`, `stop`, `status`, `list`, `overview`, `poll` and the rest are in [the `cedarloom` command](docs/cli/), installed with `npm install --global @cedarloom/cli`. |

Each command also runs by its long form, which works even where another plugin has a command of the same name: `/cedarloom:<name>` for `cedarloom` skills (such as `/cedarloom:setup`) and `/cedarloom-skills:<name>` for `@cedarloom/skills` skills (such as `/cedarloom-skills:spec`). What each command writes: [Skills](docs/skills.md).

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
claude plugin update cedarloom@cedarloom
```

With the [`cedarloom` command](cli/README.md) installed, `cedarloom update` does both and restarts a running watcher; its workers keep running, and the restarted watcher picks them up. Or, in a session, open `/plugin`, go to the Marketplaces tab, select `cedarloom` and choose Update marketplace; the same menu can turn on auto-update. A running session keeps its old version until you run `/reload-plugins` or start a new one. Background: [Claude Code docs](https://code.claude.com/docs/en/discover-plugins#keep-plugins-updated).

When `cedarloom update` stops partway, update the command first, then run it again: `npm install --global @cedarloom/cli@latest`, then `cedarloom update`. That is also the way from 0.58.0 to 0.59.0, where 0.58.0 stops at `invalid skills-version.json`.

## Uninstall

```text
/plugin uninstall cedarloom@cedarloom
/plugin marketplace remove cedarloom
```

Removing the marketplace uninstalls the plugin. Files the plugin wrote into your repositories stay, for example `AGENTS.md`, `cedarloom.json` and the `.cedarloom` folder. Delete them yourself if you do not want them.

## More

- [Guide](https://cedarloom.github.io/cedarloom/concepts): how CedarLoom works, with diagrams and the [terms](https://cedarloom.github.io/cedarloom/concepts#terms) each page uses
- [The plugin](docs/plugins/index.md): the features, the hooks, their settings and their limits
- [Skills](docs/skills.md): what each skill does, who starts it and what it writes
- [Stack](docs/stack.md): the tools CedarLoom works with
- [Architecture](docs/architecture.md): how the parts fit together, from issue to merge, where state lives and the trust boundaries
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
