# CedarLoom monitor

Shows what your agents do: a [mishap log](plugins.md#mishap-log) with `/mishaps`, and a usage report of your Claude Code, Codex and Antigravity sessions with `cedarloom report` ([CLI](../cli/README.md)), which finds the plugin in Claude Code's plugin list. The monitor ships in the `cedarloom` plugin and `features.monitor` in `cedarloom.json` switches it, off by default ([Features](plugins.md#features)). Its scripts, `mishap.mts`, `scan.mts`, `report.mts` and `summary.mts` in the plugin folder, need the Node.js version of the [Requirements](../README.md#requirements) and install nothing. The usage report script refuses with a message while the feature is off.

## Mishap trends

`node mishap.mts list --json` prints one object, `schema_version` 1, with `causes`: per cause its `slug`, `kind`, `status`, `status_date` (the date `/mishaps` set the status, for `done` the accepted date, `null` without one) and `seen` (the dates of its Seen lines). An `accepted` or `done` cause also has `seen_per_week_before` and `seen_per_week_after`: its Seen lines per 7 days in the 28 days up to and including the status date, and in the 28 days after it (`null` until those days are over). Days count in UTC, and `add` writes its dates in UTC. A fix whose cause is seen as often after as before is a candidate for removal. The JSON never holds a cause's text, cost or who, and the script refuses to print any other key.

## Usage report

`cedarloom report [24h | 7d | 30d | all] [--since <period or date>] [--host <host>] [--project <name>] [--hash-projects]` runs `scan.mts` and prints one table: the ten most used tools, skills and subagents of the period (default `7d`), each with its host and error count. `--host claude`, `codex` or `antigravity` keeps one host's sessions.

Then it runs `report.mts`, which writes one HTML page to `${XDG_STATE_HOME:-~/.local/state}/cedarloom/report.html` and prints its path. The page takes the same arguments (the mishap charts always cover the whole log), holds the output of `scan.mts --json` and `mishap.mts list --json` and the [watcher's task outcomes](#task-records) counted per day and nothing else, and opens offline from the file, in light and dark. It shows:

- tiles for sessions, tool calls, tool error rate, tokens (input, output and cache writes) and the task merge rate, each with a sparkline per day;
- tokens per day, split by model or by host with a toggle, the task outcomes per day, and the tool error rate per day;
- the top skills, subagents and tools with their host and errors, and the project folders by tokens;
- the mishap causes as a heat strip, one row per cause and one cell per day, with kind, status and Seen count;
- "Did the fixes work?": per accepted or done cause with both rates, Seen per week before and after; after not lower reads "removal candidate".

The picker above the tiles lists the repositories by tokens; the folders whose sessions have no repository come last, by tokens, under "No repository". A repository shows the tiles, the usage charts and the task outcomes (with their merge rate tile) of all its folders. A folder, picked there or with a click on a bar of the folders by tokens, shows the tiles and the usage charts of that folder alone. "All repositories" shows all again. The fragment `#project=<label>` holds the pick, a repository or a folder, so a reload keeps it. The transcript file and skipped line counts and the mishap charts are never filtered, and the task outcomes are not filtered by folder.

The host row under the picker lists "All hosts" and each host with sessions in the data. A host shows its tiles and charts alone, together with the picked repository or folder. A task outcome counts for no host, so with a host picked the task merge rate and outcomes read "not recorded". While Antigravity's tokens are in view, the tokens subtitle notes that Antigravity records no cache writes. A model keeps its color whatever the picks. The fragment holds the host as `host=<host>` and the split by host as `split=host`.

Each chart has a tooltip and a table view. The page inlines Chart.js and chartjs-chart-matrix from `vendor/`, beside their MIT license texts.

The script reads the session transcripts of three hosts:

- Claude Code: `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`), each session's file and the transcripts of its subagents, which count for that session. The project label is the transcript folder name, which Claude Code derives from the project's path.
- Codex: `$CODEX_HOME/sessions` (default `~/.codex/sessions`), one file per session. A subagent's file names its parent thread and counts for that session. The project label is the session's working folder, written as Claude Code writes it, so a project has one label on every host.
- Antigravity: `~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl`, one file per conversation. A subagent runs as a conversation of its own and counts as its own session. The project label is the conversation's workspace, which the script reads from the conversation's database in `conversations/` with Node.js's built-in SQLite module, written as Claude Code writes it; `other` when the database holds none.

Each session belongs to a repository:

- With the monitor on, the SessionStart hook appends one line to `sessions.jsonl` in `${XDG_STATE_HOME:-~/.local/state}/cedarloom`: the session id and the repository of its folder. The scan takes a session's repository from its last line there.
- A session without a line takes the repository of its last working folder that is still a git work tree.
- A repository is `owner/repo`, the last two path parts of its origin's URL on any host, in lower case. Without an origin, or with one that is a local path, it is `local/<name>`, the folder name of its main work tree, so its worktrees count as one.
- A folder outside any git repository, an origin URL whose path has fewer than two parts, or a name with characters other than letters, digits and `. _ -`, gives none.

It counts per host, project, session and day (UTC):

- tools, Claude Code's MCP tools (`mcp__<server>__<tool>`) included, and the calls whose result was an error. Codex runs most tools from a script through its `exec` tool, which counts as one call and as an error when the script fails; a script that outlasts its call reports its failure on the `wait` call that collects it;
- skills: a `Skill` tool call, a slash command whose skill text follows it, and a read of a `SKILL.md` file (named by its folder): on Codex each `SKILL.md` path in a call's input and a skill the user names, on Antigravity a `read_file` of one;
- subagents: the `subagent_type` of an `Agent` or `Task` call (`general-purpose` when it names none), the `agent_type` of a Codex `spawn_agent` call and the `TypeName` of an Antigravity `invoke_subagent` call (`other` when either names none);
- tokens per model: input, output, cache write and cache read. Codex counts reasoning tokens as output; Antigravity reports no cache writes, and a compaction's tokens count for the model before it.

It skips records it does not know and counts the lines it cannot parse. `--project` keeps the sessions whose repository or folder name contains the text, in any case, or whose label is the text. `--worktree <path>` keeps the sessions whose first working folder is the path, and reads no other transcript past that folder: the watcher reads a worker's tokens with it. `--json` prints the counts instead of the table. For cost, use [ccusage](https://github.com/ryoppippi/ccusage): the plugin keeps no price table.

## What is stored

The scan writes no file, the report only its page or its [shareable summary](#shareable-summary), and none of them makes a network call; nothing leaves the machine. Its output, the table or the JSON, holds only these fields, and the script refuses to print any other key:

- the host: `claude`, `codex` or `antigravity`;
- tool, skill, subagent, plugin and MCP server names, each one word of letters, digits and `. _ : @ -` (anything else becomes `other`);
- counts and error counts;
- the start of the period and the day of each count;
- session ids, from the transcript file names, Codex's session records and Antigravity's conversation folders;
- model names and token totals;
- an account: the first 12 hex digits of the SHA-256 of the Claude Code account id its transcript's session owner records name, `null` on Codex and Antigravity;
- a project label: a folder name Claude Code derives from the project's path, as above, or with `--hash-projects` the first 12 hex digits of its SHA-256;
- a repository: `owner/repo`, `local/<name>` or `null`, as above, or with `--hash-projects` the first 12 hex digits of its SHA-256.

It never stores prompt text, assistant text, thinking, tool input or output, file contents, file paths, shell commands or secrets; `sessions.jsonl` holds only session ids and repositories. It reads a tool input and a conversation's workspace in memory only to find a name or a label. No setting adds a field beyond this list.

## Shareable summary

`node report.mts --summary` writes `summary-<date>.md` (UTC date) to `${XDG_STATE_HOME:-~/.local/state}/cedarloom/` in place of the page and prints its path. It takes `--since` and `--host` as the page does, and no `--project`. It reads only what the page reads, and holds rates instead of totals, so users with different volumes compare.

The front matter holds `schema_version` (2), `plugin_version`, `host` (the `--host` value, else `all`), `period` (the `--since` value, a date cut to the day, default `7d`) and `days`: the whole days of the period (`7d` is 7, `<n>h` its started days, a date to today), for `all` the first to the last day with usage, tokens, task outcomes or Seen lines. Four tables follow:

- Usage: per kind and name, uses per session and errors per 100 uses, over the projects of the period and the hosts `--host` keeps.
- Tokens: per model, its share of the tokens (input, output and cache writes), over the same hosts.
- Task outcomes: per outcome, its share of the task ends of all hosts; the `merged` row is the merge rate.
- Mishaps: per kind and status, the causes in the whole log and their Seen lines per 7 days of the period.

A name stays only when it names no user or project; any other becomes `other`:

- a Claude Code tool that is one capitalized word, and the Codex and Antigravity tools on the script's list; an MCP tool becomes `mcp`;
- a skill of this plugin, and a subagent of this plugin by the name its host gives it, both as `cedarloom:<name>`;
- Claude Code's built-in subagents `general-purpose`, `Explore`, `Plan`, `statusline-setup` and `claude-code-guide`;
- a model of the `claude`, `gpt`, `gemini` or `o<digit>` family whose further parts are version numbers or words on the script's list, so a deployment or gateway alias becomes `other`.

The file holds no project, repository, session id, path, user name, prompt, cause slug, cause text, cost or who. The script reads its own text back against an allowlist of keys, tables, columns and values, and refuses to write a file outside it. Read the file before you share it: you decide what leaves your machine, and nothing sends it anywhere.

`node summary.mts merge <file or folder>...` reads many users' summaries (a folder adds its `.md` files) and prints one aggregate Markdown. It treats every file as untrusted data: a file over 1 MB, with another `schema_version`, an unknown or missing front matter key, an unknown or repeated table or row, other columns, a name the summary would not write or any line outside the schema is refused with its path and line number, and nothing is printed. The aggregate holds `users` (the count of distinct files: share one file per user) and per row the users that have it and the median of each rate over them. Usage rows rank first by the users with 10 or more errors per 100 uses, the rows an improvement starts from.

## Task records

The [watcher](watcher.md) keeps one record per task, from the queue or claim of its issue to the merge or close of its pull request. It appends one JSON event per line to `tasks.jsonl` in its state folder, before the job the event comes from leaves `jobs.json`, so its cleanup loses none. `cedarloom tasks [--json] [--since <time>]` ([CLI](../cli/README.md)) folds the events into the records and lists those that ended at or after `--since` (`<number>` and `m`, `h` or `d`, or a date) or have not ended. A line a crash cut off is skipped, so a crash loses at most that event.

An event names `at` (UTC), `repo` (`owner/repo`), `issue` and `pr` (`null` where it has none) and one of:

- `queued`: the [start order](watcher.md#start-order) first held the ready issue in this watcher run;
- `claimed`: a coordinator started for the issue;
- `ended`: one of the watcher's workers ended, coordinators and scheduled runs apart: its job id, `kind` (`build`, `follow-up`, `conflict` or `fix`), `start`, `outcome`, `runtime`, `host` (where the watcher started it, `null` for a coordinator's worker) and `tokens`;
- `closed`: its pull request merged or closed, with what GitHub holds of it: `state`, `pushed` (the first push), `opened`, the CI rounds, the reviews, the watcher's questions and each `needs-owner` label's time.

The events of a pull request join those of the issue an event names beside it; a fix worker with neither is a task of its own. A worker's `tokens` come from the [usage scan](#usage-report) of its worktree's transcripts since it started: per host, model and account, its input, output, cache write and cache read tokens. They are `null` while the monitor is off, since the scan refuses then.

A record holds `repo`, `issue`, `pr`, `outcome`, `start` and `end` (`null` until it has an outcome), its jobs, and a start and end per phase:

- `queued`: from the first hold to the claim;
- `claimed`: from the claim to the first push;
- `build`: from the start of its first `build` or `fix` worker to the end of its last;
- `push`: from the first push (its first Actions run, or the pull request when that came first) to the pull request;
- `ci`: per head of the pull request, its Actions runs from the first created to the last updated, once all completed: `red` when one failed, timed out, was cancelled or failed to start, else `green`;
- `review`: per GitHub review with a body or a verdict, and per comment with findings, from the last CI round's start before it to the review;
- `fix`: per `follow-up` and `conflict` worker, its run;
- `owner`: per `needs-owner` label, until its removal or the close;
- `merge`: from the end of the last green CI round to the merge.

Its `counts` hold the red and green CI rounds, the review findings by severity (the `Blocking`, `Important` and `Minor` lines of the review text kind), the follow-up and conflict rounds and the watcher's questions. The `outcome` is one of:

- `merged` or `closed`: its pull request merged or closed;
- `failed`: its last worker failed, or ended without a pull request; one that opened a pull request on its branch but left no readable result file counts as done, not failed;
- `stopped`: `cedarloom stop` stopped its last worker, or something else did before it opened a pull request;
- `timed out`: the watcher stopped its last worker at its time limit;
- `null`: no end yet, such as a worker that ended done while its pull request is open, or a claim after its last worker ended, as a retry starts.

An event holds times, counts, outcomes, runtime and host names, model names, job ids and hashed account ids only, as the usage scan stores them ([What is stored](#what-is-stored)): never a prompt, reply, code, path or command. The report page counts the records that ended per day of their end, outcome and repository (hashed with `--hash-projects`) from the start of its period to today and drops every other field; the merge rate is merged of all ends. A repository pick on the page narrows them; `--project` does not.

## JSON output

`node scan.mts --json` prints one object, `schema_version` 4:

| Field | Value |
|---|---|
| `schema_version` | `4`; a change to the fields below raises it |
| `since` | the start of the period (ISO 8601), `null` for `all` |
| `files`, `sessions`, `skipped_lines` | transcript files read, sessions counted, lines that were not JSON |
| `usage` | one row per host, project, session, day, kind and name: `host`, `project`, `repo` (the session's repository or `null`), `session`, `day`, `kind` (`tool`, `skill` or `subagent`), `name`, `count`, `errors` |
| `tokens` | one row per host, project, session, day, model and account: `host`, `project`, `repo`, `session`, `day`, `model`, `account`, `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` |
