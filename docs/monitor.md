# CedarLoom monitor

Shows what your agents do: a [mishap log](plugins.md#mishap-log) with `/mishaps`, and a usage report of your Claude Code and Antigravity sessions with `/report`. The monitor ships in the `cedarloom` plugin and `features.monitor` in `cedarloom.json` switches it, off by default ([Features](plugins.md#features)). Its scripts, `mishap.mts` and `scan.mts` in the plugin folder, need the Node.js version of the [Requirements](../README.md#requirements) and install nothing. The usage report script refuses with a message while the feature is off.

## Mishap trends

`node mishap.mts list --json` prints one object, `schema_version` 1, with `causes`: per cause its `slug`, `kind`, `status`, `status_date` (the date `/mishaps` set the status, for `done` the accepted date, `null` without one) and `seen` (the dates of its Seen lines). An `accepted` or `done` cause also has `seen_per_week_before` and `seen_per_week_after`: its Seen lines per 7 days in the 28 days up to and including the status date, and in the 28 days after it (`null` until those days are over). Days count in UTC, and `add` writes its dates in UTC. A fix whose cause is seen as often after as before is a candidate for removal. The JSON never holds a cause's text, cost or who, and the script refuses to print any other key.

## Usage report

`/report [24h | 7d | 30d | all] [--since <period or date>] [--project <name>] [--hash-projects]` runs `scan.mts` and shows one table: per agent, the ten most used tools, skills and subagents of the period (default `7d`), each with its error count.

It reads the Claude Code transcripts in `${CLAUDE_CONFIG_DIR:-~/.claude}/projects` and the Antigravity conversations of the app and its `agy` CLI, one SQLite database each in `~/.gemini/antigravity/conversations` and `~/.gemini/antigravity-cli/conversations`, opened read-only; a folder that does not exist is skipped. Neither format is a documented interface: the Antigravity reader follows `agy` 1.5.25. A subagent's conversation counts for the session that started it. Antigravity records no cache writes, so its rows hold `null` there.

It also runs `report.mts`, which writes one HTML page to `${XDG_STATE_HOME:-~/.local/state}/cedarloom/report.html` and prints its path. The page takes the same arguments (the mishap charts always cover the whole log), holds the output of `scan.mts --json` and `mishap.mts list --json` and the [watcher's worker outcomes](#worker-outcomes) counted per day and nothing else, and opens offline from the file, in light and dark. It shows:

- tiles for sessions, tool calls, tool error rate, tokens (input, output and cache writes) and the worker merge rate, each with a sparkline per day;
- tokens per model per day, the worker outcomes per day, and the tool error rate per day;
- the top skills, subagents and tools with their errors, and the projects by tokens;
- the mishap causes as a heat strip, one row per cause and one cell per day, with kind, status and Seen count;
- "Did the fixes work?": per accepted or done cause with both rates, Seen per week before and after; after not lower reads "removal candidate".

The project picker above the tiles, or a click on a bar of the projects by tokens, shows the tiles and the usage charts for that project alone; "All projects" shows all again. The fragment `#project=<label>` holds the pick, so a reload keeps it. The transcript file and skipped line counts, the worker outcomes (with their merge rate tile) and the mishap charts are not filtered by project.

Each chart has a tooltip and a table view. The page inlines Chart.js and chartjs-chart-matrix from `vendor/`, beside their MIT license texts.

The script reads the Claude Code transcripts in `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`): each session's file and the transcripts of its subagents, which count for that session. It counts per project, session and day (UTC):

- tools, MCP tools (`mcp__<server>__<tool>`) included, and the calls whose result was an error;
- skills: a `Skill` tool call, a slash command whose skill text follows it, and a read of a `SKILL.md` file (named by its folder);
- subagents: the `subagent_type` of an `Agent` or `Task` call (`general-purpose` when it names none);
- tokens per model: input, output, cache write and cache read.

It skips records it does not know and counts the lines it cannot parse. `--project` keeps the projects whose folder name contains the text, in any case, or whose label is the text. `--json` prints the counts instead of the table. For cost, use [ccusage](https://github.com/ryoppippi/ccusage): the plugin keeps no price table.

## What is stored

The scan writes no file, the report only its page, and neither makes a network call; nothing leaves the machine. Its output, the table or the JSON, holds only these fields, and the script refuses to print any other key:

- tool, skill, subagent, plugin and MCP server names, each one word of letters, digits and `. _ : @ -` (anything else becomes `other`);
- counts and error counts;
- the start of the period and the day of each count;
- the agent, `claude` or `antigravity`;
- session ids, from the transcript and conversation file names;
- model names and token totals;
- a project label: the transcript folder name, which Claude Code derives from the project's path (Antigravity: the same name for its first workspace, `other` without one), or with `--hash-projects` the first 12 hex digits of its SHA-256.

It never stores prompt text, assistant text, thinking, tool input or output, file contents, file paths, shell commands or secrets. It reads a tool input in memory only to find a name. No setting adds a field beyond this list.

## Worker outcomes

The [watcher](watcher.md) appends one JSON line to `outcomes.jsonl` in its state folder each time one of its workers ends, coordinators and weekly runs apart. A line holds only `day` (UTC), `outcome`, `runtime`, `model` (one word as above, `null` for a coordinator's worker) and `issue` (the issue or pull request number, `null` without one). The outcome is one of:

- `merged`: the watcher merged the pull request; the last worker on it gets the line, when the merge happens;
- `failed`: the worker failed, or ended without a pull request; one that opened a pull request on its branch but left no readable result file counts as done, not failed;
- `stopped`: `cedarloom stop` stopped it, or something else did before it opened a pull request;
- `timed out`: the watcher stopped it at its time limit.

Each worker gets one line at most. One with a pull request that ended done, or was stopped other than by `cedarloom stop` (the watcher stops a waiting worker when a reply starts the next), gets none until the watcher merges that pull request: a pull request merged by hand or closed leaves none. The report page counts the lines per day and outcome from the start of its period to today and drops every other field; the merge rate is merged of all ends. The lines name no repository, so `--project` does not narrow them.

## JSON output

`node scan.mts --json` prints one object, `schema_version` 2:

| Field | Value |
|---|---|
| `schema_version` | `1`; a change to the fields below raises it |
| `since` | the start of the period (ISO 8601), `null` for `all` |
| `files`, `sessions`, `skipped_lines` | transcript files and Antigravity databases read, sessions counted, lines that were not JSON and steps that were not readable |
| `usage` | one row per agent, project, session, day, kind and name: `agent`, `project`, `session`, `day`, `kind` (`tool`, `skill` or `subagent`), `name`, `count`, `errors` |
| `tokens` | one row per agent, project, session, day and model: `agent`, `project`, `session`, `day`, `model`, `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` |
