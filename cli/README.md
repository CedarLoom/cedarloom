# cedarloom

The `cedarloom` command starts, stops and steers CedarLoom's [watcher](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md) and edits your user config, from any terminal. It works with the CedarLoom plugin you installed in Claude Code, Codex, Antigravity or Copilot CLI: it runs the plugin's scripts from its install folder, and shares with the plugin the packages that name the watcher's state files and the rules it checks an argument by. `cedarloom setup` sets up CedarLoom for a repository (with `--machine`, this computer alone, before any repository); the `/setup` skill runs it as part of a guided setup and drafts the repository's agent instructions.

## Install

```sh
npm install --global @cedarloom/cli
```

It needs Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later (on another version it names both and exits with 1), and the plugin `cedarloom@cedarloom` installed in the plugin agent (`pluginAgent` in your user config): `claude` (Claude Code, the default), `codex`, `antigravity` or `copilot`; where no agent has it yet, [`cedarloom setup`](https://github.com/CedarLoom/cedarloom/blob/main/docs/cli/setup.md) installs it. The command reads that key from the user config file itself; without the file or the key it takes `claude`, or, where Claude Code lacks the plugin and exactly one of the others has it, that one. Any other value is refused. It finds the install by agent:

- `claude`: the user-scope install (scope "user") in Claude Code's `installed_plugins.json`, in `$CLAUDE_CODE_PLUGIN_CACHE_DIR` when set, else in `${CLAUDE_CONFIG_DIR:-~/.claude}/plugins`. In a watcher's worker on another account it is the plugin the worker was started with (`CEDARLOOM_PLUGIN_DIR`), whatever `pluginAgent` names, except for `update`, `doctor`, `setup`, `start` and `restart`, and for `stop` while the installed plugin is whole.
- `codex`: the version folder Codex loads from its plugin cache, `${CODEX_HOME:-~/.codex}/plugins/cache/cedarloom/cedarloom/<version>`: `local`, else the highest version.
- `antigravity`: the plugin's `path` in `agy plugin list --json`.
- `copilot`: `${COPILOT_HOME:-~/.copilot}/installed-plugins/cedarloom/cedarloom`.

A command that needs the plugin while it is not installed names the agent, its install command and, where another agent has the plugin, the `cedarloom config set pluginAgent <agent>` command that uses that one. `cedarloom --help --all` names the plugin agent (`pluginAgent`). The command and the plugin share one version, since the command runs the plugin's scripts by path. When they differ, each command that runs a plugin script refuses with both versions, names what brings both to one (`npm install --global` for a newer plugin, else `cedarloom update`; in a worker started with another version, that a new worker gets the installed one) and exits 1. `update`, `doctor`, `stop`, `--version` and `--help` still run.

## JSON contract

The `--json` documents promised to readers outside this repository form one contract with a version, `{"major", "minor"}`, which `cedarloom capabilities --json` prints as `contract`. `cli/contract/contract.json` holds the version, `cli/contract/documents.json` the documents the version covers:

| Document | Command | Read by |
| --- | --- | --- |
| `capabilities` | `cedarloom capabilities --json` | the Orca panel, `@cedarloom/skills` |
| `todo` | `cedarloom todo --json` | the Orca panel |
| `overview` | `cedarloom overview --json` | the Orca panel |
| `queue` | `cedarloom queue --json` | the Orca panel |
| `tasks` | `cedarloom tasks --json` | the Orca panel |
| `run-list` | `cedarloom run list --json` | the Orca panel |
| `usage` | `cedarloom usage --json` | the Orca panel |
| `attention` | `cedarloom attention list --json` | the Orca panel, scripts |
| `error` | any command with `--json` that fails ([Errors](#errors)) | every reader |

Promised beside them:

- The document of `cedarloom export --json` (`export.schema.json`) and the file `cedarloom bench export` writes (`bench-export.schema.json`). Each carries a schema version of its own (`schema_version` and `schemaVersion`), and the contract version does not cover them.
- What CedarLoom passes to and accepts from an extension's provider of each capability (`providers/<capability>.schema.json`), which the contract version covers.

Every other `--json` document is read by the app (`app/`) alone, which reads only a cedarloom command at its own version. It has no published schema and changes without a new contract version.

`cli/contract/` holds a JSON Schema of each promised document, whose `title` names its command. The npm package ships the folder, and the site serves it at `https://cedarloom.github.io/cedarloom/schema/cli/`. A schema lists the fields its readers read; a document may hold more. The schemas in `cli/contract/providers/` are written from `packages/providers/src/<capability>/extension.schema.json` by `node .github/scripts/provider-contract.mjs`; any change of one beyond annotations raises the major, since it binds both sides. The same script writes `bench-export.schema.json` from `packages/bench/src/export.schema.json`; any change of that file's fields raises its `schemaVersion`.

The app's zod readers say what each document holds. The readers of a document are listed in `<document>.ts` in [app/packages/core/src/contract](../app/packages/core/src/contract/), or in [app/packages/use-cases/src/contract](../app/packages/use-cases/src/contract/) where the reader lives there. `.github/scripts/contract.test.mjs` runs each command and checks its document against those readers, so a field the app needs and the command drops fails there. `pnpm --dir app run contract` ([app/packages/use-cases/scripts/contract.ts](../app/packages/use-cases/scripts/contract.ts)) writes the schemas of the documents in `documents.json` and of `export` from the JSON Schema of each reader's input, `allOf` of them where several readers parse one document.

A new document adds its file of readers and its row in `.github/scripts/contract.test.mjs`. A document an outside reader takes also adds its schema file with `$schema`, `$id` and `title`, its name in `documents.json` and its row in the table above. A part whose `$comment` says it is kept by hand holds the fields only readers outside this repository read, and a promised document the app does not read is kept by hand whole. The app's check fails when a committed schema differs from what the script writes.

The version follows the promised documents and the provider schemas:

- A field removed, renamed or given another type (`null` included), or an enum value added or removed, raises the major: a reader refuses a value its enum lacks. A schema change beyond new fields, new required names and changed annotations (`$comment`, `description` and `default`, which only say what a reader may assume), a changed constraint included, counts as a break.
- A new promised document or a new field raises the minor; a document taken off the list raises the major.
- The release derives the version: a pull request changes the schemas and leaves `contract.json` as it is, so pull requests that each add a field merge in any order. The release pull request sets it one step from the version of the last release tag, the major where a covered schema since was removed or broken, else the minor where one changed or was added ([Releasing](../docs/releasing.md)). A pull request that breaks a covered schema the last release holds has its title marked breaking, as in `feat!:` (the squash commit is the title alone), or its title check fails; a schema no release shipped changes freely.
- A reader accepts a command whose major equals its own and whose minor is at least its own.
- `todo --json`, `overview --json` and `status --json`, when they could not read a part, still print their whole document, with that part empty or `null` and a `warning:` line on stderr saying what was not read, and exit 1; a reader shows the document with the warning. In `overview --json`, a failed read of a single issue or pull request, a default branch's head or a ready issue's `blocks` prints no warning and leaves the exit status unchanged ([`cedarloom overview`](https://github.com/CedarLoom/cedarloom/blob/main/docs/cli/overview.md#cedarloom-overview---json---since-time)).

## Errors

A command given `--json` that fails without printing its document prints one line on stdout, the error document `{"error": {"code", "params"}}`, beside its English text on stderr and with the same exit status as without `--json`. A reader takes the code, never the text. `packages/shared/src/failure.mts` holds the list:

| Code | Parameters | When |
| --- | --- | --- |
| `usage` | `reason` | The arguments, or the draft trigger they name, are wrong; `reason` says why or what the command takes. |
| `failed` | none | Any failure without a code of its own, some wrong arguments that only the plugin's script checks included, such as a wrong `--since` of `tasks` or `logs`; stderr says why. |
| `plugin.missing` | none | No agent has the plugin: `cedarloom setup` installs it. |
| `folder.not-a-clone` | `path` | `setup`: the folder is not the top folder of a git clone, or has no origin. |
| `host.unknown` | none | `setup`, `watch add`: the origin or the address is on no host CedarLoom knows. |
| `login.missing` | `command` | `setup`, `watch add`: the host's CLI (`gh`, `glab` or `az`) has no login; `command` logs in. |
| `agent.missing` | none | `setup` in a clone: no agent is on PATH. |
| `repository.unknown` | `repo` | `watch add`: the host has no such repository, or your login cannot see it. |
| `flow.unknown` | `id` | No flow template has this id. |
| `flow.conflict` | `id`, `expected`, `actual` | The saved template is not the one `--expect` names; each is a `planHash`, or `none` for no template. |
| `flow.invalid` | `reason`, `step` | A template, or a write of one, is refused; `step` is the id of the step the reason names, absent without one. |
| `run.unknown` | `run` | `run show`, `run log`: no run has this id. |
| `trigger.unknown` | `name` | No trigger has this name. |
| `config.rewrite` | `changes`, `backups` | `update` needs the config rewritten and nothing said yes (`--migrate-config`); without a terminal, printed also without `--json`, which `update` does not take. |
| `extension.installed` | `id` | The extension is in the store already. |
| `extension.id-mismatch` | `expected`, `actual` | The manifest at the source declares another id than the one asked for. |

`sign-in`, and `ext run` of a long-running action, that fails after it printed a line of its run prints no error document; its exit status says that it failed.

A later version can add a code, which raises no contract version, so a reader treats one it does not know as `failed`.

## Commands

`cedarloom --help` shows the daily commands, `cedarloom --help --all` every command, and `cedarloom <command> --help` one command's lines. `--help` or `-h` anywhere before a `--` prints the help and runs nothing. A wrong option is named in the error. [docs/cli/](https://github.com/CedarLoom/cedarloom/tree/main/docs/cli) describes each in a page of its own, named for the command: `docs/cli/<command>.md`.

`cedarloom task <owner/repo#n|KEY-n>` shows one task in full and `cedarloom pr [<owner/repo#n>]` one pull request, or your open ones ([task](https://github.com/CedarLoom/cedarloom/blob/main/docs/cli/task.md), [pr](https://github.com/CedarLoom/cedarloom/blob/main/docs/cli/pr.md)).

`cedarloom tasks` takes the filters of the app's Tasks page as options, such as `--created-by outside --problem reverted`; an unknown value prints the known ones ([tasks](https://github.com/CedarLoom/cedarloom/blob/main/docs/cli/tasks.md)).

## Capability list

`capabilities.json` lists what CedarLoom itself does. The npm package ships it, and the CedarLoom Directory reads it as `@cedarloom/cli/capabilities.json` at a pinned version and labels each of its items as one that complements CedarLoom, overlaps it or may conflict with it. A change reaches the Directory once it moves to the release that carries it.

- `version`: rises when the shape of the file changes.
- `capabilities`: one entry per capability, each with:
  - `id`: a stable kebab-case name the Directory refers to.
  - `text`: one plain sentence on what the capability does.
  - `owner`: the plugin that owns it, or `@cedarloom/cli` for the `cedarloom` command.

The list names no other product. `.github/scripts/capabilities.test.mjs` checks its shape in CI.

## Files the commands write and read

Every command that changes the config (`setup`, `watch`, `mode`, `merge`, `config set`, `config import`, `hooks add|remove`, `chat connect|disconnect`, `triggers enable|disable|remove`) writes the user config, `$XDG_CONFIG_HOME/cedarloom/cedarloom.json` (`~/.config` when the variable is unset or not absolute), except `config set` and `triggers enable|disable|remove` with `--scope project`, which write the repository's `cedarloom.json`, and `config set --scope host`, which writes `host.json` in the watcher's state folder, checked by the watcher's own reader of it. It checks the result with the plugin's config loader, the one the watcher uses, a project config over the user config and its local entry, and writes nothing that the loader refuses; `--scope project` and `--scope local` also write nothing while the loader refuses the config of the current folder; it writes through a temporary file, then wakes a running watcher so it reads the change on its next poll.

`uninstall` removes the plugins and Codex's review agents, and with `--purge` the config, state and data folders ([uninstall](https://github.com/CedarLoom/cedarloom/blob/main/docs/cli/uninstall.md)).

`todo` writes only the script file you name and the run heads below, `task` and `pr` with a reference only `job-costs.json` and `run-heads.json` there, `report` with `--json` only `report-ready.json` in the state folder, `tasks` with `--json` and `measures` with `--cost` only `job-costs.json` in the watcher's state folder; `lint`, `mishaps`, `inventory`, `tickets`, `ext list`, `ext run`, `watch list` and `watch plan` write nothing. `ext run` reads `$XDG_STATE_HOME/cedarloom/extensions/extensions.json`, `grants.json`, optional `settings.json`, and the approved extension folder; `ext view` reads them too, and writes only `$XDG_STATE_HOME/cedarloom/extension-views/` and the store's `extensions.lock`. `ext add`, `ext approve`, `ext update`, `ext set` and `ext remove` write only under `$XDG_STATE_HOME/cedarloom/extensions/` (`extensions.json`, `settings.json`, `extensions.lock` and one folder per extension id). `list`, `logs`, `status`, `todo`, `queue`, `overview`, `model` and `attention list` read the watcher's own state files, `model choices` reads the issue and its repository's config, and `cap`, `queue add|move|remove`, `model set|clear` and `attention seen|resolve|restore` have the watcher's script write `caps.json`, `queue.json`, `overrides.json` and `attention.json` there; the command keeps none but `actions.jsonl`, one line per command that changes something, and `computer-id`, the random id of this computer those lines name ([history](../docs/cli/history.md)), `watch-removed.json`, what each `watch remove` took out, `status-line.json`, the counts that `status` writes there and `statusline` dates when it starts a refresh, and `run-heads.json` there, the head repository of each CI run the watcher, `todo` and `status` read, kept 30 days.
