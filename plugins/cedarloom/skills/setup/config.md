# CedarLoom config, watcher, labels and issue template

Contents: [Current config](#current-config), [Repo config](#repo-config), [User config](#user-config), [Watcher start and stop](#watcher-start-and-stop), [Output style](#output-style), [Status line](#status-line), [Labels](#labels), [Issue template](#issue-template), [Review and report](#review-and-report).

`<owner/repo>` is the repository `git remote get-url origin` names, so a fork's clone never reaches its upstream. `<workflow skill folder>` is the folder of the `cedarloom:workflow` skill. `check` below is `node <workflow skill folder>/config.mts`, the loader every CedarLoom caller reads the config through. Its keys, layers and values are the only ones setup writes ([Model map](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins.md#model-map), [watcher config](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher-config.md#keys)); `check` exits 0 for a config it takes, and each error line names the file and the key: every check also reads the user config, so an error that names it is the user config's.

## Current config

- The user config is `$XDG_CONFIG_HOME/cedarloom/cedarloom.json` (`~/.config` when the variable is unset or not absolute). `check --repo <owner/repo>` reads it with its `repos["<owner/repo>"]` section, the local config.
- The project config is `cedarloom.json` at the root of the default branch, where the watcher reads it. Read it from origin, never from the working tree, with `gh api repos/<owner/repo>/contents/cedarloom.json -H "Accept: application/vnd.github.raw+json"`, and only when that read exits 0, pipe its output into `check --repository - --repo <owner/repo>`. An HTTP 404 means absent only once `gh api repos/<owner/repo>` succeeds. Any other failure of either read: the plan names it and proposes nothing for that file.
- An `ignored` line (`ignored` in `--json`) names keys of the project config that this plugin version does not know, each by its path (`features.newSwitch`): a newer version's setting, or a stale key an older one left. A [warning](SKILL.md#5-warnings) that says both, and one optional plan item that removes each such key, naming it with its value, taken only on the user's yes.
- An `unknown key` error is a stale key the loader no longer knows, left by a plugin update: a [warning](SKILL.md#5-warnings), and one destructive plan item that replaces the file (or the user config's section) without each such key, naming each with its value and keeping every valid key. A refused key's value enters a kept key only as the user's answer.
- Only other errors (no valid JSON, another bad value): a warning naming each as the owner's to fix, and no plan item for that file.

## Repo config

Ask, recommending the first: a project config (`cedarloom.json`) at the repository root, which changes only through a pull request and holds for every contributor; local only, the `repos["<owner/repo>"]` section of the user config; or none. For local only, warn once: any session on this machine can change this repository's merge rules and watcher switches there without a pull request.

A switch from a local config to a project config moves `trustedAuthors`, `sensitivePaths` and `models` out of the local section into the project config, as one destructive plan item that removes them from the section. A reviewer other than a Claude one stays in the section: the project config refuses it. A key stays in the section only where the user answers to keep it there: a `trustedAuthors` left there adds to the project config's list. `merge`, `readyIssues` and `schedules` stay in the section.

Its keys, each asked:

- `trustedAuthors` (recommending none): logins such as review bots or `dependabot[bot]`. The watcher follows their text and follows up on and may merge their pull requests.
- `sensitivePaths`: the trigger paths of each deploy-on-merge workflow the user keeps out of the watcher's merges ([AGENTS.md and CLAUDE.md](SKILL.md#3-agentsmd-and-claudemd)). The watcher never merges a pull request that touches one, on top of its built-in list.
- `models` (not the watcher's): only when the user asks for model roles or reviewers in this repository. A repo layer may raise `build` and `light`, never lower them, and add reviewers to `review`; `judge`, `improve` and `analyze` belong in the user or local config.
- `features` (not the watcher's): only when the user wants a feature on in this repository that the user config leaves off: `rules`, `guard`, `away` or `scores`, each `true`. A project config may only turn a feature on, and never `judge`, `bench` or `improve`; turn one off, or `judge` or `bench` on, in the local section, and `improve` on in the user config.
- In the local section only: the watcher's `merge`, `readyIssues` and `schedules` ([User config](#user-config)). A project `"merge": true` turns nothing on, and a project switch set to `true` is refused: say so where the file holds one.

Absent: propose it with each key that has a value, the project config also with `$schema` (`https://cedarloom.github.io/cedarloom/schema/cedarloom.json`). No key with a value: propose none and say so. Present: propose the answers it lacks; an answer that differs from a value the file already sets is a plan item of its own that shows the old and the new value, and without approval the file keeps its value. `sensitivePaths` only gains entries: an answer adds paths and never removes one.

## User config

Outside the repository the skill writes this file and the [Output style](#output-style) alone. Propose its keys as one plan item: the whole new file and its diff. It keeps every key the user did not answer. The model roles, the features, the mode and the watcher's settings, each asked:

- `models`: run `node <skill folder>/hosts.mts <agent>...` (`<skill folder>` as in [Labels](#labels)) with the selected agents (`claude`, `codex`, `antigravity`, `opencode`), and show its output up to `balanced:` as it is. Where a plan item drops stale keys from the user config, run it with `XDG_CONFIG_HOME=<temporary folder>` holding the config without them, as in the check below. It lists the hosts found with their version, account switcher and room now, then the roles it proposes in each mode. Balanced names each role by a grade that runs on every proposed host; strict names a candidate list per role, first with room wins. It reads no sign-in and prints no address; add none. Ask one question, recommending the first: write balanced, write strict, keep the current roles, or name what to change. Write: the plan item takes the keys of the JSON after `balanced:` or `strict:`, which holds `models` with the roles the file already sets and those that changed, and for balanced `hosts`; after `<mode>: unchanged`, they stay as they are. Name what to change: apply the named changes to that mode's JSON, after `unchanged` to the current roles shown, and show the roles again. Keep: `models` and `hosts` stay as they are. Where it exits 1, show the hosts and its errors as the owner's to fix, and propose no roles.

- `features`: ask which features to turn on, one multiSelect question with one option each, preselecting the current values (defaults: all on but `judge`, `bench` and `improve`). `rules` adds the working rules to each session, `guard` refuses the owner's gh calls (merges outside the merge path, releases, admin settings, the gh token), `away` keeps the `away` command and refuses questions while away or where nobody answers, as far as the host lets a hook (your host notes), `scores` counts failed and repeated tool calls for the task score, `judge` lets `score.mts` grade a sample of finished jobs with a model, `bench` lets `cedarloom bench run` run workers on a suite's tasks, both spending usage, `improve` lets `/tune` open at most three draft pull requests in the CedarLoom repository for failures seen in two or more runs. Write only the values that differ from the defaults.
- `monitor`: ask which monitor switches to turn on, one multiSelect question preselecting the current values (defaults: `scripts` on, `mishaps` and `analyze` off). `scripts` runs the usage scan (the usage report and the task tokens) and the watcher's daily mishap detectors, `mishaps` adds the mishap line to each session, `analyze` runs the watcher's weekly analysis, which spends usage and files issues in the CedarLoom repository. Write only the values that differ from the defaults, in the `monitor` object beside its `folder`.
- `mode` (`here` default, or `away`), recommending `here`: how each new session starts.

The watcher's settings below and [Watcher start and stop](#watcher-start-and-stop) apply only with Claude Code selected: the watcher starts Claude Code sessions.

- `watch.owners` (`{ "<login>": {} }`, GitHub logins whose repositories the watcher discovers, each with its repositories' entries under `repos`) or `watch.repos` (`{ "<owner/repo>": { "path": "<absolute path of its clone>" } }`, a repository whose owner is not in `watch.owners`), recommending this repository's entry with its path, under its owner where `watch.owners` has it. Each entry may set `priority`, `high`, `normal` (default) or `low`: the order in which the watcher starts work across repositories. It may set `ownerAsk`, `strict` (default), `balanced` or `auto`: whether the watcher takes a recorded default for a capped worker's clean pull request, a failed build run and answered review bot threads instead of asking the owner.
- `merge` per repository, in `repos["<owner/repo>"]`, recommending off: on, the watcher merges a trusted pull request once its checks are green.
- `containerEngine` (default none), `"podman"` where this machine's workers run their containers on Podman: it turns on the watcher's machine checks, of which a failed one holds every start, and a worker's end then stops the containers its worktree started.
- `notify.ntfy` (default none), recommending it with `containerEngine`: the topic URL that gets each machine incident notification of the watcher ([machine checks](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher-scheduled.md#machine-checks)). Propose `https://ntfy.sh/cl-` followed by 32 random hex characters (`node -e "console.log(require('node:crypto').randomBytes(16).toString('hex'))"`), or the user's self-hosted ntfy URL. Say that the topic name is the secret and to subscribe to it in the ntfy app.
- `notify.heartbeat` (default none): the https ping URL the watcher pings after each finished poll, `<url>/fail` during a machine incident, so a service reports a watcher or machine that went quiet ([heartbeat](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher-scheduled.md#heartbeat)). Suggest a healthchecks.io check with a period of 3 minutes and a grace time the user picks, and its ping URL, `https://hc-ping.com/<uuid>`. Say that the URL is the secret.
- `alerts` (default on: fix workers for security alerts), for every repository or in a repository's section.
- `readyIssues.enabled` (default off), recommending off: on, the watcher builds the issues marked `cl:ready`. `schedules`: which runs to switch on, one multiSelect question (`maintain`, `backlog`, both off by default), each as `schedules.runs.<run>.enabled`; recommend none. Ask both for every repository or in a repository's section, and write only `true`: off in any layer wins, so a `false` for every repository would block a repository's `true`.

Before the plan shows it, check the new file: write it as `<temporary folder>/cedarloom/cedarloom.json` and run `XDG_CONFIG_HOME=<temporary folder> check --repo <owner/repo>`, which must exit 0. Write it two-space indented with a final newline.

## Watcher start and stop

The report prints the commands; the skill never runs them. With the `cedarloom` command on PATH (`command -v cedarloom`), `cedarloom start` and `cedarloom stop`. Without it, name its install, `npm install --global @cedarloom/cli`, and print the script's form:

```sh
node <plugin folder>/watcher/cedarloom.mts start
node <plugin folder>/watcher/cedarloom.mts stop
```

Resolve `<plugin folder>` when the skill runs: the `installPath` of the `"scope": "user"` entry of `cedarloom@cedarloom` in Claude Code's `installed_plugins.json` (in `$CLAUDE_CODE_PLUGIN_CACHE_DIR` when set, else in `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins`). Say that each plugin update moves it. Without a user-scope install, print the commands with the placeholder and link [Start and stop](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher.md#start-and-stop).

## Output style

With Claude Code selected, `features.rules` on, and no `outputStyle` in `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json`: a plan item that sets `"outputStyle": "cedarloom:CedarLoom"` there, the plugin's style that carries section 9 of the working rules. Apply adds that key alone, keeps the rest of the file and writes it two-space indented with a final newline. A file that does not parse gets no item, and the plan says why; a file that sets a style gets none, as the user chose. The report says how to switch back: remove that key from the file; Claude Code's output style command switches only the current project.

## Status line

Offer, with Claude Code selected and the `cedarloom` command on PATH, where `statusLine` is unset in `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json`: Claude Code's status line with the watcher's running jobs, the owner's open steps and the next start, recommending it. It reads counts `cedarloom status` refreshes every 5 minutes in the background, never GitHub on a render. Accepted, it is the user's step: add `"statusLine": { "type": "command", "command": "cedarloom statusline" }` to that file; removing the key switches it off.

## Labels

`labels.mjs` below is `node <skill folder>/labels.mjs` (`<skill folder>` is the folder of this skill; Claude Code: `${CLAUDE_SKILL_DIR}`); it holds the label set and each label's meaning.

- Read only: `gh label list -R <owner/repo> --limit 1000 --json name | labels.mjs missing` prints each missing label with its meaning; each is a plan item.
- Apply: `labels.mjs create <owner/repo> <label>...` with the approved labels. Name each command it prints as not created in the report.

## Issue template

Offer, accepted or declined: where the repository has no `.github/ISSUE_TEMPLATE` folder and its owner has no default issue templates (`gh api repos/<owner>/.github/contents/.github/ISSUE_TEMPLATE` answers 404), [issue-templates/work.md](issue-templates/work.md) as `.github/ISSUE_TEMPLATE/work.md`, committed. It labels a new issue `cl:triage`: on a public repository anyone can file through it.

## Review and report

- Review: each new or changed config passes `check` (the user config as above), and holds only the keys and values the plan named. No refused key stays. The Claude Code settings changed only in `outputStyle`. The user config's `models` and `hosts` changed only where the user answered to write the roles or named the changes, and other keys only as answered.
- Report: each config item with each stale key it dropped, the watcher's start and stop commands, the output style item and how to switch back, the accepted status line step, and each label not created.
