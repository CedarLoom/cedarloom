# cedarloom export

## `cedarloom export [--since <t>] [--out <file> | --json]`

Writes an anonymous report of how CedarLoom ran on this machine to one JSON file, so you can show the maintainers what works and what does not. CedarLoom sends the file nowhere: the command opens no connection, no job runs it, and no setting turns a sending on. Read the file in any editor, then send it yourself if you want to, for example attached to an issue. An issue shows who you are; the file does not.

- `--since` takes `30m`, `12h`, `30d` or a date; the default is `30d`.
- `--out` names the file; the default is `cedarloom-report-<date>.json` in the current folder. An existing file is never overwritten.
- `--json` prints the document instead of writing a file.

The app shows the same document of the last 30 days before it saves it, with Export anonymous report on its [Health page](../../site/docs/app/web-ui.mdx#health).

The plugin's `export.mts` reads local records only: the watcher's [task records](../monitor.md#task-records), log, action log and memory readings, the [inventories](../monitor.md#inventory) and the user config. It builds the file from the fields below, never from a record with parts taken out. Each text in it is a week, a version, a setting's name, or a word of a fixed list in `packages/monitor/src/export-fields.mts`. The command runs the script under Node.js's permission model, so it can start no program and write no file, and from Node.js 25 on open no connection.

## What is in the file

Times are ISO weeks, such as `2026-W51`. Counts and tokens are whole numbers. Cores, memory and disk are classes, such as `16-32`. Counts are exact, so a short `--since` can describe a single job. `custom` stands for anything with a name of your own, `other` for a value outside its list.

| Field | What it holds |
| --- | --- |
| `schema_version` | The version of this format, `1` |
| `from` | The week the window starts in |
| `to` | The week the window ends in |
| `versions.cedarloom` | The CedarLoom versions that ran jobs in the window, and the installed one |
| `versions.node` | The Node.js version that ran the export |
| `machine.system` | `darwin`, `linux`, `win32` or `other` |
| `machine.processor` | `arm64`, `x64` or `other` |
| `machine.cores` | The number of processor cores, as a class |
| `machine.memory_gib` | The machine's memory in GiB, as a class |
| `agents[].agent` | The agent: `claude`, `codex`, `antigravity`, `opencode`, `copilot` or `other` |
| `agents[].versions` | The versions of its CLI that the inventories name |
| `agents[].sessions` | Its sessions that recorded an inventory |
| `agents[].jobs` | Its jobs the watcher started |
| `steps[].week` | The week the jobs ended in |
| `steps[].flow` | The shipped flow, `custom` for a flow of your own, `null` for a job outside a flow |
| `steps[].step` | The step of the shipped flow, `custom` for a step of your own; outside a flow the job's kind |
| `steps[].runs` | How many jobs ran the step |
| `steps[].retries` | How many of them something before them made start: a failed check, a review, a comment, a merge conflict, another reason on the pull request, a usage limit or a handback |
| `steps[].results[].result` | How the jobs ended: `done`, `merged`, `closed`, `failed`, `question`, `refused`, `stopped`, `timed out`, `stalled`, `capped`, `limit`, `taken` or `other` |
| `steps[].results[].runs` | How many ended so |
| `steps[].active_minutes` | Their active time together |
| `steps[].tokens.input` | Their input tokens |
| `steps[].tokens.output` | Their output tokens |
| `steps[].tokens.cache_write` | Their tokens written to the cache |
| `steps[].tokens.cache_read` | Their tokens read from the cache |
| `steps[].tokens_unread` | How many of the jobs have no token count |
| `failures[].week` | The week the jobs ended in |
| `failures[].result` | How they ended, as above |
| `failures[].cause` | The known cause: `no result`, `job folder gone`, `refused`, `rerun`, `github 5xx`, `branch moved`, `conflict`, `checks red`, `out of time`, `cap`, `stopped` or `other`, which holds every cause not listed here |
| `failures[].runs` | How many jobs ended so |
| `held_starts[].week` | The week the starts were held in |
| `held_starts[].reason` | The [class of the reason](../monitor.md#held-starts), or `other` |
| `held_starts[].starts` | How many starts were held for it |
| `refused_calls[].week` | The week of the calls |
| `refused_calls[].action` | The `action` the [action log](../monitor.md#action-log) files the refused calls under |
| `refused_calls[].calls` | How many calls it refused |
| `cleanups[].week` | The week of the watcher's daily cleanups |
| `cleanups[].runs` | How many ran |
| `cleanups[].freed_gib` | The disk space they freed together in GiB, as a class; `null` when none was measured |
| `cleanups[].least_free_gib` | The least free disk space after one in GiB, as a class; `null` when none was measured |
| `memory.cedarloom_gib` | The most memory CedarLoom used in the last 24 hours in GiB, as a class; `null` without a reading |
| `memory.machine_percent` | The most memory in use on the machine in the last 24 hours in percent, as a class; `null` without a reading |
| `settings[].name` | The name of a setting that your user config changes from its default, such as `features.judge` |
| `settings[].value` | Its value, only for a switch or a fixed choice such as `full`; otherwise `null` |

`held_starts` and `cleanups` come from the watcher's log at level `info`: with `watch.logLevel` at `warn`, `error` or `off` they are empty, and `settings` names that level.

## What is never in the file

- Names of repositories, organizations, users, accounts or machines.
- Names of your own flows, skills, plugins, rules, models and servers. A setting keyed by such a name, such as `watch.repos`, shows as the setting alone.
- Paths, addresses and links.
- Numbers of issues and pull requests, and the text of issues, prompts, logs, messages or errors.
- The value of any setting that takes text or a number.
- Exact times, and exact sizes of the machine.
