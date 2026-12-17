# 0016: Guided setup, scoped like Claude Code, branching on answers

## Context

The setup skill grew section by section: the `cedarloom setup` plan, then `AGENTS.md`, the dev container, the sandbox, the release config. Each section asks its own questions, so a run asks about things the user never wanted set up, and asks a sandbox question with no sandbox in sight. Nothing tells the user what is missing on the machine (Node.js, the `cedarloom` command, the app) before a step fails on it. Where a setting lands, for the user, the team or this clone, is decided per section and not shown.

Claude Code solves the same question with three scopes ([Settings](https://code.claude.com/docs/en/settings), [Plugin commands](https://code.claude.com/docs/en/plugins/cli-reference)):

| Scope | Claude Code file | Who it affects |
|---|---|---|
| user | `~/.claude/settings.json` | you, in every project on this machine |
| project | `.claude/settings.json`, committed | everyone working in the repository |
| local | `.claude/settings.local.json`, kept out of git | you, in this repository only |

The more specific scope wins: local over project over user. CedarLoom's config already has the same three layers with the same meaning: the user config `~/.config/cedarloom/cedarloom.json`, the repository's committed `cedarloom.json`, and the user config's `repos["<owner/repo>"]` section. `cedarloom config schema --json` names the scopes each key may be set in (`x-scopes`), and `cedarloom config set --scope` writes each.

## Decision

Setup runs as one guided sequence: detect, ask what to set up, ask per chosen area its scope and its questions, plan, apply, review, report.

- **Detect first, as a script.** `scripts/detect.mts` reports, as JSON, what the machine and the repository have: Node.js and the version each of the plugin, the `cedarloom` command and the app needs, the command and the app with their versions, the agents, the container engines and the dev container CLI, a dev container config, the sandbox and its runtime, the trackers, the review bots, and the instruction files. For each missing or outdated tool it names the install command. The model reads facts, never guesses them.
- **Ask what to set up first.** The first round asks which areas to set up, each area the detection finds missing recommended, and which installed agents the project uses. Only the chosen areas ask further.
- **Scope per area, from the schema.** An area that writes config asks its scope with only the scopes `x-scopes` allows for its keys, named as Claude Code names them: user (every repository on this machine), project (committed in `cedarloom.json`, shared with the team), local (this repository, only you, never committed). One allowed scope is a settled decision, not a question.
- **Branch on answers, as data.** `assets/areas.json` lists each area's questions, each with the answers that open it. `scripts/questions.mts` takes the detection and the answers so far and prints the next round as the payload of the bulk-question skill of `@cedarloom/skills` (`shape` from its 0.3.0, CedarLoom/cedarloom#1904): settled facts as decisions, open choices as questions. No sandbox opens no sandbox question; a sandbox opens the questions of that backend only. Trackers, agents, models and review bots follow the same rule.
- **Rules have the same three scopes.** user: CedarLoom's working rules and the organization file (`rules.extra`); project: a `## Repo rules` section in the committed `AGENTS.md`; local: a rules file outside the clone that `repos["<owner/repo>"].rules.extra` names, which the rules hook adds for sessions in that repository only, for every agent.
- **Installs are offers.** A missing or outdated `cedarloom` command or app is a plan item, `npm install --global <package>@<version>`, run after the user's yes. Node.js goes through the version manager the detection finds. Setup never runs `sudo`; where npm's global folder needs it, the user gets the command.
- **CedarLoom stays on the host in a dev container setup.** The watcher, the `cedarloom` command and the app run on the host. An existing dev container config is used as it is: as where project commands run (`devcontainer exec`), and, with the `podman` or `docker` sandbox, as the workers' image. Setup proposes only what CedarLoom needs from it (core dumps off). Without a config, setup offers one only where the user picks the container sandbox or wants project commands in a container.
- **Questions as one bulk text.** Each round renders through that skill and gets one reply. A round with a single question may use the question tool: setup changes the rule of [Questions](../questions.md#where-questions-go), which sends the question tool only where the user asks for it, for this case. Nobody answering: each recommendation is taken as a stated assumption and the run stops before Apply.
- **Skill name.** Texts name the skill by its short form `/setup`, so a later rename of the plugin's namespace changes no setup text.

## Consequences

- A run asks only what the user picked and what their answers open. The area list and its branches are reviewable data with tests, not prose.
- The detection is the single owner of what counts as missing; the skill text names no version.
- The local rules file reaches Codex, Antigravity and OpenCode sessions too, where Claude Code's `CLAUDE.local.md` reaches only Claude Code.
- A scope is offered only where the loader accepts the key there, so a plan never writes a key the loader refuses.

## Rejected options

- **One question per section, as before.** Asks about areas the user did not want and cannot branch across sections.
- **Branching written in the skill text.** The model follows prose branches unevenly; a script gives the same questions for the same answers and a test fails when a branch breaks.
- **`CLAUDE.local.md` as the local rules.** Claude Code only; the other agents have no local instruction file kept out of git.
- **A rules file inside the clone.** A worker or a pull request can write it, and the rules hook would add what they wrote.
- **Installing with `sudo`, or Node.js by a download script.** Changes the machine outside the user's version manager and needs a password an agent must not hold.
- **CedarLoom inside the dev container.** The watcher starts workers and containers from the host; inside a container it reaches neither.
