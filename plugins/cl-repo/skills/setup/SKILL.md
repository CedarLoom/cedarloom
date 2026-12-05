---
name: setup
description: "Sets up or updates a repository's agent setup for Claude Code and Codex: the CedarLoom rules block, the project bot policy file, the devcontainer configuration and where the agent runs, the project parts of AGENTS.md, the project bots, other project configuration to remove. Use when the user asks to set up, onboard, update, or audit a project's agent setup."
disable-model-invocation: true
metadata:
  writes: "After you approve its plan: the CedarLoom block (repository rules, where commands run) in `AGENTS.md`, or in `CLAUDE.local.md` for a local setup; `AGENTS.md` (commands, repo rules, tests, first-class targets, footgun docs, pointers) and `CLAUDE.md` with only `@AGENTS.md`, both committed, where `AGENTS.md` is new or holds the block (into a committed `AGENTS.md` without the block, only the parts you pick, and `CLAUDE.md` stays as it is); where the repository releases: `.github/workflows/release.yml` (the release job and, for npm packages, a call of the shared npm publish workflow of LandinHaus/workflows), `release-please-config.json` and `.release-please-manifest.json`, committed; where the cl-orchestration plugin is installed: the project bot's `cedarloom.json` from the preset or the custom answers you pick and an empty `docs/agents/worker-rules.md` where they are absent, a pull request that changes an existing `cedarloom.json` to them, and with the bots the samples of the worker limit measure in the host lock folder, and `.github/ISSUE_TEMPLATE/work.md` where the repository has no issue templates and `.github/CODEOWNERS` where it has no CODEOWNERS file, committed, and the CedarLoom labels the repository lacks; with Claude Code, where nothing says how to run the app, `.claude/skills/verify/SKILL.md`, committed; with the project bots, a committed `docs/agents/bots.md`, the files in each bot's home, its clone and automations (you press Create bot for each bot); the dev container configuration; short footgun docs under `docs/agents/`; and the removals you confirm when the skill lists other agent configuration: skills, plugin and marketplace entries, MCP servers, hooks, other agent rules files and tool folders."
---

# Setting up projects

Run in the repository root. On a repository that already has devcontainer configuration, `AGENTS.md`, the CedarLoom block or `docs/agents/`, every step compares the current state with what it would create and proposes only the differences.

