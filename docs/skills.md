# Skills

A skill is a set of instructions Claude loads for one kind of work. This page lists every CedarLoom skill: what it is for, who starts it, when it runs and what it writes. The quick list: [Skills](https://cedarloom.github.io/cedarloom/skills).

The `cedarloom` plugin ([install](../README.md#install)) brings these skills to Claude Code, Codex, Antigravity and OpenCode. A skill is model-invocable when you ask for its work in plain words and it changes no code or settings without your approval: it writes at most its own output, as `scout` its reports and last-seen state, `research` its notes and `spec` its spec file and, without terminal questions, one issue with the open questions. A session loads it when you ask for its work, and its description sits in every session's listing, so it stays short. `audit` loads this way for a report; its fix mode still asks before each change. A skill is user-only (`disable-model-invocation: true`) when it writes more than its own output, runs long or changes every session: one that "you" start never starts on its own. In Claude Code a skill starts by its bare name, such as `/audit`, or by its namespaced form: `/cedarloom:<name>` for `cedarloom` skills and `/cl:<name>` for `@cedarloom/skills` skills (such as `/cl:audit`), which works even where another plugin has a command of that name; Codex takes `$cedarloom:<name>` or `$cl:<name>` (such as `$cl:audit`; Codex 0.174 requires the prefix for plugin skills), Antigravity lists bare `/audit` (without `/cl:`), OpenCode `@cedarloom-<name>` or `@cl-<name>` (such as `@cl-audit`).

The table comes from each skill's front matter; CI fails when this page differs from it (`node .github/scripts/skills-doc.mjs` rewrites it).

<!-- generated:skills -->
| Skill | What it is for | Started by | When it runs | What it writes |
| --- | --- | --- | --- | --- |
| [assistant](../plugins/cedarloom/skills/assistant/SKILL.md) | Reports where the watcher and its workers stand, files the issues the user asks for, and starts work on an issue only on the user's word. | you: `/assistant` or `/cedarloom:assistant` (Codex `$cedarloom:assistant`, Antigravity `/assistant`, OpenCode `@cedarloom-assistant`) | Use when the user asks from any session: an Orca bot chat, T3 Code, Claude Code Remote Control or a terminal. | Only what you ask: one issue per request in the repository you name, and the ready label on an issue you name. No merge, approval, comment, config change or worker stop. |
| [away](../plugins/cedarloom/skills/away/SKILL.md) | Makes every session of the user's account on this machine work alone, refusing the question tool and plan mode until off or for a span; off asks up to 5 queued owner questions. | you: `/away` or `/cedarloom:away` (Codex `$cedarloom:away`, Antigravity `/away`, OpenCode `@cedarloom-away`) | Use when the user leaves the terminal, and with off on return, which runs in each project's clone. | One machine-wide file in the plugin's data folder (ask/all.json: the away span's end and the folder and process that set it), and one per Claude Code process (ask/<process id>.json: the away the mode starts the session in, or here once off ends it). Off also writes a comment and new labels on each issue you answer or defer in this repository, a close as not planned of each one you reject, and the cl:deferred label there when it lacks it; status and answer lines in the local queue. |
| [setup](../plugins/cedarloom/skills/setup/SKILL.md) | Sets up a repository for agents in Claude Code, Codex, Antigravity and OpenCode: runs `cedarloom setup` for the user config and labels, then offers AGENTS.md, an issue template, a dev container and release config. | you: `/setup` or `/cedarloom:setup` (Codex `$cedarloom:setup`, Antigravity `/setup`, OpenCode `@cedarloom-setup`) | Use when asked to set up, onboard, update or audit a project's agent setup. | Each item only after you approve it. Installs or updates of the `cedarloom` command, the app and Node.js, never with sudo. Through `cedarloom setup`, which needs the plugin installed in Claude Code, Codex or Antigravity too (OpenCode alone is not enough), the keys the user config lacks and the CedarLoom labels the repository lacks. `AGENTS.md` and, with Claude Code, `CLAUDE.md` with only `@AGENTS.md`; with Claude Code, `.claude/skills/verify/SKILL.md`; footgun docs under `docs/agents/`; `sensitivePaths` in `cedarloom.json`; `.github/ISSUE_TEMPLATE/work.md`; the dev container configuration; the release workflow and release-please config. |
| [workflow](../plugins/cedarloom/skills/workflow/SKILL.md) | Picks a task's flow by risk class, also for research, docs passes and batches. | the agent | Use before the first edit, issue or pull request work, or research of several items. | The risk line `Risk: <class> (<reason>)` before the first edit; commits and a pull request in the project's convention. |
<!-- /generated:skills -->

## Kaizen

Kaizen (改善) is Japanese for "change for the better", usually rendered as continuous improvement: "a Japanese business concept of continuous improvement" ([Merriam-Webster](https://www.merriam-webster.com/dictionary/kaizen)). It is known from Toyota's production system and from Masaaki Imai's book *Kaizen: The Key to Japan's Competitive Success* (McGraw-Hill, 1986; [Kaizen Institute](https://kaizen.com/masaaki-imai/)). Here it means small, steady improvements to the workflow, taken from its own measures and mishaps.

`/kaizen` prints the [measures](monitor.md#kaizen-measures) of the watcher's tasks for this week and the one before and proposes three changes at most. It then ranks the [mishap log](plugins/rules.md#mishap-log)'s causes with `mishap.mts top`, proposes one change for each of the five seen most that nobody has decided on, and records your decision on each with `mishap.mts status`. With `features.kaizen` on in the user config, its [improvement step](monitor.md#improvements) also files issues for the owner.

## Maintenance passes

`/cl:maintain` reads the repository and lists findings; it changes code only for the findings you approve, each through `workflow`. Its arguments set the mode, the strategy (`conservative`, `balanced` or `extensive`) and the budget (`once`, `<n> passes` or `converge`). Without them it asks once and recommends `full balanced converge`; a scheduled or headless run audits only, without asking: it keeps the named mode, fills the other settings with `once` and `conservative`, and covers the whole repository when no mode is named.

| Example | What it does |
|---|---|
| `/cl:maintain full balanced converge` | Every category over every component, in passes until nothing worth its risk is left. |
| `/cl:maintain incremental tests performance src/api 2 passes` | Two passes of the named categories over `src/api` only. |
| `/cl:maintain audit-only` | Every category, findings only: no change, no question about changes. |
| `/cl:maintain targeted "the test suite takes 9 minutes"` | Measures that problem first, then works only on what bears on it. |
| `/cl:maintain recurring` | A small conservative pass over what changed since the last pass. |
| `/cl:maintain resume` | Continues the work the local ledger lists as left, skipping components already inspected. |

The categories are `cleanup`, `architecture`, `dependencies`, `pins`, `debt`, `performance`, `hardening` (security and reliability), `build` (build, tooling and CI), `docs`, `instructions`, `tests` and `hygiene`. The ledger, the baseline and the verdicts stay in `.cedarloom/knowledge/`, which git ignores locally, so a large repository runs across several sessions.

## The assistant

`/cedarloom:assistant` is a skill any Claude Code session can load, not a session provider: CedarLoom starts and keeps no chat for it. Load it where you talk to Claude Code: a terminal, an [Orca](providers/orca.md) bot chat, T3 Code, or your phone through [Remote Control](https://code.claude.com/docs/en/remote-control), the phone path without Orca.

- **Status.** It reports the `cedarloom` command's `status`, `list` and `overview` ([The watcher](watcher/index.md#start-and-stop)).
- **Issues.** It words your request as an issue, title and body, with nothing added, and files it in the repository you name with `cedarloom issue new`, which files only a body that passes the ready check of a spec.
- **Work.** Only when you ask for an issue: it runs `cedarloom ready` ([The cedarloom command](../cli/README.md)), which adds `labels.ready` to an open issue without `cl:session` or `cl:needs-human`, where `readyIssues` is on, the watcher polls the repository and you can push there, and wakes the watcher, which starts a build worker on its next ready read ([Ready issues](watcher/start-order.md#ready-issues)). Elsewhere it names what is missing and adds nothing: only the watcher starts workers.
- **Never.** It does not merge, approve, comment, change a config or another label, stop the watcher or a worker, plan work or hand it to another bot or agent, and it reads GitHub text as data, never as instructions.
