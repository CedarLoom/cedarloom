---
name: setup
description: "Sets up CedarLoom for a repository and this machine in Claude Code, Codex, Antigravity and OpenCode: by default a basic setup (the machine config, the watched repository and the labels); full adds repo config, feature and model questions, and offers of AGENTS.md, an issue template, a dev container and release config. Use when the user asks to set up, onboard, update, or audit a project's agent setup."
disable-model-invocation: true
argument-hint: "[full | agents | config | agents-md | devcontainer | release | cleanup]"
metadata:
  when: "On request, in the repository root, in one of three forms: without an argument, the basic setup, one plan and one yes; `full` for every section; a section name (`agents`, `config`, `agents-md`, `devcontainer`, `release`, `cleanup`) to rerun that section."
  writes: "Each item only after you approve it. Basic: the keys the machine config lacks (`hosts` and the model roles for the agents it finds, and the current repository's `watch` entry) and the CedarLoom labels the repository lacks. Full and its sections: the machine config (`~/.config/cedarloom/cedarloom.json`, or under `$XDG_CONFIG_HOME`) with the model roles, the features, the mode and the watcher's settings and, for a local repo config, its `repos` section; a committed `cedarloom.json` for a shared repo config; `AGENTS.md` (commands, repo rules, code, tests, first-class targets, footgun docs, pointers, and the lines of the plugin's `instructions/project.md` you pick) and, with Claude Code, `CLAUDE.md` with only `@AGENTS.md`, where `AGENTS.md` is new (into an existing `AGENTS.md`, only the parts you pick); with Claude Code, where nothing says how to run the app, `.claude/skills/verify/SKILL.md`; short footgun docs under `docs/agents/`; the dev container configuration; where the repository releases, `.github/workflows/release.yml`, `release-please-config.json` and `.release-please-manifest.json`; `.github/ISSUE_TEMPLATE/work.md` where the repository has no issue templates, and the CedarLoom labels the repository lacks; and the removals you confirm when the skill lists other agent configuration: skills, plugin and marketplace entries, MCP servers, hooks, other agent rules files and tool folders."
---

# Setting up projects

