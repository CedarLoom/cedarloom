# cedarloom config

## `cedarloom config schema --json`

Prints the JSON Schema of every config key from the plugin's loader: its form, default and description, `x-scopes` (the scopes `config set --scope` writes it in), `x-on-only` (a feature a project config only turns on), `x-project` (the project config's form, for each key the project config also holds), `x-effect` (a list of `security` and `merging`) and top-level `x-agents` (known models and valid effort levels per agent), described in [Keys](../watcher/config.md#keys).

## `cedarloom config show [--json]`

The config for the current folder, as the loader resolves it: the files it read, the instruction layers the working rules hook adds with their files, each model role with its layer (a role's line is its `critical` level), each level a per-level map sets (`models.<role>.<risk>`, as `build.routine`) with its layer, the features, the monitor's switches, the mode and the watcher's settings, then each one set outside the defaults with its layer, `models` once per layer that sets a model role or level.

- `--json` names the layer that decides each feature and setting in `sources` (`user`, `owner`, `local`, `project` or `default`): for a switch any layer turns off (`merge`, `alerts.enabled`, `resumeOnReply`, `stacks`) the first layer turning it off, for `merge` on the last user, owner or local layer turning it on, for a list that adds up over the layers the last one adding to it, else the last layer that sets the key; for each of the repository's `limits` the project config where its value holds, else the user config where its watch entries change it, else the project config where its `priority` does.
- `featureDetails` gives each feature (`rules`, `guard`, `away`, `scores`, `judge`, `bench`, `kaizen`, `cswap`, `ponytail`, `alerts`, `monitor`, `schedules`) with its config `key` (`null` when only its parts switch), `value`, `default`, `layer`, `model`, `scopes`, `project` rule, `offWins` and `parts`: the automatic-run switches under it (`bench.auto` of `bench`, `scoring.auto` of `judge`, `monitor.analyze` of `monitor`, `flow.triggers.alerts.enabled` of `alerts`, and `flow.triggers.{maintain,backlog,maintain-merges,backlog-merges,triage,triage-opened}.enabled` of `schedules`), each with its `key`, `value`, `default`, `layer`, `model`, `scopes`, `project` rule and `offWins`.
- `agentModels` gives each supported agent's known `models`, valid `efforts`, and accepted model or effort patterns.
- It also names the repository of the local layer in `repo`, and in `skipped` the model candidates the loader skips, one line per config file with their keys, which also goes to stderr as a warning.

## `cedarloom config compare`

Compares each agent's CedarLoom setup (Claude Code, Codex, Antigravity, OpenCode, Copilot CLI) with CedarLoom's suggestions and prints one JSON document, `{"rows": [...]}`.

- Each row has the `agent` (`claude-code`, `codex`, `antigravity`, `opencode`, `copilot`), the `key`, the `suggested` and the `actual` value, the `state` (`match`, `differs`, or `missing` where a value is not set or not read) and, unless it matches, the `fix`: a command, or the setting to change.
- A level a per-level map sets has its own row, `models.<role>.<risk>` (as `models.build.routine`), beside the suggested config's level; its `set` resets that level, or the whole role's map where that level is the only one its layer sets.
- Each differing CedarLoom-owned row (`features.*`, `models.build`, `models.light`, `models.review`, `models.<role>.<risk>`) also carries `set`: `{"scope": "user" | "local" | "project", "key": "<dotted key>", "value": <JSON value>}` matching its `cedarloom config set` command; matching rows, `verifier`, and vendor rows omit `set`.
- An agent without the plugin is one row, `installed`, `missing`, with the install command.
- OpenCode counts as installed where `opencode` is on the PATH and the `plugins` list of `$XDG_CONFIG_HOME/opencode/opencode.json` (`~/.config` when the variable is unset or not absolute) names the plugin folder; `enabled` is false where a later entry of that list, such as `-cedarloom`, turns it off; OpenCode and Copilot CLI have no `models.*` or `verifier` rows.
- An installed agent has `installed`, `version` (against the latest release, read from GitHub's REST API without a login), `source` (Claude Code and Codex: the marketplace, suggested `CedarLoom/cedarloom#stable`), `enabled`, `hooks` (Claude Code and Copilot CLI: not turned off by `disableAllHooks` in the user settings; Codex: each CedarLoom hook trusted in `/hooks` for the plugin folder as it is now, since Codex runs a plugin hook only while the folder's contents match the ones you trusted, with the plugin enabled and Codex's `hooks` and `plugins` features on; the plugin's own check, which Orca runs before a Codex worker starts), each `features.<name>`, `models.build`, `models.light`, `models.review` and `verifier`, as that agent runs them.
- The suggestions are the loader's defaults, the actual config is the one the loader resolves for the current folder.
- Where the install whose config loader this command runs (the `pluginAgent`'s, else the first agent's found) has none, as an older one, its agent has the row `config`, `missing`, whose `fix` names `cedarloom update` (OpenCode: its clone's `git pull` and install), and no agent has `features.*`, `models.*` or `verifier` rows.
- It writes nothing and exits 1 only when the loader refuses the config.

## `cedarloom config set [--scope user|owner|local|project] <key> <value>`

Sets a key of the config file of the scope: `user` (the default) the user config; `project` the `cedarloom.json` of the repository whose top folder is the current folder; `owner` the user config's `owners["<login>"]` entry of that origin's owner, and `local` its `repos["<owner/repo>"]` entry of the repository whose origin the current folder has, an existing entry found ignoring case.

- A key the scope may not hold is refused with the loader's rule, and with `project`, `owner` or `local` so is a value the other layers of the current folder refuse (a `user` write is checked alone, as it applies in every folder); a project `cedarloom.json` that is a link or no regular file is refused, and a project write follows no link; a project key this plugin version does not know is written and named in a warning, as a newer version may read it.
- A config already refused can be repaired key by key: a write that takes a refusal away and adds none is written, as is a removal that takes one away and shows a later one; the refusals left are printed as a warning. This works inside the repository whose section is refused.
- The key is a dotted path (`watch.cleanupTime`); an `owner/repo` name keeps its dots, under `repos` up to the next key of a repository's section (`repos.acme/site.github.io.flow.triggers.implement.enabled`), under `watch.repos` and `watch.owners.<login>.repos` up to a key of its entry as the last segment (`watch.owners.acme.repos.acme/site.github.io.priority`).
- The value is JSON (`2`, `true`, `["a"]`) or else text; `null` removes the key.
- Before it replaces an existing file, it keeps that file as `<file>.bak` beside it (beside a link's target), replacing an older backup, and prints its path; the backup and the new file keep the replaced file's mode; a user config written for the first time is readable by its owner alone (0600), in a folder created for its owner alone (0700), and gets no backup, and a refused change writes none.
