# Basic setup

The plugin working on this repository: one plan, one yes, then the install. `<owner/repo>`, `check`, `<skill folder>` and the user config are as in [config.md](config.md). `cedarloom` is the `cedarloom` command; where `command -v cedarloom` finds none, the plan names its install, `npm install --global @cedarloom/cli`, as the user's step, and the steps that need it are skipped with that reason.

Basic adds only keys the user config lacks and changes no key it sets, so a rerun on a configured machine plans nothing but an output style the user declined. It writes nothing in the repository.

## Read only

- Agents: `claude`, `codex`, `agy` and `opencode` found by `command -v` are the selected agents (`hosts.mts` names them `claude`, `codex`, `antigravity` and `opencode`; `config compare` `claude-code`, `codex`, `antigravity` and `opencode`). None found: say so and stop.
- `cedarloom config compare`: for each selected host, each row `installed`, `version`, `source`, `enabled` or `hooks` that is not `match` goes into the plan with its `fix`, as the user's step. Basic runs none of them. Where it exits 1, the plan names its error as the owner's to fix with the `config` form.
- `check --repo <owner/repo>`: where it exits 1, the plan names its errors as the owner's to fix with the `config` form, and proposes no user config item.
- Model roles: run `hosts.mts` as in [User config](config.md#user-config) and take the JSON after `balanced:`: its `hosts` where the file sets neither `hosts` nor `models`, and each role of its `models` the file does not set. `balanced: unchanged`: no role. Where that JSON holds `hosts` and the file sets `models` but not `hosts`: no role and no `hosts`, and the plan names the `config` form as the user's step. A new grade-named role without `hosts` would run on Claude Code alone, and a written `hosts` would change where the file's grade-named roles run.
- Features and mode: none written. A value a config layer sets stays; elsewhere the defaults hold (`rules`, `guard`, `away` and `scores` on, `judge`, `bench` and `improve` off, mode `here`, `monitor.scripts` on, `monitor.mishaps` and `monitor.analyze` off).
- Watch, with Claude Code selected: the repository's entry `{ "path": "<absolute path of the repository root>" }`, where no `watch` entry names the repository and owner discovery misses it: in `watch.repos["<owner/repo>"]` where `watch.owners` lacks its owner, else under `watch.owners["<owner>"].repos` where `gh repo view <owner/repo> --json isFork` reports a fork, which discovery skips.
- Output style: the item of [Output style](config.md#output-style), where it plans one.
- Labels: the missing ones, as in [Labels](config.md#labels).
- Status line: where [Status line](config.md#status-line) offers it, the plan names its setting as an optional user's step.
- The warnings of [Warnings](SKILL.md#5-warnings).

## Plan and apply

The plan: the warnings, the selected agents, the user config item (the whole new file and its diff, checked as in [User config](config.md#user-config)), the output style item, the labels to create, and the user's steps. Nothing to change: say so, ask nothing, and go on to the report. Otherwise ask once: apply or cancel. An agent or the output style item the user drops at the yes rebuilds the plan without it, shown again before apply. Without terminal questions, stop with the plan.

Apply: where the plan has a user config item, write the file two-space indented with a final newline; where it has the output style item, apply it as [Output style](config.md#output-style) says; then, where it names labels, `labels.mjs create`.

## Report

- `cedarloom doctor`: each line that does not start with `ok`.
- The watcher's start and stop commands, as in [Watcher start and stop](config.md#watcher-start-and-stop), with Claude Code selected.
- Where the output style item was applied, how to switch back, as in [Output style](config.md#output-style).
- What the `full` form would add here, one line each with its section name, read only: no `AGENTS.md` (`agents-md`), no project config (`config`), no `.devcontainer/` (`devcontainer`), tags or GitHub Releases without `release-please-config.json` (`release`), and agent configuration that [Other configuration](SKILL.md#6-other-configuration-ask) lists (`cleanup`).