Process: plan first, then apply. Its questions and approvals go to the user in the session only while the user allows terminal questions; otherwise the Read only phase puts them with your recommendations into the plan, and the run stops before Apply.
- **Read only.** Run every section below up to [Other configuration](#7-other-configuration-ask) as detection and comparison, including their questions (agent selection, stack confirmation, steps marked "ask"). Write, install, and remove nothing. Do not build or start a container.
- **Plan.** One list of files created, changed, or removed, each with its new text or diff (the block and the policy file among them), packages added to the image, container build or rebuild, integrations enabled or disabled, labels and pull requests created on the hosted repository, and skipped steps with the reason. Mark destructive items: overwriting or removing files, config entries, or skills, and removing or rebuilding a container. Ask: apply all, a subset, or cancel.
- **Apply.** Apply only approved items, including container launch and verification. Right before each destructive item, show the diff or list and ask again.
- **Review and report.** Run [Review](#8-review), then [Report](#9-report).

Never run sudo or AUR installs (give the user the command). Project steps only: change nothing at user scope (the user's settings, rules, plugins and skills). When a user-scope step is needed (the CedarLoom plugin is missing for a selected agent, for example), stop and give the user the command.

## Agent selection

Detect `claude` and `codex` with `command -v`, ask which installed agents the user uses for this project (Claude Code, Codex, both, or neither), and reuse an explicit selection already given for this project in the session. Do not install agent CLIs or infer usage from installation. Report missing requested agents. If none are selected, stop without changes.

Scope every step, including updates and cleanup, to selected agents; leave unselected agents' files and integrations in place.

## 1. Stack

Identify languages, frameworks, and infrastructure tools from build files, dependency manifests, config files, and file extensions. Count only technologies the repository contains code or config for (not ones its docs merely mention), and skip a language with fewer than about 10 files unless it is the main one. Show the list. The user confirms or edits it.

## 2. Where the agent runs (ask)

A block that already has a line of [Where commands run](project-rules.md#where-commands-run) gives the answer. Without one, ask, recommending the first:
- `container`: the agent and the project commands run in the dev container.
- `host-agent`: the agent on the host, project commands in the dev container.
- `host`: no container.

For `container` and `host-agent`, follow [devcontainer.md](devcontainer.md). Otherwise skip it.

## 3. The CedarLoom block

The block is the text [project-rules.md](project-rules.md) describes, between a line `<!-- cedarloom start -->` and a line `<!-- cedarloom end -->`. Its text is the file's, never edited by hand; the repository's own rules go outside it.

- Shared: in `AGENTS.md`, committed, where the repository has no `AGENTS.md` or its `AGENTS.md` holds the block, or the user picks "the whole block, committed" in [AGENTS.md and CLAUDE.md](#4-agentsmd-and-claudemd).
- Local, otherwise: in `CLAUDE.local.md`, when Claude Code is selected. It starts with `@AGENTS.md` unless `CLAUDE.md` already imports it, and gets a line in `$(git rev-parse --git-path info/exclude)` unless `git check-ignore -q CLAUDE.local.md` succeeds. An exclude line does not ignore a tracked file: when `git ls-files --error-unmatch CLAUDE.local.md` succeeds, write nothing and ask the user how to proceed. A local setup gives Codex no block: say so in the report.
- An existing CedarLoom block: change only the text between its markers.

## 4. AGENTS.md and CLAUDE.md

A repository without an `AGENTS.md`, or whose `AGENTS.md` holds the block, gets both, committed. `AGENTS.md`, short, in this order:
1. `## Commands`: the real install, build, test, lint, format and run commands, and the changed-files check the block's push rule names (the command CI runs for the changed files, or the closest local one). Verify each where the block says commands run, when local, read-only, and under a minute; never run network, SSH, or deploy commands merely to verify documentation. One line `Never run <command>: <what it does>` per command whose run reaches outside the repository (an install script that writes outside it, a release script with `--publish`), linking its footgun doc: agents read a footgun doc before changing an area, not before running a command.
2. The block.
3. `## Repo rules`, when the repository has any: what is critical or elevated here beyond the generic risk classes (paths, data, devices, money), each deviation from a working-rule default with its reason, and what its public text must not name.
4. `## Tests`, when the repository has its own test rules: what gets a test, at which layer, what stays untested.
5. `## Every change considers`: the first-class targets every change keeps working (platforms, runtimes, entry points such as a CLI, a server or a UI, browsers or devices, languages), then one link per risky area to a short footgun doc (for example git and child processes, platform paths). Link an existing doc; write a missing one under `docs/agents/`, a few lines on what goes wrong and how to avoid it, only for a risk the code shows.
6. `## Pointers`: `docs/agents/` (domain, issue tracker, triage labels), the styleguide and design tokens of a project with a UI, and other docs an agent needs. Link deeper docs instead of copying them.

Deploy on merge (ask): list the workflows that deploy or publish on a push to the default branch (for example GitHub Pages on changes under `docs/` or `site/`): a reviewed merge then publishes, and merge steps read the diff, not the workflows. Ask per workflow, recommending the first: its trigger paths stay owner-only (`merge.ownerOnlyPaths`, [policy.md](policy.md); only where step 5 runs), or its deploy is part of a normal merge, said in one line under Commands and in its footgun doc. Owner-only entries are literal folders or files, never globs: `docs/**/*.md` becomes `docs/`. A workflow whose trigger no literal entry covers (no `paths:` filter, or a root-level glob such as `*.md`): offer only the second option, and name the Careful preset ([policy.md](policy.md#presets)) as the way to keep its deploys the owner's.

Releases: where the repository releases (tags, GitHub Releases, npm packages, Pages from a release), follow [release.md](release.md).

Conventions found in the code that differ from the stack defaults go in one line each under Commands or Pointers. One line under Pointers names the convention for commit subjects and pull request titles: the project's own (a contributing guide, the history), else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/). No project summary or layout. Update: compare each part, fix failing or changed commands, and after asking remove a project summary or layout section and hand-written lines that repeat or contradict a rule of the block or repeat one of the working rules, the latter only when every session that reads the file gets them from the cl-skills plugin (its `rules` option on). The workflow skill reads a `Depth minimum:` line and no `Default tier:` line: after asking, turn a hand-written `Default tier: <tier>` line into `Depth minimum: <depth>` outside the block, with `full` as `deep`.

The plan keeps a project skill on how to run the app (a UI, a CLI, a service). With Claude Code selected and neither such a skill nor a doc on it: propose a committed `.claude/skills/verify/SKILL.md`, a few lines on how to start the app, drive it as a user does and observe the result.

`CLAUDE.md` beside that `AGENTS.md`, when Claude Code is selected: exactly `@AGENTS.md`. Claude Code reads `AGENTS.md` on its own only without a `CLAUDE.md`, and the import keeps one source of instructions (https://code.claude.com/docs/en/memory). Move any other content into `AGENTS.md` first, after asking.

A repository that commits an `AGENTS.md` without the block: merge nothing into it unasked, and leave `CLAUDE.md` as it is.
- Compare the block's rules and the layout above with the file's own text: rules the file lacks, rules that say something else, sections it lacks. Show the user those differences.
- Ask with the question tool which of them to merge into `AGENTS.md`: multiSelect, one option per difference or group of rules, plus "the whole block, committed". Each option says what merging it changes for the repository's other contributors.
- Write only what the user picks, outside the block, as items of the plan. With uncommitted changes in `AGENTS.md`, ask the user to commit them first, so `git restore AGENTS.md` undoes only the picked parts before a commit. The whole block picked: the shared setup. Otherwise the block stays local.

## 5. Project bot policy

Where the cl-orchestration plugin is installed, follow [policy.md](policy.md): the preset or custom answers and the project bot's policy file, the worker limits, the CedarLoom labels, the issue template and the code owners. Its `<skill folder>` is this skill's folder (Claude Code: `${CLAUDE_SKILL_DIR}`). Otherwise skip the step, naming why.

## 6. Bots (ask)

The bots that work this repository's labeled issues (a project bot per project and a cleanup bot per host) come with the cl-orchestration plugin. Where it is installed, ask whether to set them up, recommending yes where `cedarloom.json` exists or is proposed. Yes: take the Setup steps of `<coordinate skill folder>/setup-bots.md` in Read only, Plan and Apply. Its plan items include the committed `docs/agents/bots.md`. Setup creates no bot: the user creates each one. Otherwise skip the step, naming why.

## 7. Other configuration (ask)

List everything agent-related in the project that the plan does not create or keep:
- skills in `.claude/skills/` and `.agents/skills/`, and copies of skills a global plugin already provides
- plugin and marketplace entries in `.claude/settings*.json` (`enabledPlugins`, `extraKnownMarketplaces`)
- MCP servers in `.mcp.json` and `.codex/config.toml`
- hooks in `.claude/settings*.json`, `.codex/hooks.json` and the `[hooks]` table of `.codex/config.toml`
- other agent rules files (for example `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`)
- spec or workflow tool folders with their skills and CI entries (for example `openspec/`, `.specify/`)
- an `AGENTS.override.md`: Codex reads it instead of `AGENTS.md`. Remove a rules block in it; the file goes when nothing else is in it. When the user's own lines remain, ask, recommending the first: move them into `AGENTS.md` outside the block, without text that repeats `AGENTS.md`, and remove the override, or keep the override with the CedarLoom block added

For each item, say what it is and whether it still works, checked in its execution environment: host hooks on the host, container launchers through `devcontainer exec`. A missing host binary does not make a container launcher dead. A removed skill listed in `skills-lock.json` loses its entry there too, and the file goes when no entry is left. A tool folder with open work: propose moving the open items into the issue tracker first. `AGENTS.md` and `CLAUDE.md` are updated in [AGENTS.md and CLAUDE.md](#4-agentsmd-and-claudemd), never removed.

## 8. Review

After the apply step, give the diff (`git diff` against the default branch plus untracked files, and in a local setup the ignored files from `git status --ignored`) and the plan to a review subagent (Claude Code: the Agent tool, Codex: a subagent). It reports each failed item with the file and line:
- Every command and tool named in the touched `AGENTS.md` files exists where that file says it runs (container or host). Instructions for a tool whose skills or binary this run removed are gone.
- Statements in `AGENTS.md` that the run checked (commands, test status, build output, reproducibility) match what the checks showed.
- Each link in a touched `AGENTS.md` resolves. An `AGENTS.md` that holds the block has Commands, the block, Repo rules and Tests where present, Every change considers and Pointers in that order, and `CLAUDE.md` is exactly `@AGENTS.md`. A committed `AGENTS.md` without the block: its diff holds only the parts the user picked, and `CLAUDE.md` is unchanged.
- The text between the block's markers is the one [project-rules.md](project-rules.md) gives for the chosen answer, and the block appears once in the file. A local `CLAUDE.local.md` is ignored by git.
- A new or changed `docs/agents/bots.md` is the text the first paragraph of `setup-bots.md` names, its placeholder definitions as written, with no local path and no relative link, and each bot home file is valid JSON or the text `setup-bots.md` gives.
- A folder `AGENTS.md` or `CLAUDE.md` added inside a docs or site source folder is excluded from that build (for example `exclude_docs` in MkDocs).
- Each removal left no folder or lock entry.
- Where step 5 followed [policy.md](policy.md), its Review and report checks.
- The branch merges cleanly into the default branch. Otherwise merge the default branch in and resolve the conflicts before pushing.

Fix the findings within the approved plan. Report the others.

## 9. Report

Give a table of each changed file, the items removed, and steps skipped with the reason. Include the container launch result and the project checks run inside it. Report MCP/browser connections as verified, unavailable, skipped, or untested. Then give launch commands for selected host agents and the container command prefix. With bots: each bot created or waiting for Create bot, each bot's guard test result and each automation created or held back, with the reason. Where step 5 followed [policy.md](policy.md), its Review and report items.