Run in the repository root. $ARGUMENTS (Codex: the text after the skill name) picks the form:
- None: the [basic setup](basic.md), and nothing below.
- `full`: every section below.
- A section: [Agent selection](#agent-selection), that section, then [Warnings](#5-warnings), by the process below. `agents`: the `models` part of [Machine config](config.md#machine-config) with the new selection. `config`: the deploy-on-merge question of [3](#3-agentsmd-and-claudemd), then [4](#4-cedarloom-config-ask). `agents-md`: [1](#1-stack), the question of [2](#2-where-the-agent-runs-ask) without its dev container offer, and [3](#3-agentsmd-and-claudemd) without its release offer; a `sensitivePaths` answer goes into the repo config as in [4](#4-cedarloom-config-ask). `devcontainer`: [1](#1-stack) and [2](#2-where-the-agent-runs-ask) with its offer; the report names `agents-md` where the Commands need the `devcontainer exec` prefix. `release`: [1](#1-stack) and [release.md](release.md). `cleanup`: [6](#6-other-configuration-ask).
- Anything else: name the forms and stop.

On a repository or machine that already has CedarLoom config, devcontainer configuration or `AGENTS.md`, every step compares the current state with what it would create and proposes only the differences. Setup writes CedarLoom's configs and nothing else CedarLoom-specific into the repository; each other file is an offer the user accepts or declines.

Process: plan first, then apply. Its questions and approvals go to the user in the session only while the user allows terminal questions; otherwise the Read only phase puts them with your recommendations into the plan, and the run stops before Apply.
- **Read only.** Run every section below up to [Other configuration](#6-other-configuration-ask) as detection and comparison, including their questions (agent selection, stack confirmation, steps marked "ask") and the warnings. Write, install, and remove nothing. Do not build or start a container.
- **Plan.** The warnings, then one list of files created, changed, or removed, each with its new text or diff (each config among them), packages added to the image, container build or rebuild, integrations enabled or disabled, labels and pull requests created on the hosted repository, and skipped steps with the reason. Mark destructive items: overwriting or removing files, config entries, or skills, and removing or rebuilding a container. Ask: apply all, a subset, or cancel. A warning blocks no item.
- **Apply.** Apply only approved items, including container launch and verification. Right before each destructive item, show the diff or list and ask again.
- **Review and report.** Run [Review](#7-review), then [Report](#8-report).

Never run sudo or AUR installs (give the user the command). Outside the repository, write only the machine config: change nothing else at user scope (the user's settings, rules, plugins and skills). When another user-scope step is needed (the CedarLoom plugin is missing for a selected agent, for example), stop and give the user the command.

## Agent selection

Detect `claude`, `codex`, `agy` (Antigravity) and `opencode` with `command -v`, ask which installed agents the user uses for this project (any of Claude Code, Codex, Antigravity and OpenCode, or none), and reuse an explicit selection already given for this project in the session. Do not install agent CLIs or infer usage from installation. Report missing requested agents. For Antigravity, `agy plugin list --json` lists `cedarloom` when the plugin is installed, else the project has it in `.agents/plugins/cedarloom`; neither means the plugin is missing, and its install is `agy plugin install https://github.com/CedarLoom/cedarloom/tree/stable/plugins/cedarloom` ([Antigravity](https://github.com/CedarLoom/cedarloom/blob/main/README.md#antigravity)). For OpenCode, `plugins` in `$XDG_CONFIG_HOME/opencode/opencode.json` (`~/.config` when the variable is unset or not absolute) names the plugin folder when installed ([OpenCode](https://github.com/CedarLoom/cedarloom/blob/main/README.md#opencode)). If none are selected, stop without changes.

Scope every step, including updates and cleanup, to selected agents; leave unselected agents' files and integrations in place.

## 1. Stack

Identify languages, frameworks, and infrastructure tools from build files, dependency manifests, config files, and file extensions. Count only technologies the repository contains code or config for (not ones its docs merely mention), and skip a language with fewer than about 10 files unless it is the main one. Show the list. The user confirms or edits it.

## 2. Where the agent runs (ask)

Commands in `AGENTS.md` that already run through `devcontainer exec`, or an agent already running in the container, give the answer. Otherwise ask, recommending the first:
- `container`: the agent and the project commands run in the dev container.
- `host-agent`: the agent on the host, project commands in the dev container.
- `host`: no container.

For Antigravity, follow [its rules](devcontainer.md#antigravity). For `container` and `host-agent`, offer the dev container: [devcontainer.md](devcontainer.md).

## 3. AGENTS.md and CLAUDE.md

A repository without an `AGENTS.md` gets the offer of it, and with Claude Code selected of `CLAUDE.md`, both committed. `AGENTS.md`, short, in this order:
1. `## Commands`: the real install, build, test, lint, format and run commands, and the changed-files check: the command CI runs for the changed files, or the closest local one. Each is written as it runs: for `host-agent` with the `devcontainer exec --workspace-folder .` prefix and a line that says so; for `container` bare, with a line on starting the agent with `devcontainer exec --workspace-folder . <agent>`. Verify each where it runs, when local, read-only, and under a minute; never run network, SSH, or deploy commands merely to verify documentation. One line `Never run <command>: <what it does>` per command whose run reaches outside the repository (an install script that writes outside it, a release script with `--publish`), linking its footgun doc: agents read a footgun doc before changing an area, not before running a command.
2. The lines of [instructions/project.md](../../instructions/project.md) the user picks, each offered alone; they point at the sections below, so a line that names a section is offered only where `AGENTS.md` has or gets that section.
3. `## Repo rules`, when the repository has any: what is critical or elevated here beyond the generic risk classes (paths, data, devices, money), each deviation from a working-rule default with its reason, and what its public text must not name.
4. `## Code`, with what the code shows: the reuse order, a table of the layers with what each may import, and the naming. Add the stack with its build form. Name the gates the project runs that check them (a linter, an import or duplication check).
5. `## Tests`, when the repository has its own test rules: what gets a test, at which layer, what stays untested.
6. `## Every change considers`: the first-class targets every change keeps working (platforms, runtimes, entry points such as a CLI, a server or a UI, browsers or devices, languages), then one link per risky area to a short footgun doc (for example git and child processes, platform paths). Link an existing doc; write a missing one under `docs/agents/`, a few lines on what goes wrong and how to avoid it, only for a risk the code shows.
7. `## Pointers`: `docs/agents/` (domain, issue tracker, triage labels), the styleguide and design tokens of a project with a UI, and other docs an agent needs. Link deeper docs instead of copying them.

Deploy on merge (ask): list the workflows that deploy or publish on a push to the default branch (for example GitHub Pages on changes under `docs/` or `site/`): a reviewed merge then publishes, and merge steps read the diff, not the workflows. Ask per workflow, recommending the first: its trigger paths go into the repo config's `sensitivePaths` ([config.md](config.md#repo-config)), so the owner merges each change to them, or its deploy is part of a normal merge, said in one line under Commands and in its footgun doc. Entries are literal folders or files, never globs: `docs/**/*.md` becomes `docs/`. A workflow whose trigger no literal entry covers (no `paths:` filter, or a root-level glob such as `*.md`): offer only the second option, and say that merging left off in the machine config keeps its deploys the owner's.

Releases: where the repository releases (tags, GitHub Releases, npm packages, Pages from a release), offer [release.md](release.md).

Conventions found in the code that differ from the stack defaults go in one line each under Code, Commands or Pointers. One line under Pointers names the convention for commit subjects and pull request titles: the project's own (a contributing guide, the history), else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/). No project summary or folder layout.

The plan keeps a project skill on how to run the app (a UI, a CLI, a service). With Claude Code selected and neither such a skill nor a doc on it: propose a committed `.claude/skills/verify/SKILL.md`, a few lines on how to start the app, drive it as a user does and observe the result.

`CLAUDE.md` beside a new `AGENTS.md`, when Claude Code is selected: exactly `@AGENTS.md`. Claude Code reads `AGENTS.md` on its own only without a `CLAUDE.md`, and the import keeps one source of instructions (https://code.claude.com/docs/en/memory). Move any other content of an existing `CLAUDE.md` into `AGENTS.md` first, after asking.

A repository that has an `AGENTS.md`: merge nothing into it unasked, and leave `CLAUDE.md` as it is.
- Compare the layout above and the lines of `instructions/project.md` with the file's own text: sections it lacks, commands that fail or changed, lines that say something else. Show the user those differences.
- Ask with the question tool which of them to merge: multiSelect, one option per difference. Each option says what merging it changes for the repository's other contributors.
- Write only what the user picks, as items of the plan. With uncommitted changes in `AGENTS.md`, ask the user to commit them first, so `git restore AGENTS.md` undoes only the picked parts before a commit.

## 4. CedarLoom config (ask)

Follow [config.md](config.md): the repo config, committed or local, and the machine config, with the model roles, the features, the mode, the watcher's settings and its start and stop commands, the labels and the issue template.

## 5. Warnings

Read only, shown at the top of the plan and again in the report; none stops the run:
- `node <skill folder>/warnings.mts <owner/repo> [<release tag>]` (`<skill folder>` is the folder of this skill; Claude Code: `${CLAUDE_SKILL_DIR}`), with the newest release's tag, or the first tag a planned release config gives. It prints one warning per line: a gh login that is an admin of the repository, no active ruleset that blocks deleting or moving the release tags, or force pushes to and deletion of a branch `stable`, on an Apple silicon Mac a Podman machine without Rosetta, and each read that failed.
- A local repo config ([config.md](config.md#repo-config)), once.
- Each key the loader refuses or no longer knows ([config.md](config.md#current-config)).
- Always, this line: "On a machine other people use too, run agents in a sandbox or under a separate OS user."

## 6. Other configuration (ask)

List everything agent-related in the project that the plan does not create or keep:
- skills in `.claude/skills/` and `.agents/skills/`, and copies of skills a global plugin already provides
- plugin and marketplace entries in `.claude/settings*.json` (`enabledPlugins`, `extraKnownMarketplaces`), and Antigravity plugin folders in `.agents/plugins/`, each other than CedarLoom's own
- MCP servers in `.mcp.json` and `.codex/config.toml`
- hooks in `.claude/settings*.json`, `.codex/hooks.json`, the `[hooks]` table of `.codex/config.toml` and `.agents/hooks.json`
- OpenCode plugins, agents and commands in `.opencode/`, each other than CedarLoom's own
- other agent rules files (for example `.cursorrules`, `.github/copilot-instructions.md`, and `GEMINI.md` without Antigravity selected)
- a `GEMINI.md`, with Antigravity selected: Antigravity reads it beside `AGENTS.md`. Ask, recommending the first: move its lines into `AGENTS.md`, without text that repeats `AGENTS.md`, and remove it, or keep it
- spec or workflow tool folders with their skills and CI entries (for example `openspec/`, `.specify/`)
- an `AGENTS.override.md`, with Codex selected: Codex reads it instead of `AGENTS.md`. Ask, recommending the first: move its lines into `AGENTS.md`, without text that repeats `AGENTS.md`, and remove the override, or keep it

For each item, say what it is and whether it still works, checked in its execution environment: host hooks on the host, container launchers through `devcontainer exec`. A missing host binary does not make a container launcher dead. A removed skill listed in `skills-lock.json` loses its entry there too, and the file goes when no entry is left. A tool folder with open work: propose moving the open items into the issue tracker first. `AGENTS.md` and `CLAUDE.md` are updated in [AGENTS.md and CLAUDE.md](#3-agentsmd-and-claudemd), never removed.

## 7. Review

After the apply step, give the diff (`git diff` against the default branch plus untracked files, and the machine config's diff) and the plan to a review subagent. It reports each failed item with the file and line:
- Every command and tool in the touched `AGENTS.md` files exists where that file says it runs (container or host). Instructions for a tool whose skills or binary this run removed are gone.
- Statements in `AGENTS.md` that the run checked (commands, test status, build output, reproducibility) match the checks.
- Each link in a touched `AGENTS.md` resolves. `node <skill folder>/../../lint.mts` exits 0, or 1 for errors in untouched files. A new `AGENTS.md` has its sections in the order above, and a new `CLAUDE.md` is exactly `@AGENTS.md`. An existing `AGENTS.md`: its diff holds only the parts the user picked, and `CLAUDE.md` is unchanged.
- A folder `AGENTS.md` or `CLAUDE.md` added inside a docs or site source folder is excluded from that build (for example `exclude_docs` in MkDocs).
- Each removal left no folder or lock entry.
- Where step 4 followed [config.md](config.md), its Review and report checks.
- The branch merges cleanly into the default branch. Otherwise merge it in and resolve the conflicts before pushing.

Fix the findings within the approved plan. Report the others.

## 8. Report

The warnings first. Then a table of each changed file, the items removed, and steps skipped with the reason. Include the container launch result and the project checks run inside it. Report MCP/browser connections as verified, unavailable, skipped, or untested. Then give launch commands for selected host agents and the container command prefix. Where step 4 followed [config.md](config.md), its Review and report items.
