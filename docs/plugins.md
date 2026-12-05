# The plugins

This is the reference for what the CedarLoom plugins do without being asked. They do it through hooks: small scripts Claude Code runs before a command or when a session starts. A hook refuses the command or adds text to the session. The page covers each hook, its settings and its limits. Read it when you want to change a setting or need to know exactly what a guard refuses. To install CedarLoom, start with [Get started](../README.md); for the commands you type, see [Skills](skills.md).

It also covers which model each step uses (the model map), the workflow scripts and Code Mode. Last comes the filter for untrusted issue and pull request text.

| Plugin | Hooks | Settings |
|---|---|---|
| `cl-workflow` | [Terminal questions](#terminal-questions), [GitHub guard](#github-guard) | `mode` |
| `cl-orchestration` | none | none |
| `cl-repo` | none | none |
| `cl-skills` | [Working rules](#working-rules) | `rules` |

Every hook runs `node`, so Node.js must be on the PATH, in a version the [README](../README.md#requirements) names. Codex runs the working rules hook, but neither the terminal-questions hooks nor the GitHub guard. Set options with `/plugin` (Installed tab, Configure options) or under `pluginConfigs` in `$HOME/.claude/settings.json`, then start a new session.

## Working rules

- cl-skills adds the working rules in [rules/global.md](../plugins/cl-skills/rules/global.md) to the context of each session, at `SessionStart` on startup, `/clear` and compaction (a resumed session keeps its earlier copy).
- Subagents get no copy and work from their brief and agent definition.
- For the full simplicity rules, the [ponytail](https://github.com/DietrichGebert/ponytail) plugin works as a companion.
- cl-workflow and cl-repo depend on cl-skills ([Dependencies](https://code.claude.com/docs/en/plugins/dependencies)): cl-workflow's skills name a working-rules section where they need the rule instead of repeating it, and the cl-repo rules block in `AGENTS.md` holds only what the working rules leave to the project.
- The option `rules` set to `false` turns them off in Claude Code. A missing or unreadable file adds nothing and never blocks a start: the hook shows a warning that names the file (`systemMessage`) and writes it to stderr. cl-workflow then runs without the rules its texts name, the risk classes among them.
- A subagent, and a session without cl-skills or with `rules` off, reads the cl-repo block without the working rules.
- Codex runs the same hook once you trust it in `/hooks`, with an `additionalContextLimit` of 4,000 tokens so the text arrives whole ([Codex hooks](https://learn.chatgpt.com/docs/hooks)); Codex has no plugin options, so leaving the hook untrusted turns the rules off there.

## Terminal questions

With cl-workflow on, the agent may use the question tool (`AskUserQuestion`) and plan mode (`EnterPlanMode`) until you go away.

- The option `mode` sets how a session starts: `here` (default) or `away`; any other value starts away. A job or bot sets it in user settings or a `--settings` file (project settings do not set plugin options). Merge the `pluginConfigs` key into the existing settings object rather than replacing the file:

  ```json
  {
    "pluginConfigs": { "cl-workflow@cedarloom": { "options": { "mode": "away" } } }
  }
  ```
- `/cl-workflow:away` takes every session of this plugin install on this machine away at once, bots' and workers' included, and each that starts or resumes meanwhile, until `/cl-workflow:away off`; `30` or `30m` (minutes), `2h` or `until 07:30` (local time, the next such time) set an end, where the away ends on its own. A span that ends before the current away, or text it cannot read, changes nothing. Each away line names the folder and process that set it. `off` typed in any interactive session, an Orca chat included, ends the away of every session, and the away the mode started that session in; a session the mode started away elsewhere stays away until `off` there. The command sets the away in any session where it expands, a headless one too (`claude -p` or a stream-json message); only an `off` in a session a person answers in ([owner questions](#owner-questions)) ends it. The hook cannot tell a prompt you type from one a host types for you: a bot's or a worker's session reads as interactive too, so an `off` that reaches its prompt ends every session's away. A bot that hears you are leaving or back, such as an assistant bot that tracks the bot fleet, replies with the command (`/cl-workflow:away 2h`, or `off`) for you to type there or in any session.
- While away, the `PreToolUse` hook refuses both, giving the rule as its reason: open questions with recommendations go where the task brief sends them, else into one issue per task in the project's tracker, else the report; safe, reversible recommendations are taken and the work goes on; no chat-text interviews. It does the same in a session nobody answers in ([owner questions](#owner-questions)), and when it cannot start ([`onFailure: "block"`](https://code.claude.com/docs/en/hooks#block-the-action-when-a-hook-fails)).
- `/cl-workflow:away off` comes back and asks up to 5 [owner questions](#owner-questions), then says how many remain; when already here, it only asks them.
- A `SessionStart` hook starts a new process or a resumed conversation in the mode and, while away or where the entrypoint shows nobody answers (`CLAUDE_CODE_ENTRYPOINT` unset or `sdk-*`), adds the state as one line; here, it adds nothing. `/clear`, compaction and a fork keep it. A `UserPromptExpansion` hook sets the state when a prompt's command expands ([hooks reference](https://code.claude.com/docs/en/hooks#userpromptexpansion)), so the same text in a scheduled task, a `/loop` iteration or another session's message sets nothing.
- The state is one machine-wide file (`ask/all.json`) and one file per Claude Code process (`ask/<CLAUDE_PID>.json`: the away the mode started it in, or here once `off` ended it) in the plugin's data folder, `~/.claude/plugins/data/<id>/`, one per plugin install and user account ([plugins reference](https://code.claude.com/docs/en/plugins-reference#environment-variables)). A process file it cannot read, or none where the mode is not `here`, means away until off; a machine-wide file it cannot read means away until off, none means no machine-wide away whatever the mode. A session under another OS user, in a container with its own home, with another Claude Code config folder (`CLAUDE_CONFIG_DIR`) or with a copy loaded by `--plugin-dir` (its own id, `cl-workflow@inline`) does not see the machine-wide file. `CLAUDE_PID` is set in the Bash tool too, so a model could change the state by writing or deleting a file.
- On Windows (untested) the hooks start `node` without a shell, so `node.exe` itself must be on the PATH: with only a `.cmd` or `.bat` shim, `/cl-workflow:away` cannot keep its state.
- `disableAllHooks` turns the hooks off.

## Owner questions

A repository's project bot files an owner question in the approval layout:

- as an issue labeled `cl:needs-human` in the repository, when it has issues on;
- else in the local queue, `.cedarloom/questions/<project>-<n>.md` in the project bot's home, kept out of git: where a `.gitignore` pattern re-includes the queue folder, `approval.mjs file` files nothing and exits 2.

Use a private repository: on a public one the question is public, and the project bot warns before its first start and in its report.

| Label | Meaning |
| --- | --- |
| `cl:plan` | CedarLoom may read and plan the issue and ask on it; no work starts |
| `cl:ready-for-agent` | the project bot may start the issue (default `startLabel`); an answered question gets it, an approval never does ([approvals](../plugins/cl-orchestration/skills/coordinate/approvals.md)) |
| `cl:needs-human` | a question or approval waits for the owner |
| `cl:in-progress` | a worker holds the issue, so it never starts twice; after a worker ended without a pull request (a host restart) it stays until you remove it: `gh issue edit <number> -R <owner/repo> --remove-label cl:in-progress` |
| `cl:deferred` | parked by the owner: it does not start and the question queue skips it |
| `cl:follow-up` | found during other work and reported by workers, reviewers and jobs; in a private repository the project bot files it (at the run's close and daily), elsewhere it lists it in the run report; you choose whether it starts |
| `cl:triage` | filed through the issue template; read it before adding another label |

Rejected work is closed as not planned, with no label. `/cl-repo:setup` lists the labels the repository lacks and creates the ones you approve.

`/cl-workflow:away off` asks in batches this repository's `cl:needs-human` issues, then the local queue, where it writes the answer line the project bot reads; the project bot files through `approval.mjs file`. No hook input tells a typed command from a piped one, so `off` changes nothing outside `default`, `acceptEdits`, `plan`, `auto` and `bypassPermissions` mode, or where `CLAUDE_CODE_ENTRYPOINT` is unset or starts with `sdk-` (Agent SDKs and `claude -p`; a TypeScript SDK or `claude -p` child of an IDE session keeps its value): there the question tool and plan mode stay refused.

## GitHub guard

The GitHub guard keeps the owner's GitHub steps out of every Claude Code session with cl-workflow on, subagents included. Its `PreToolUse` hook for Bash, Monitor and PowerShell refuses these `gh` calls and names what it refused:

- Merges outside the merge path: `gh pr merge`; a `gh api` write to `pulls/<n>/merge`, `merges` or a review's `dismissals`; the GraphQL mutations `mergePullRequest`, `mergeBranch`, `enablePullRequestAutoMerge` and `dismissPullRequestReview`. The project bot merges only through `merge.mjs`, whose `gh` child process no hook sees.
- Releases: `gh release create`, `edit`, `delete`, `upload` and `delete-asset`; `gh workflow run`; a `gh api` write to `releases` or a `dispatches` endpoint.
- GitHub admin operations: `gh repo edit`, `delete`, `archive`, `unarchive` and `rename`; `gh repo deploy-key add` and `delete`; `gh secret` and `gh variable` writes; a `gh api` write to the repository itself or its transfer, branch protection, rulesets, collaborators, invitations, webhooks, deploy keys, environments, secrets, variables, Actions permissions, Pages or security settings, and to an organization's settings, members, teams, webhooks, rulesets, secrets and variables; the GraphQL mutations that change branch protection rules, rulesets or the repository.
- The gh token: `gh auth token`, `login`, `refresh`, `logout`, `switch` and `git-credential`, and `gh auth status` with `-t` or `--show-token`. `gh auth status` alone passes.

A `gh api` call is a write when its method (`-X`, `--method`) is not GET, or when it sends fields (`-f`, `-F`, `--input`) without a method. The owner takes each refused step on GitHub.

- The hook splits the command at `;`, `&`, `|`, parentheses, newlines, backticks and `$(`, reads quoted words whole, and reads a substitution inside double quotes and each here-document line as a command too. It reads `gh` after redirections, env assignments, shell keywords (`do`, `then`, `{`) and the wrappers `env`, `command`, `exec`, `builtin`, `nohup`, `nice`, `stdbuf`, `watch`, `sudo`, `time`, `timeout` and `xargs`, and reads the text of `sh -c` (also `bash`, `zsh`, `dash`, `ksh`, `pwsh -Command`), `env -S`, `watch`, `eval` and `Invoke-Expression` again. It splits PowerShell commands by shell rules, so a backslash before a closing quote can hide what follows.
- It fails open: it refuses only what it recognizes, and every call passes when the hook cannot start or fails.
- It stops a session that forgets, not one that works around it: a gh or shell alias, a script, an interpreter's own code (`node -e`), a word the shell fills in (`gh $c merge`), a GraphQL query from a file, a quoted here-document piped into a shell, or text typed into another terminal. It refuses no `git push` and no `gh api` write to `git/refs`, and no review post: under one gh login any session can post the approval `merge.mjs` accepts, so required checks and the owner-only paths are the hard gate. The binding layer is the repository's rulesets on GitHub (pull requests and checks required on the default branch, release tags protected) and who holds the gh login.

## Model map

Every CedarLoom caller takes a session's or subagent's model and effort from one map: the bot runs, the workflow phases and the generated workflow scripts.

```sh
node plugins/cl-workflow/skills/workflow/models.mjs [<project path> | --repository <file>] [--depth quick|standard|deep] [--risk routine|elevated|critical] [--json]
```

- It prints each task's model and effort with the row and file that set it, at standard depth and routine risk unless given.
- It reads three files, later ones overriding earlier ones entry by entry:
  1. The defaults: `plugins/cl-workflow/skills/workflow/models.json`.
  2. The user file: `$XDG_CONFIG_HOME/cedarloom/cedarloom.json` (`~/.config/cedarloom/cedarloom.json` when that variable is unset or not absolute, [XDG base directory spec](https://specifications.freedesktop.org/basedir-spec/latest/)), which holds `models` only.
  3. The repository file: the project's `cedarloom.json` in the working tree, or the `--repository` file (`-` reads it from stdin), and none without either.
- Each file it reads by path is a regular file of at most 1,000,000 bytes, a link to one included; any other file is refused. Piped input goes through `--repository -`.
- The schema of the user file and the repository file is `cedarloom.json`'s.
- The project bot passes `cedarloom.json` as the policy reader read it from the default branch (`git show <commit>:cedarloom.json` with the `commit` the reader printed, piped to `--repository -`), so a local edit, another checked-out branch or a moved ref does not change their lookup.
- `models.roles` names `{ model, effort }` pairs; `models.tasks` gives each task a role name or an inline pair.
- A lookup takes, in order:
  1. the `tasks` row;
  2. the `depth` row (`quick` or `deep`), which may lower or raise it when it comes from the same file as the `tasks` value or a later one (defaults, then user, then repository);
  3. the `risk` row `critical`, which only raises it.
- The repository file may raise the `risk` row but not lower it: the resolver refuses it, naming the file and the row, when a `risk` value, directly or through a role the repository file redefines, ranks below the value the defaults and the user file give that row (the defaults alone without a user file).
- Rank for raising: the model first (`haiku`, `sonnet`, `opus`, `fable`), then the effort (`low`, `medium`, `high`, `xhigh`, `max`).
- `implement` and `fix` run only on `opus`: the schema refuses an inline pair with another model there, and the resolver refuses any file whose rows or roles put them on another model at any depth and risk. It exits 1 and names the row and file for every refused file.
- `--hook` prints one line for a session's context, the roles and the command; the plugin's SessionStart hook runs it.
- The plugin's agent files take their `model` and `effort` from the defaults through the generator. The skill lint refuses a literal model value (`--model opus`, `model: opus`, `"model": "opus"`, model `` `opus` ``, a model name next to an effort level) in the plugins outside the defaults file, the resolver, the schema, the agent files, tests and evals.

The defaults' efforts come from an effort sweep over the eval suites. Each task with a suite ran at `medium` and `high` (review also at `xhigh`); the depth rows ran plan, implement, fix and review together at one effort. Cost is in USD, over the arm's runs; Default is the value the map ships.

| Task | Arm | Cases with headroom | Runs | Pass rate | Cost | Default |
|---|---|---|---|---|---|---|
| implement | medium | 1 | 3 | 0/3 | 0.85 | opus medium (`build-fast`) |
| implement | high | 1 | 3 | 0/3 | 0.88 | opus medium (`build-fast`) |
| fix | none | 0 | 0 | - | - | opus high |
| review | medium | 1 | 3 | 0/3 | 0.97 | opus medium |
| review | high | 1 | 3 | 0/3 | 1.05 | opus medium |
| review | xhigh | 1 | 3 | 0/3 | 1.44 | opus medium |
| plan | none | 0 | 0 | - | - | opus high |
| depth quick | none | 0 | 0 | - | - | plan sonnet high (`light`) |
| depth deep | none | 0 | 0 | - | - | implement and fix opus high (`build`), review opus high (`deep`) |
| recheck | medium | 2 | 6 | 3/6 | 1.57 | opus high |
| recheck | high | 2 | 6 | 5/6 | 1.78 | opus high |
| verify | medium | 1 | 3 | 0/3 | 0.70 | opus high |
| verify | high | 1 | 3 | 1/3 | 0.68 | opus high |
| research | none | 0 | 0 | - | - | opus high |
| test | medium | 2 | 6 | 3/6 | 1.28 | sonnet high |
| test | high | 2 | 6 | 6/6 | 1.33 | sonnet high |
| gather | medium | 1 | 3 | 0/3 | 0.46 | sonnet medium |
| gather | high | 1 | 3 | 0/3 | 0.46 | sonnet medium |
| audit | medium | 1 | 3 | 2/3 | 0.49 | opus medium |
| audit | high | 1 | 3 | 1/3 | 0.53 | opus medium |
| merge | medium | 2 | 6 | 0/6 | 0.49 | sonnet medium |
| merge | high | 2 | 6 | 0/6 | 0.51 | sonnet medium |
| coordinate (project bot) | medium | 36 | 108 | 6/108 | 14.45 | opus medium |
| coordinate (project bot) | high | 36 | 108 | 6/108 | 15.91 | opus medium |

Implement, review, merge and gather passed no run at any arm, and coordinate passed 6 of 108 at both `medium` and `high`: their `medium` default rests on no gain from `high`, not on a measured pass.

Method:

- Run: commit `96a96ff`, judge `haiku` (the eval default), 3 runs per case and arm.
- Model: `claude-opus-5-5` (merge with `--model sonnet`, test and gather on their agents' `sonnet`), the main session at Opus 5.5's default effort, `medium`.
- Headroom: a case that passed one `medium` run left the sweep, and the rest ran 3 times per arm.
- Baseline: `opus high` for every task except test and merge (`sonnet high`) and gather (`sonnet medium`), with no depth rows.
- Rule: a higher arm becomes the default when it passes at least 2 more runs than the baseline, a lower arm when it passes at least as many; a task without headroom keeps its baseline.
- Size: 571 sessions (probe, headroom pass, arms, and a run of the other cases at the map's values), 95.98 USD in total.

## GitHub texts

Agents write GitHub texts as field values; one script fills the template of the text's kind, lints it and writes the file for `--body-file`.

```sh
node plugins/cl-workflow/skills/workflow/text.mts <kind>                          # the kind's fields and limits, as JSON
node plugins/cl-workflow/skills/workflow/text.mts <kind> <fields file> <out file> # fill, lint, write
node plugins/cl-workflow/skills/workflow/text.mts check <file> [<template file>]  # lint a text from a project's own template
```

- Kinds: `goal` and `bug` (issues), `pr`, `review` (findings or the answers to them), `comment` (item comments and reports), `approval` (owner approvals), `question` (the question tool and an item ask, as JSON with both forms), `release`.
- Each kind opens with its summary: the result, decision or request. Then come what changed and why, the evidence, open points and reference detail.
- The `comment` and `review` kinds take `agent`: `yes` for a comment posted under the owner's login, which then ends with the agent line.
- `check` skips each line that the template file also holds: that text is the project's.
- Exit 0 writes the file and prints its path; it never writes through a link. Exit 1 prints one line per problem and writes nothing. Exit 2 is a usage error or a file it cannot read.
- The lint refuses:
  - a missing or unknown field, a list outside its item range, a value over its word limit;
  - a sentence over 25 words (20 in a step), a value over 6 sentences (a summary over 3);
  - AI attribution, an em dash, an emoji or emoticon;
  - a `#number` without `owner/repo` before it;
  - a sentence of at least 6 content words said again word for word (case, spacing and closing punctuation aside).
- The lint warns, on a `warning:` line that changes no exit code, about two sentences of at least 6 content words that share 80% of them: the same fact twice, or two opposite facts ("grants", "denies").
- Word counts skip code blocks; a code span or a URL counts as one word.
- The question kind also refuses a question over 140 characters and a `where` that names the thing by an ID alone. It refuses an issue, commit or task ID in the question or an option label.

## Workflows

A typed entry such as `/cl-workflow:research` is generated from one JSON definition in `plugins/cl-workflow/definitions/<name>.json`: edit the definition, then run the generator. The generator is the only validator of the format and imports Node.js built-ins and the model map's resolver only.

| Field | Value |
|---|---|
| `schemaVersion` | `2` |
| `name` | kebab-case, not ending in `-run`: the command `/<prefix>:<name>` |
| `description` | at most 250 characters, ending in a period |
| `when`, `writes` | optional strings for the skill's `metadata` and [Skills](skills.md) |
| `work` | `software`, `docs` or `research`: the playbook |
| `depth` | `quick`, `standard` or `deep` as a floor, or `classify` for the depth rules alone |
| `script` | `true` writes a workflow script too; it needs `work` `software` and `depth` `deep` |
| `stages` | `[{ id, phases }]`, required for `script: true` and refused otherwise; a phase has `id`, `run` (`session` or `agent`) and an optional `brief` |

- A session phase has `step` (`settle` or `pull-request`) and stands first or last in its stage.
- An agent phase has `agent` (a name such as `cl-workflow:review`, never a path), `task` (a task of the [model map](#model-map), whose model and effort the phase runs on), and optionally `loop` and `with` (a phase of the same stage that has a loop, run beside it once).
- A `loop` has `fix` (an earlier agent phase of the same stage), `maxRounds` (1 or 2; 1 where `fix` is the `cl-workflow:plan` agent), `escalate` (boolean; one more round on a stronger step where the model map leaves one, so `false` where `fix` is the `cl-workflow:plan` agent) and an optional `recheck` agent.
- A scripted definition starts only the agents `cl-workflow:plan`, `implement`, `test`, `verify`, `review` and `recheck`; a phase with `loop` or `with` and a `recheck` are `verify`, `review` or `recheck`, a `verify`, `review` or `recheck` phase has a `loop` or `with`, `fix` is a `plan` or `implement` phase, and a `test` phase stands before the loop phase of its stage (a failed test restarts the stage before that phase).
- The test phase (`cl-workflow:test`) runs each test the change adds or changes on the base commit, in a scratch clone, and reports per test `fails on base`, `passes on base` or `not run on base` (blocked by a build or load error from code only other tests use). A test that passes on base is flagged as not proving the change; it fails the phase only when the change claims to fix a bug that test covers.

```sh
node plugins/cl-workflow/generator/generate.mjs <definition>... [--prefix <plugin name>|--prefix ''] [--out <folder>] [--check] [--json]
```

- Defaults: prefix `cl-workflow`, out the plugin folder.
- Output:
  - It writes `skills/<name>/SKILL.md` and `skills/<name>/agents/openai.yaml` under the out folder, for `script: true` also `workflows/<name>.js`, and refuses to replace such a file that it did not generate.
  - Into the plugin folder it also writes the `model` and `effort` of each `agents/<task>.md` from the model map's defaults.
  - For `script: false` the entry names the playbook.
- A script:
  - It runs one stage per start, as the workflow `<prefix>:<name>-run`, and holds the stage's order, review rounds, trial and stuck reruns in code.
  - It takes each phase's model and effort from `args.models`, the resolver's `--json` output for the run's depth and risk class, remediations from the `fix` task and separate re-reviews from `recheck`, and reruns a call that fails on another model once on `opus`.
  - The entry starts it and runs the session phases itself; where workflows are off or not allowed, it runs the phases as prose by the playbooks.
- `--check` writes nothing and exits 1 when a generated file differs; the plugin tests run it over the shipped definitions.
- A refusal names the file, the field and the rule, and exits 1; nothing is written. The field is the path to the value: keys joined by `.`, array positions from 0 in brackets, such as `stages[1].phases[3].loop.maxRounds`; an empty field means the whole file. `--json` prints the refusals to standard output as an array of `{ "file", "field", "rule" }` (empty when none).
- A project's own workflow:
  - Keep the definition in `.cedarloom/workflows/<name>.json` and run the installed plugin's generator from the project's root with `--prefix '' --out .claude` (`--prefix ''` needs `--out`).
  - The generator of a plugin installed from this marketplace is `~/.claude/plugins/cache/cedarloom/cl-workflow/<version>/generator/generate.mjs` (under `CLAUDE_CODE_PLUGIN_CACHE_DIR` instead of `~/.claude/plugins` when that is set).
  - The entry is then `/<name>` and a script `/<name>-run`; its header names `.cedarloom/workflows/<name>.json` wherever the generator read the file from.
  - The entry needs `cl-workflow` installed and says so when it is not.

### Switch off per project

Every switch except one environment variable is a Claude Code setting: in `.claude/settings.json` it holds for everyone in the project, in `.claude/settings.local.json` for you alone, and managed settings override both ([Settings files](https://code.claude.com/docs/en/settings)). A rule denied at one level cannot be allowed at another ([Permissions](https://code.claude.com/docs/en/permissions)).

- The plugin: `"cl-workflow@cedarloom": false` under `enabledPlugins` removes all `cl-workflow` skills and agents in the project ([`enabledPlugins`](https://code.claude.com/docs/en/settings-reference)). `cl-orchestration` and the bundle `cedarloom` depend on it, so they do not load either and report the dependency as disabled; `cl-repo` keeps working. `"cl-skills@cedarloom": false` does the same to `cl-workflow`, `cl-repo` and everything that depends on them ([Dependencies](https://code.claude.com/docs/en/plugins/dependencies)).
- A copy loaded with `--plugin-dir` has its own key, `cl-workflow@inline`, which the `@cedarloom` key does not reach. With only `"cl-workflow@inline": false` the installed copy loads instead; set both keys to `false` to remove the plugin ([CLI reference](https://code.claude.com/docs/en/plugins/cli-reference)).
- The `workflow` skill: `Skill(cl-workflow:workflow)` blocks the skill by its plugin name, `Skill(skill:workflow)` by any of its names ([Restrict Claude's skill access](https://code.claude.com/docs/en/skills)). It is the only `cl-workflow` skill the model can call on its own. `/cl-workflow:research` loads it first and stops when that load is refused.
- The typed entries `away`, `plan` and `research` set `disable-model-invocation: true`: the model cannot call them through the Skill tool, but typing the slash command still starts each, and a `Skill` deny rule does not stop that. Switch them off with `enabledPlugins`; the `workflow` skill deny stops `research`, not `away` and `plan`.
- One phase agent: `Agent(cl-workflow:<agent>)`, with the agents `gather`, `implement`, `plan`, `recheck`, `research`, `review`, `test` and `verify` ([Subagents](https://code.claude.com/docs/en/sub-agents)). A denied call comes back to the model as a tool error naming the rule; a headless run does not list it in `permission_denials`.
- Every workflow script: `"disableWorkflows": true` removes the Workflow tool and a project's generated scripts in any settings file, the project's included ([`disableWorkflows`](https://code.claude.com/docs/en/settings-reference#disableworkflows)); the environment variable `CLAUDE_CODE_DISABLE_WORKFLOWS=1` does the same for one session ([Turn workflows off](https://code.claude.com/docs/en/workflows#turn-workflows-off)). A project's entry then runs its phases as prose.

## Code Mode (optional)

[Code Mode](https://code.claude.com/docs/en/code-mode) is an experimental, default-off Claude Code feature in which Claude writes JavaScript that makes several tool calls in one step; it may change or be removed in any release.

- It needs Claude Code at the [minimum version](../README.md#requirements) on the native build, an interactive terminal session and a supported model; its [requirements](https://code.claude.com/docs/en/code-mode#requirements) list the models and the settings that block it.
- Turn it on: set `"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE": "1"` in the `env` block of `$HOME/.claude/settings.json`; Claude Code ignores it in a project's settings. A Code Mode session resumes only with it on.
- The hooks of these plugins keep working: each tool call the code makes still reaches the `PreToolUse` hooks, and a hook that fails or times out refuses that call.

## Untrusted input

The project bot passes workers and reviewers only issue and pull request text by trusted authors: the repository owner, the policy's `trustedAuthors`, and members or collaborators with `admin` or `write` on the [permission endpoint](https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user); a failed lookup passes nothing.

| Text | How it reaches an agent |
|---|---|
| Issue title, body and comments | `thread.mjs` writes the trusted thread and counts the comments left out; the spec's `Thread:` block carries it. A body or comment with the line `<!-- cedarloom: agent -->`, which every bot or worker post and every bot-written issue body but an approved goal card ends with since agents post under the owner's login, is headed `Agent text`, here and in review threads |
| Unresolved review threads | `thread.mjs --pull` writes each thread a trusted author opened, with its trusted comments, and counts the rest; the reviewer's brief and the worker's follow-up carry it. Access counts in the project's repository |
| Any other comment or review | not passed: the spec and `rules/worker.md` tell workers and reviewers to read none themselves |

Run unattended CedarLoom work only in an isolated environment: a dedicated machine or VM you can restore, or a [dev container](https://code.claude.com/docs/en/devcontainer), with scoped tokens ([README](../README.md#let-a-bot-work-your-issues-optional)).
