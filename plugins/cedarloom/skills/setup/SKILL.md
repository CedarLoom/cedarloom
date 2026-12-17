---
name: setup
description: "Sets up a repository for agents in Claude Code, Codex, Antigravity and OpenCode: runs `cedarloom setup` for the user config and labels, then offers AGENTS.md, an issue template, a dev container and release config. Use when asked to set up, onboard, update or audit a project's agent setup."
disable-model-invocation: true
argument-hint: "[agents-md | devcontainer | release]"
metadata:
  writes: "Each item only after you approve it. Installs or updates of the `cedarloom` command, the app and Node.js, never with sudo. Through `cedarloom setup`, which needs the plugin installed in Claude Code, Codex or Antigravity too (OpenCode alone is not enough), the keys the user config lacks and the CedarLoom labels the repository lacks. `AGENTS.md` and, with Claude Code, `CLAUDE.md` with only `@AGENTS.md`; with Claude Code, `.claude/skills/verify/SKILL.md`; footgun docs under `docs/agents/`; `sensitivePaths` in `cedarloom.json`; `.github/ISSUE_TEMPLATE/work.md`; the dev container configuration; the release workflow and release-please config."
---

# Setting up projects

Run in the repository root. $ARGUMENTS (Codex: the text after the skill name) picks the form, each after [Agent selection](#agent-selection):
- None: `cedarloom setup`, then every section below.
- `agents-md`: [1](#1-stack), the question of [2](#2-where-the-agent-runs-ask) without its dev container offer, and [3](#3-agentsmd-and-claudemd) without its release offer.
- `devcontainer`: [1](#1-stack) and [2](#2-where-the-agent-runs-ask) with its offer; the report names `agents-md` where the Commands need the `devcontainer exec` prefix.
- `release`: [1](#1-stack) and [release.md](references/release.md).
- Anything else: name the forms and stop.

On a repository that already has devcontainer configuration or `AGENTS.md`, every step compares the current state with what it would create and proposes only the differences. Each file is an offer the user accepts or declines.

`cedarloom setup` sets up CedarLoom itself: the keys the user config lacks (the model roles of the selected agents, the repository's `watch` entry) and the labels the repository lacks, then its warnings. It runs the plugin installed in Claude Code, Codex or Antigravity; without one, its error is the user's step. Run it as `cedarloom setup --agents <selected> --plan <plan file> </dev/null`, `<selected>` the programs of the selected agents, comma-separated (`claude,agy`), `<plan file>` a new file in a temporary folder: without a terminal it prints its plan, saves it there and applies nothing. Its install is a [detection](#detection) item. Other CedarLoom settings are `cedarloom config set` ([keys](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#keys)).

Process: plan first, then apply. Its questions and approvals go to the user in the session only while the user allows terminal questions; otherwise the Read only phase puts them with your recommendations into the plan, and the run stops before Apply.
- **Read only.** Without an argument only, `cedarloom setup --agents <selected> --plan <plan file> </dev/null`. Then the form's sections as detection and comparison. Gather their questions (stack confirmation, steps marked "ask", the `AGENTS.md` differences to merge) and ask them as one bulk text in render-only mode of the `shape` skill from `@cedarloom/skills` (`shape render <input.json>`, `decisions` omitted, with topic and confidence on each question); use the question tool only when the user asks for it. Write, install, and remove nothing but the plan file. Do not build or start a container.
- **Plan.** Without an argument, the warnings `cedarloom setup` printed and its plan as one item. Then one list of files created, changed, or removed, each with its new text or diff, packages added to the image, container build or rebuild, and skipped steps with the reason. Mark destructive items: overwriting or removing files, and removing or rebuilding a container. Ask: apply all, a subset, or cancel. A warning blocks no item.
- **Apply.** Apply only approved items: `cedarloom setup --apply <plan file>` for its item, which applies nothing when its plan changed since and saves no new one: run the Read only command again to save the new plan, show it and ask again, then apply that file; the files, container launch and verification. Right before each destructive item, show the diff or list and ask again.
- **Review and report.** Run [Review](#review), then [Report](#report).

Never run sudo or AUR installs (give the user the command). Outside the repository, change nothing but through `cedarloom setup` and the approved installs of [detection](#detection). Any other user-scope step: stop and give the user the command.

## Detection

First `node <skill folder>/scripts/detect.mts` (Claude Code: `${CLAUDE_SKILL_DIR}`): facts each step reads. Before Read only, offer each `install` it names (`app.nodeInstall` with the app alone), run the approved ones, then rerun it (a new Node.js needs a new session); a URL or `nvm` line is the user's step. If it cannot start, Node.js is missing or too old: name the README's requirements and stop.

## Agent selection

Take the installed agents from [detection](#detection), ask which of them the user uses for this project (reuse a selection given earlier in this session). Do not install agent CLIs or infer usage from installation. If none are selected, stop without changes. Scope every step to selected agents; leave unselected agents' files in place.

## 1. Stack

Identify languages, frameworks, and infrastructure tools from build files, dependency manifests, config files, and file extensions. Count only technologies the repository contains code or config for (not ones its docs merely mention), and skip a language with fewer than about 10 files unless it is the main one. Show the list. The user confirms or edits it.

## 2. Where the agent runs (ask)

Commands in `AGENTS.md` that already run through `devcontainer exec`, or an agent already running in the container, give the answer. Otherwise ask. Where the repository has a dev container configuration (`.devcontainer/` or `.devcontainer.json`), and in the `devcontainer` form, recommend in this order:
- `container`: the agent and the project commands run in the dev container.
- `host-agent`: the agent on the host, project commands in the dev container.
- `host`: no container.

Without either, recommend `host` first, then `container`, then `host-agent`: the watcher's workers run their agent on the host either way.

With `host` and Claude Code selected, offer the user config's `sandbox` key as `"srt"`. It sandboxes the watcher's Claude workers of the plain session provider in every watched repository, and they reach no container engine. So offer it only when the user confirms that no watched repository's workers need a dev container. [Sandbox](https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/sandbox.md) names the srt install and the credentials. The install, the credentials and then `cedarloom config set sandbox srt` are the user's steps. The plan and the report name them: a worker start refuses until all are in place.

For Antigravity, follow [its rules](references/devcontainer.md#antigravity). For `container` and `host-agent`, offer the dev container: [devcontainer.md](references/devcontainer.md).

## 3. AGENTS.md and CLAUDE.md

Follow [agents-md.md](references/agents-md.md), with the project lines of [assets/project.md](assets/project.md) and the issue template [assets/work.md](assets/work.md): the offer of `AGENTS.md` and, with Claude Code, `CLAUDE.md`, the deploy on merge question, the issue template and the skill on how to run the app.

Releases: where the repository releases (tags, GitHub Releases, npm packages, Pages from a release), offer [release.md](references/release.md).

## Review

After the apply step, give the diff (`git diff` against the default branch plus untracked files) and the plan to a review subagent. It reports each failed item with the file and line:
- Every command and tool in the touched `AGENTS.md` files exists where that file says it runs (container or host).
- Statements in `AGENTS.md` that the run checked (commands, test status, build output, reproducibility) match the checks.
- Each link in a touched `AGENTS.md` resolves. `node <skill folder>/../../lint.mts` (`<skill folder>` is the folder of this skill; Claude Code: `${CLAUDE_SKILL_DIR}`) exits 0, or 1 for errors in untouched files. A new `AGENTS.md` has its sections in the order of [agents-md.md](references/agents-md.md), and a new `CLAUDE.md` is exactly `@AGENTS.md`. An existing `AGENTS.md`: its diff holds only the parts the user picked, and `CLAUDE.md` is unchanged.
- A folder `AGENTS.md` or `CLAUDE.md` added inside a docs or site source folder is excluded from that build (for example `exclude_docs` in MkDocs).
- The branch merges cleanly into the default branch. Otherwise merge it in and resolve the conflicts before pushing.

Fix the findings within the approved plan. Report the others.

## Report

Without an argument, the warnings first, then what `cedarloom setup` applied and the steps it named as the user's. Then a table of each changed file, and steps skipped with the reason. Include the container launch result and the project checks run inside it. Report MCP/browser connections as verified, unavailable, skipped, or untested. Then give launch commands for selected host agents and the container command prefix, and with Claude Code the watcher's `cedarloom start` and `cedarloom stop`.
