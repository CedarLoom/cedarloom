# Basic setup

The plugin working on this repository: one plan, one yes, then the install. `<owner/repo>`, `check`, `<skill folder>` and the machine config are as in [config.md](config.md). `cedarloom` is the `cedarloom` command; where `command -v cedarloom` finds none, the plan names its install, `npm install --global @cedarloom/cli`, as the user's step, and the steps that need it are skipped with that reason.

Basic adds only keys the machine config lacks and changes no key it sets, so a rerun on a configured machine plans nothing. It writes nothing in the repository.

## Read only

- Agents: `claude`, `codex`, `agy` and `opencode` found by `command -v` are the selected agents (`hosts.mts` names them `claude`, `codex`, `antigravity` and `opencode`; `config compare` `claude-code`, `codex`, `antigravity` and `opencode`). None found: say so and stop.
- `cedarloom config compare`: for each selected host, each row `installed`, `version`, `source`, `enabled` or `hooks` that is not `match` goes into the plan with its `fix`, as the user's step. Basic runs none of them. Where it exits 1, the plan names its error as the owner's to fix with the `config` form.
- `check --repo <owner/repo>`: where it exits 1, the plan names its errors as the owner's to fix with the `config` form, and proposes no machine config item.
- Model roles: run `hosts.mts` as in [Machine config](config.md#machine-config) and take the JSON after `balanced:`: its `hosts` where the file sets neither `hosts` nor `models`, and each role of its `models` the file does not set. `balanced: unchanged`: no role. Where that JSON holds `hosts` and the file sets `models` but not `hosts`: no role and no `hosts`, and the plan names the `config` form as the user's step. A new grade-named role without `hosts` would run on Claude Code alone, and a written `hosts` would change where the file's grade-named roles run.
- Features and mode: none written. A value a config layer sets stays; elsewhere the defaults hold (`rules`, `guard` and `away` on, `monitor` off, mode `here`).
- Watch, with Claude Code selected: the repository's entry `{ "path": "<absolute path of the repository root>" }`, where no `watch` entry names the repository and owner discovery misses it: in `watch.repos["<owner/repo>"]` where `watch.owners` lacks its owner, else under `watch.owners["<owner>"].repos` where `gh repo view <owner/repo> --json isFork` reports a fork, which discovery skips.
- Gate, with Claude Code selected: where the config with the default branch's `cedarloom.json` ([Current config](config.md#current-config)) has `gate` `null` in `--json`, the watcher starts no work there. Propose `repos["<owner/repo>"].gate`, the command of the full check that `AGENTS.md` or `CLAUDE.md` names, as a list of strings. None named: the user's step `cedarloom config set repos.<owner/repo>.gate '["<program>","<argument>"]'`, or a committed `check` with the `config` form.
- Labels: the missing ones, as in [Labels](config.md#labels).
- The warnings of [Warnings](SKILL.md#5-warnings).

## Plan and apply

The plan: the warnings, the selected agents, the machine config item (the whole new file and its diff, checked as in [Machine config](config.md#machine-config)), the labels to create, and the user's steps. Nothing to change: say so, ask nothing, and go on to the report. Otherwise ask once: apply or cancel. An agent the user drops at the yes rebuilds the plan without it, shown again before apply. Without terminal questions, stop with the plan.

Apply: where the plan has a machine config item, write the file two-space indented with a final newline; then, where it names labels, `labels.mjs create`.

## Report

- `cedarloom doctor`: each line that does not start with `ok`.
- The watcher's start and stop commands, as in [Watcher start and stop](config.md#watcher-start-and-stop), with Claude Code selected.
- What the `full` form would add here, one line each with its section name, read only: no `AGENTS.md` (`agents-md`), no committed `cedarloom.json` (`config`), no `.devcontainer/` (`devcontainer`), tags or GitHub Releases without `release-please-config.json` (`release`), and agent configuration that [Other configuration](SKILL.md#6-other-configuration-ask) lists (`cleanup`).
