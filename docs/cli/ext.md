# cedarloom ext

The extensions [cswap](../extensions/cswap.md) and [ponytail](../extensions/ponytail.md) ship with CedarLoom ([decision 0025](../decisions/0025-built-in-extensions.md)). `ext add`, `ext approve` and `ext update` refuse their ids: each runs while its switch `features.cswap` or `features.ponytail` is on in the user config, and `ext list`, `ext set`, `ext grant`, `ext revoke`, `ext run` and `ext view` take them as any other. Before each run the plugin compares the extension's folder with the digest the release was built with; a changed, added or missing file runs nothing, but for the process files Claude Code keeps in `.in_use/` of an agent plugin's folder while a session has it loaded.

## `cedarloom ext add <git url> [--id <id>] [--commit <sha>] [--json]`

Fetches one commit of an extension repository into the user-scope store (`$XDG_STATE_HOME/cedarloom/extensions/<id>`, or `extensions/<id>` of an absolute `$CEDARLOOM_STATE_DIR`) via the plugin's `ext.mts`, validates `cedarloom-extension.json` from git's object database, and records it in `extensions.json` as not approved.

- Accepts `https://`, `ssh://`, `file://` or scp-like URLs without embedded credentials.
- Without `--commit`, pins the remote `HEAD`; with `--commit`, requires a full 40- or 64-character hex commit id. A given commit installs only when a branch or tag of the source holds it: GitHub serves any commit of a repository's fork network by its id, and a commit only a fork holds is refused with exit 1. A commit that is no branch or tag tip has the source's branches and tags fetched once, with their whole history, into a temporary repository in the store that is removed after.
- Fetches and checks out with hooks, submodules and filters off; nothing from the extension runs at `add`.
- Follows your git config's `url.<base>.insteadOf` rewrites: an https or ssh URL may be fetched over either, a `file://` URL over file alone, and a rewrite to any other transport is refused. `extensions.json` records the URL as typed.
- With `--id`, installs only an extension whose manifest declares that `id`; another one is refused before anything is installed.
- `--json` prints `{"id", "version", "commit", "source", "approved": false}`; a refusal prints an [error document](../../cli/README.md#errors), `extension.id-mismatch` or `extension.installed` where one of them is the reason.
- Refuses an extension id already in the store or shipped with CedarLoom, a symbolic-link or oversized manifest, any manifest contract error, or a [flow](../../site/docs/extensions/where-to-hook-in.mdx#flows) that is broken or names a skill the extension does not hold, leaving nothing behind.

## `cedarloom ext list [--json]`

Prints each extension that ships with CedarLoom, marked `built in` with `on` or `off`, and each installed one from `extensions.json`: `id`, `version`, `commit`, approval state, `source` and contributions.

- `--json` prints an array of `{ id, version, source, commit, approved, contributions, accounts, views, actions, settings, themes }`, sorted by `id`. An extension that ships with CedarLoom also has `builtIn: true`; its `approved` is whether its switch is on, `commit` the digest of its files, and `replaces` the source of an installed copy whose place it takes. `update`, `{ version, commit }`, is a fetched version that waits for its approval while the approved one stays in use. `accounts` names its accounts providers, each view and setting carries optional `slot`, each action carries `view` or `slot` plus optional `when`, `row`, `input`, `timeout` and `reply`, and `granted`, whether the app runs it without asking ([`ext grant`](#cedarloom-ext-grant-id-action---commit-sha)), each setting carries `value` when stored, and each theme its `name`, `title`, `scheme` and `colors`.

## `cedarloom ext approve <id> [--commit <sha>] [--confirm <id> | --dry-run]`

Prints the installed extension's `source`, pinned `commit`, description, every contribution and what its files hold, then marks that commit approved in `extensions.json` (`approved: true`, `approvedAt`, `approvedCommit`). After an `ext update` of an approved extension it does so for the fetched version, which then takes the place of the approved one and drops its grants.

- For each flow it prints its name and description, the steps that write the workspace, the scripts its steps run, the models they name, every file of the skills they use, the steps that review with their skill and model, or that none does, its gates, the step it starts at, and each step as it is written, its text for the worker included.
- For each agent plugin it prints what Claude Code loads of it: skills, commands, agents, output styles, workflows, themes, programs in `bin/`, hooks, MCP servers, language servers, monitors and settings, each configuration whole, as JSON, with the front matter of each skill and command as it is written, other manifest keys and the plugin's other files. What starts a command on this machine comes last, under `runs on this machine`: hooks, servers and monitors with a command, programs in `bin/`, front matter that can add hooks or allow tools, and each command a skill runs as it loads. What cannot be read or shown is named there too.
- It names each character a reader does not see, such as a zero-width or a bidirectional one, by file, code point and line, in every text and file name of the extension, and the files it did not search.
- For a fetched update it lists the files added, changed and removed since the approved commit.
- These are facts of the files, not a verdict: what a program or a text does is yours to judge.
- With `--dry-run`, prints the same and approves nothing. The app shows this text before it asks for the id.
- Refuses an extension whose folder in the store does not hold its commit, which `ext update` fetches again, and one whose review would be longer than 1 MB or read more than 200 MB. An agent plugin with a path that some file systems take for another one, as `Hooks/` for `hooks/`, with a manifest path that is absolute or has a `..` in it, with more than 100 paths under one key of its manifest, or with more than 1 MB of configuration, is refused too.
- Prints a warning that CedarLoom did not review the code, and requires typing `<id>` back on a TTY or passing `--confirm <id>`.
- With `--commit <sha>`, a full 40- or 64-character hex commit id, approves only that commit, such as the one `ext add` printed; where another one waits it exits 1 and approves nothing. The app passes the commit it showed.
- Refused by the guard in agent sessions so only the owner approves outside code.

## `cedarloom ext update <id> [--commit <sha>]`

Fetches the remote `HEAD` (or given full 40- or 64-character hex `--commit`, which a branch or tag of the source must hold, as for `ext add`) from the extension's stored `source`, validates `cedarloom-extension.json` (requiring the same `id`), and records it as not approved.

- While the extension is approved, the fetched version waits beside it (`next` in `extensions.json`): the approved commit stays in use with its grants until `ext approve` names the new one. A later update takes the waiting version's place.
- An extension that is not approved is replaced at once, and its grants are dropped.
- When already at that commit with the same manifest, reports so, drops a version that waits and keeps the approval; a store folder that does not hold the commit is replaced by the fetched one.

## `cedarloom ext set <id> <key> <value>`

Validates the JSON text `<value>` against the JSON Schema of `<key>` in the installed extension's `settings` list and stores it under `$XDG_STATE_HOME/cedarloom/extensions/settings.json` (mode `0600`).

- `null` removes the stored value, so the schema's default holds again, and changes nothing where none is stored. Where the setting's schema takes `null` as a value, it is stored.
- Refuses undeclared keys, invalid JSON, values that fail the setting's schema, or settings whose schema marks them secret (`writeOnly`, `secret`, `x-secret`, or `format: "password"`), writing nothing.

## `cedarloom ext grant <id> <action> [--commit <sha>]`

Lets the app run an action of an approved extension on a click, without its confirmation, and records that in `$XDG_STATE_HOME/cedarloom/extensions/grants.json` (mode `0600`) with the approved commit. The app's confirmation has the same choice as **Do not ask again for this action**.

- The grant holds for that commit only: approving another commit drops it, and the app asks again. With `--commit <sha>`, the grant is refused unless the extension is installed at that commit; the app passes the commit its list showed.
- Refuses an extension that is not approved, an action it does not declare, and an action with `input` or `timeout`, which the app asks before each run.
- Refused by the guard in agent sessions, as `ext approve` is, which also refuses a write to `grants.json` and `extensions.json`. `ext list` names the granted actions, and Plugins, Installed in the app lists them with Revoke. A `grants.json` that cannot be read hides no extension: `ext list` still lists them, with no action granted, and prints the file's error on standard error; `ext grant`, `ext revoke`, `ext remove`, the approval of an update and the update of an extension that is not approved refuse and leave the file as it is.

## `cedarloom ext revoke <id> <action>`

Removes the grant of an action from `grants.json`, so the app asks before each run of it again; exits 1 when it has none. `ext remove` drops every grant of the extension.

## `cedarloom ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json]`

Runs a command or action declared in the approved extension's `cedarloom-extension.json` as a child process without a shell, verifies its stdout is JSON matching the entry's `output` schema, and prints the validated JSON.

- When an action declares an `input` JSON Schema, `--input <json>` is required and validated against `input` before any code runs; valid input is passed as one JSON text argument after the action's `argv`. Passing `--input` to a command or an action without `input` is refused before any code runs.
- When an action declares a `row` (the key column of its table view, or `"id"` on `accounts.row`), `--row <json>`, the row's key as a JSON string or finite number, is required, and the action gets one JSON text argument after its `argv` instead of the bare input: `{"row": <key>}`, plus `"input"` when it declares one. Passing `--row` to a command or an action without `row` is refused before any code runs.
- An action runs only with `--confirm`, the owner's confirmation of this run, or where it is granted at the approved commit (`ext grant`); otherwise it is refused before any code runs, as is an action with a grant of another commit, or one that takes an `input` or has a `timeout`, which no grant covers. A command needs neither. The guard refuses `--confirm` in agent sessions; the app passes it when its confirmation was given.
- `cedarloom ext run <id> <check> --point <point>` runs a check of the extension as the watcher does at that [flow point](../watcher/config.md#flowpoints), with the point's JSON document on standard input, and prints its answer. It takes no `--row`, `--input` or `--confirm`.
- With `--commit <sha>`, refuses an extension installed at another commit before any code runs; the app passes the commit its list showed.
- Refuses unapproved extensions, mismatched `approvedCommit`, modified or untracked store folders, tampered manifests, or symlinked executables before running any code.
- Passes only an allowlist of environment variables (`PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR`, `TZ`, plus `GIT_TERMINAL_PROMPT=0`); no GitHub, agent or provider tokens are forwarded.
- Passes the extension's validated settings from `$XDG_STATE_HOME/cedarloom/extensions/settings.json` (or `{}` when unset) as JSON on stdin.
- Runs the process in its own process group, kills the group when the command finishes, times out (30 seconds) or exceeds the stdout cap (1 MiB), or when `ext run` gets `SIGINT`, `SIGTERM` or `SIGHUP`, and refuses non-JSON or schema-failing output.
- An action that declares `timeout` (1 to 3600 seconds) runs up to it and prints JSON lines as they come: `{"progress": text}`, `{"ask": text}` and, last, `{"output": value}`, its checked output. Where it declares `reply`, each line on standard input must be JSON that passes `reply`, and is passed on to it ([Long-running actions](../../site/docs/extensions/reference.mdx#long-running-actions)).
- These limits are not a sandbox: the process runs as you, with your files and your network.

## `cedarloom ext view <id> <view> [--json]`

Prints the data of a view of an approved extension as `ext run` prints its command's output, for the app to draw ([Scheduled refreshes](../../site/docs/extensions/reference.mdx#scheduled-refreshes)).

- For a view with `refresh`, it prints the output the watcher's last refresh kept in `$XDG_STATE_HOME/cedarloom/extension-views/<id>/<view>.json` while that is younger than twice the interval and of the approved commit and settings that are current.
- Otherwise it runs the view's command at once with the `ext run` checks and limits. For a view with `refresh` it holds the store's lock meanwhile, waits up to 45 seconds for a change of the store or a refresh to finish, and keeps the output.
- A run of one of the extension's actions drops the outputs kept of its views, which it may have changed.

## `cedarloom ext remove <id>`

Deletes an extension's record from `extensions.json`, its folder from `$XDG_STATE_HOME/cedarloom/extensions/` and its views' kept outputs from `$XDG_STATE_HOME/cedarloom/extension-views/`.

- For a built-in extension's id, deletes the copy installed under it before and keeps its settings and grants, which are the built-in one's.
- Exits 1 when the id has neither a record, a folder nor kept view outputs; removes an orphan folder or kept outputs left without a record, as after a removal that failed while it deleted them.
