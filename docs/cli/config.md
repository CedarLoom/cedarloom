# cedarloom config

## `cedarloom config schema --json`

Prints the JSON Schema of every config key from the plugin's loader: its form, default and description, `x-scopes` (the scopes `config set --scope` writes it in), `x-on-only` (a feature a project config only turns on), `x-project` (the project config's form, for each key the project config also holds), `x-effect` (a list of `security` and `merging`) top-level `x-agents` (known models and valid effort levels per agent) and top-level `x-host` (the form of `host.json`, this machine's limits, whose keys carry the scope `host`), described in [Keys](../watcher/config.md#keys).

## `cedarloom config show [--json] [--local]`

The config for the current folder, as the loader resolves it: the files it read, the instruction layers the working rules hook adds with their files, each model role with its layer (a role's line is its `critical` level), each level a per-level map sets (`models.<role>.<risk>`, as `build.medium`) with its layer, the features, the monitor's switches, the mode and the watcher's settings, then each one set outside the defaults with its layer, `models` once per layer that sets a model role or level.

- `--json` names the layer that decides each feature and setting in `sources` (`user`, `owner`, `local`, `project` or `default`): for a list that adds up over the layers the last one adding to it, else the last layer that sets the key; for each of the repository's `limits` the project config where its value holds, else the user config where its entry of `owners` or `repos` changes it, else the project config where its `priority` does.
- `featureDetails` gives each feature (`rules`, `guard`, `away`, `scores`, `judge`, `bench`, `kaizen`, `cswap`, `ponytail`, `alerts`, `monitor`, `schedules`) with its config `key` (`null` when only its parts switch), `value`, `default`, `layer`, `model`, `scopes`, `project` rule and `parts`: the automatic-run switches under it (`flow.triggers.alerts.enabled` of `alerts`, and `flow.triggers.{maintain,backlog,maintain-merges,backlog-merges,triage,triage-opened,analyze}.enabled` of `schedules`), each with its `key`, `value`, `default`, `layer`, `model`, `scopes` and `project` rule.
- `agentModels` gives each supported agent's known `models`, valid `efforts`, and accepted model or effort patterns.
- It asks the program of each other agent the config names for its model list, and refuses a model that list lacks. `--local` starts none of them: it checks no model against a list, and `agentModels` gives the known ones.
- `host` gives this machine's limits, the watcher's [`host.json`](https://cedarloom.github.io/cedarloom/settings#hostjson): its `file`, each key in `settings` by its dotted path, with its `value` and its `layer` (`host` where the file sets it, else `default`), and in `error` why the watcher refuses the file (`null` when it does not), with which `settings` is empty and no worker starts.
- It also names the repository of the local layer in `repo`.

## `cedarloom config compare`

Compares each agent's CedarLoom setup (Claude Code, Codex, Antigravity, OpenCode, Copilot CLI) with CedarLoom's suggestions and prints one JSON document, `{"rows": [...]}`.

- Each row has the `agent` (`claude-code`, `codex`, `antigravity`, `opencode`, `copilot`), the `key`, the `suggested` and the `actual` value, the `state` (`match`, `differs`, or `missing` where a value is not set or not read) and, unless it matches, the `fix`: a command, or the setting to change.
- A level a per-level map sets has its own row, `models.<role>.<risk>` (as `models.build.medium`), beside the suggested config's level; its `set` resets that level, or the whole role's map where that level is the only one its layer sets.
- Each differing CedarLoom-owned row (`features.*`, `models.build`, `models.light`, `models.review`, `models.<role>.<risk>`) also carries `set`: `{"scope": "user" | "local" | "project", "key": "<dotted key>", "value": <JSON value>}` matching its `cedarloom config set` command; matching rows, `verifier`, and vendor rows omit `set`.
- An agent without the plugin is one row, `installed`, `missing`, with the install command.
- OpenCode counts as installed where `opencode` is on the PATH and the `plugin` or `plugins` list of the global `opencode.json` or `opencode.jsonc` (in `OPENCODE_CONFIG_DIR`, else `opencode` under the XDG config folder) names a plugin folder that holds OpenCode's hook file; `enabled` is false where a later entry, such as `-cedarloom`, turns it off (OpenCode reads `opencode.json` before `opencode.jsonc`, and `plugin` before `plugins` in each); OpenCode and Copilot CLI have no `models.*` or `verifier` rows.
- An installed agent has `installed`, `version` (against the latest release, read from GitHub's REST API without a login), `source` (Claude Code and Codex: the marketplace, suggested `CedarLoom/cedarloom#stable`), `enabled`, `hooks` (Claude Code: not turned off by `disableAllHooks` in the user settings; Copilot CLI: not turned off by `disableAllHooks` or `disable_all_hooks` in the user settings or the current repository's `.github/copilot` or `.claude` settings files; Codex: each CedarLoom hook trusted in `/hooks` for the plugin folder as it is now, since Codex runs a plugin hook only while the folder's contents match the ones you trusted, with the plugin enabled and Codex's `hooks` and `plugins` features on; the plugin's own check, which Orca runs before a Codex worker starts), each `features.<name>`, `models.build`, `models.light`, `models.review` and `verifier`, as that agent runs them.
- The suggestions are the loader's defaults, the actual config is the one the loader resolves for the current folder.
- Where the install whose config loader this command runs (the `pluginAgent`'s, else the first agent's found) has none, as an older one, its agent has the row `config`, `missing`, whose `fix` names `cedarloom update` (OpenCode: its clone's `git pull` and install), and no agent has `features.*`, `models.*` or `verifier` rows.
- It writes nothing and exits 1 only when the loader refuses the config.

## `cedarloom config set [--scope user|owner|local|project|host] <key> <value>`

Sets a key of the config file of the scope: `user` (the default) the user config; `project` the `cedarloom.json` of the repository whose top folder is the current folder, refused where that file is the user config; `owner` the user config's `owners["<login>"]` entry of that origin's owner, and `local` its `repos["<owner/repo>"]` entry of the repository whose origin the current folder has, an existing entry found ignoring case; `host` this machine's limits, `host.json` in the watcher's state folder ([its keys](https://cedarloom.github.io/cedarloom/settings#hostjson)), as in `cedarloom config set --scope host cpu.holdPct 90`.

- A key the scope may not hold is refused with the loader's rule, and with `project`, `owner` or `local` so is a value the other layers of the current folder refuse (a `user` write is checked alone, as it applies in every folder); a project `cedarloom.json` that is a link or no regular file is refused, and a project write follows no link; a project key this plugin version does not know is written and named in a warning, as a newer version may read it.
- A config already refused can be repaired key by key: a write that takes a refusal away and adds none is written, as is a removal that takes one away and shows a later one; the refusals left are printed as a warning. This works inside the repository whose section is refused.
- A `host` write is checked by the watcher's own reader of `host.json`, and only a file it takes whole is written: one refused for more than one key is fixed by hand.
- The key is a dotted path (`watch.cleanupTime`); an `owner/repo` name keeps its dots, under `repos` up to the next key of a repository's entry (`repos.acme/site.github.io.flow.triggers.implement.enabled`).
- The value is JSON (`2`, `true`, `["a"]`) or else text; `null` removes the key.
- Before it replaces an existing file, it keeps that file as `<file>.bak` beside it (beside a link's target), replacing an older backup, and prints its path; the backup and the new file keep the replaced file's mode; a user config written for the first time is readable by its owner alone (0600), in a folder created for its owner alone (0700), and gets no backup, and a refused change writes none.

## `cedarloom config export <part>`

Prints one part of the user config on stdout as a plain piece of `cedarloom.json`, to save as a file and pass on: `flow.triggers.<name>` (a trigger of your own, or what you set of a shipped one, which no import takes), `guard.rules.<id>`, `autonomy.levels.<name>`, `models.<role>` or `labels.<role>`. A part the user config does not set exits 1.

- It leaves out what may name a repository, an account, a path of your machine or a secret, and prints the key of each on stderr: in a trigger `precheck` and the filters `authors`, `assignees`, `reviewers` and `query`; in a level the `repo` of an entry; in a model role a reviewer's `command`; and any text with an absolute or home path, a URL, an email address, a login your config names (`owners`, `repos`, `trustedAuthors`) or a token of a known shape. A rule's texts, commands and examples also go where they hold any `a/b` or `@name`; a `path` from the repository root stays. Comments (`//` keys) go without a word.
- An entry of a list goes whole, and so does an action of a level, which then asks: a rule or a level with half an entry would match or pass something else.
- A text of another shape stays, such as a host name, a repository named without its owner or the name of the part itself: read the piece before you pass it on. A piece that lacks a field the config needs, such as an own rule's `reason`, needs a new one before an import takes it.

## `cedarloom config import <file>`

Checks a file as `config export` prints it, with one part or several, shows what it changes in the user config (`-` what goes, `+` what comes) and writes it after your `y`. It keeps the replaced file as `cedarloom.json.bak`, writes nothing the plugin's loader refuses and nothing where the user config changed since the difference was shown. Any other answer, and a run without a terminal, writes nothing and exits 1; no flag skips the question. An agent's session cannot run it: the [guard](../plugins/guard.md) refuses the call, and the command refuses to run in a session.

- **A trigger** arrives switched off, whatever the file says: `cedarloom triggers enable <name>` switches it on. Check its filter first, as the export leaves accounts out of it. A shipped trigger is refused.
- **A built-in guard rule** may only become stricter than what your user config makes of it (off, `allow`, `ask`, `refuse`). An own rule is added beside yours.
- **An own level** never replaces one of yours and is in force nowhere until you name it in `autonomy.level`.
- **A model role or a label** replaces yours. Read a label with care: one named by `labels.ready` starts work.
- A trigger, an own rule or a level whose name is taken, for a trigger and a rule also in an `owners` or `repos` section, arrives as `<name>-2`.
- **Everything else is refused**, each key named, and then nothing of the file is written: `autonomy.level` and `autonomy.actions`, merge rules, `trustedAuthors`, a command that runs on this machine (`precheck`, a reviewer's `command`), a guard rule switched off, `features`, `null`, which would remove a part, and every other key.

## `cedarloom config migrate [--scope project] [--dry-run --json]`

Rewrites a config of an earlier form, which the loader refuses with this command's name, and changes no setting in force:

- The entries of `watch.owners`, the `repos` in them and those of `watch.repos` move into `owners` and `repos`, beside what the entry of that name holds there. `onlyMine` becomes `whoseWork`, and `enabled` and `paused` a `workMode`. A key both places set to different values stops it, and names the key.
- The work mode `watch` becomes `off`, `fix` becomes `maintain` and `build` becomes `active`. An `off` stays `off`: the watcher lists such a repository again and starts nothing there. [`cedarloom watch remove`](watch.md#cedarloom-watch-remove-owner--ownerrepo---json) takes it out of the lists.
- The key `merge` goes, as the row `autonomy.actions.merge` alone decides: where merging was on, the row stays the level's; where it was off, for all, an owner or one repository, the row there is `ask`. Where nothing merged by itself without the key, the row is `ask` for all.
- `alerts.enabled`, `resumeOnReply` and `stacks` stay off where any layer of the user config turned them off, as the earlier form had it: a `true` below that `false` goes.
- `maxWorkers` of `host.json` moves into the user config where that sets no number, and leaves `host.json`.
- A row of `autonomy` that gives an answer per risk class stops it, and the message names the row to write in its place.
- `--scope project` takes the key `merge` out of the `cedarloom.json` of the repository you are in, in the same way.

It keeps each file before the change beside it as `<file>.bak`, and writes nothing where no file holds an earlier form. [`cedarloom update`](update.md) runs it after a yes.

`--dry-run --json` writes nothing and prints `{"changes": [], "backups": [], "refused": []}`: one line per key the rewrite would change, as `<file>: <key>: <before> → <after>`, and the copies it would keep. A value that may hold a secret prints as `(hidden)`. Both are empty where no rewrite is needed or the loader would refuse the result. `refused` then holds what the loader refuses all the same, or what stops the rewrite, naming the file and the key or line. The app reads it to show the rewrite beside a refused config.
