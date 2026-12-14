# CedarLoom monitor

Shows what your agents do: a [mishap log](plugins.md#mishap-log) with `/kaizen` to rank its causes, and a usage report of your Claude Code, Codex and Antigravity sessions with `cedarloom report` ([CLI](../cli/README.md)), which finds the plugin in Claude Code's plugin list. The monitor ships in the `cedarloom` plugin. In the user config `cedarloom.json`, `monitor.scripts` switches the usage scan and the watcher's daily [mishap detectors](plugins.md#mishap-log), on by default, and `monitor.mishaps` the mishap line and `monitor.analyze` the [weekly analysis](#weekly-analysis), both off by default ([Features](plugins.md#features)). Its scripts, `mishap.mts`, `scan.mts`, `report.mts` and `score.mts` in the plugin folder, need the Node.js version of the [Requirements](../README.md#requirements) and install nothing. The usage scan refuses with a message while `monitor.scripts` is off.

## Mishap trends

`node mishap.mts list --json` prints one object, `schema_version` 1, with `causes`: per cause its `slug`, `kind`, `status`, `status_date` (the date `mishap.mts status` set it, for `done` the accepted date, `null` without one), `seen` (the dates of its Seen lines) and `places`, one `{ date, repo }` per Seen line in the order of `seen`, `repo` in lower case. `node mishap.mts add --repo <owner/repo>` writes the repository on the Seen line, by default the origin of the clone that holds the current folder; outside a clone, or with an origin on another host than gh's, the line has none and `repo` is `null`: machine-wide. With `--hash-projects`, `cedarloom report` hashes each `repo` as the scan hashes a repository. An `accepted` or `done` cause also has `seen_per_week_before` and `seen_per_week_after`: its Seen lines per 7 days in the 28 days up to and including the status date, and in the 28 days after it (`null` until those days are over). Days count in UTC, and `add` writes its dates in UTC. A fix whose cause is seen as often after as before is a candidate for removal. The JSON never holds a cause's text, cost or who, and the script refuses to print any other key.

## Weekly analysis

With `monitor.analyze` on in the user config, off by default, the [watcher](watcher.md) turns this machine's mishaps, held starts and failed jobs into issue drafts for CedarLoom. `watcher/analyze.mts` holds the rules.

- **When.** Saturdays at 04:00 in machine time, in the watcher's clone of `CedarLoom/cedarloom`. With the switch off, or that repository unwatched, no run is due; while it is paused, a due run waits. A switch turned on waits for the next Saturday, and a missed week runs once on the next poll that reads the repository's config. `schedules.json` keeps its last start under `cedarloom/cedarloom analyze`.
- **Start.** It starts as a [scheduled run](watcher-scheduled.md#scheduled-runs) does: after the ready issues of that repository, one scheduled run there at a time, `schedules.spacing` after the newest scheduled start, above `schedules.minRoom`, within `scheduleHours`. It runs on the Claude candidates of the `analyze` role ([Model map](plugins.md#model-map)), which runs as the `light` role unless the user or local config sets it.
- **Skipped causes.** A cause with status `accepted`, `declined` or `done`, or one an open issue of that repository names by its slug, is left out. With no cause left, no run starts that week.
- **Brief.** It holds, as data: `mishap.mts list --json` without the skipped causes, the file of each cause left, and the output of `kaizen.mts` and `kaizen.mts --rows` for the last 7 days ([Kaizen measures](#kaizen-measures)). It tells the run to write nothing to GitHub, to change nothing in the repository, to name no local path, account or private repository, and to write logins in backticks.
- **Result.** The run writes up to three issue drafts into its result file, `drafts`: each with `slug`, the cause it fixes, a `title` and a `body` with the evidence ([Result file](runtime-adapters.md#result-file)).
- **Filing.** At the run's end the watcher reads the causes and the open issues again and files each draft labelled `cl:plan`, with a line naming its cause's slug and the [agent line](plugins.md#untrusted-input), as agent text. It files only the first three drafts, each of a cause of the mishap log that is still not skipped, one per cause. A draft must pass the ready check (`text.mts ready`), mention no login outside code, and name no local path (a home, temporary, mounted or volume folder, `$HOME`, a Windows drive). It must not name a watched repository, another repository of a watched owner or of the last 7 days' jobs, by `owner/repo` or by its name, nor their owners or the watcher's login, `CedarLoom/cedarloom` and its parts apart. The log names each filed issue and why each other draft was not filed. Remove the agent line once you adopt the text: the ready check refuses an HTML comment.
- **Failure.** A run that fails, is stopped, waits for an answer or ends with a question files nothing, and the log says why. It runs again the next Saturday.

## Usage report

`cedarloom report [24h | 7d | 30d | all] [--since <period or date>] [--host <host>] [--project <name>] [--hash-projects] [--json]` runs `scan.mts` and prints one table: the ten most used tools, skills and subagents of the period (default `7d`), each with its host and error count. `--host claude`, `codex` or `antigravity` keeps one host's sessions.

Then it runs `report.mts`, which writes one HTML page to `${XDG_STATE_HOME:-~/.local/state}/cedarloom/report.html` and prints its path. The page takes the same arguments (the mishap charts always cover the whole log), holds the output of `scan.mts --json` and `mishap.mts list --json`, the [watcher's finished tasks](#task-records) and its [held starts](#held-starts) and nothing else, and opens offline from the file, in light and dark. It shows:

- tiles for sessions, tool calls, tool error rate, tokens (input, output and cache writes), and the task merge rate, mean [task score](#task-scores), median hours to merge, mean rounds to merge, median hours from ready to merge and mean tokens per merge, each with a sparkline per day; a task tile also shows its value in the period before, as long as this one (none for `all`);
- tokens per day, split by model or by host with a toggle, the task outcomes per day, the task score, hours to merge, rounds to merge and hours from ready to merge per day, and the tool error rate per day;
- the merges per day per repository, the held starts of the period by reason, and the tokens per merge by model and host: each pair's tokens over the merged tasks whose tokens are known, so the bars add up to the mean tokens per merge;
- the [phase shares](#phase-shares): each phase's mean share of a task's time and of its tokens, in this period and the one before;
- the task metrics and the largest share of time and of tokens per repository, model, host or work class with a toggle, this period beside the one before; a task's model and host are the model and the host with its most tokens summed over its workers (its first worker's host where none are known), its work class `fix` (it has a worker for a red default branch or a security alert), `issue` (a ready issue) or `follow-up` (a pull request alone);
- the ten tasks of the period with the lowest scores, each linked to its pull request or issue on GitHub (no link for a hashed or `local/` repository), with its largest share of time;
- the top skills, subagents and tools with their host and errors, and the project folders by tokens;
- the mishap causes as a heat strip, one row per cause and one cell per day, with kind, status and Seen count;
- "Did the fixes work?": per accepted or done cause with both rates, Seen per week before and after; after not lower reads "removal candidate".

The picker above the tiles lists the repositories by tokens; the folders whose sessions have no repository come last, by tokens, under "No repository". A repository shows the tiles, the usage charts and the task charts of all its folders. A folder, picked there or with a click on a bar of the folders by tokens, shows the tiles and the usage charts of that folder alone. "All repositories" shows all again. The fragment `#project=<label>` holds the pick, a repository or a folder, so a reload keeps it. The transcript file and skipped line counts and the mishap charts are never filtered, and the task charts are not filtered by folder.

The host row under the picker lists "All hosts" and each host with sessions in the data. A host shows its tiles and charts alone, together with the picked repository or folder. With a host picked, and on a page written with `--host`, the task charts keep the tasks whose most tokens ran on that host (their first worker's host where none are known). While Antigravity's tokens are in view, the tokens subtitle notes that Antigravity records no cache writes. A model keeps its color whatever the picks. The fragment holds the host as `host=<host>`, the split by host as `split=host` and the task split as `by=model`, `by=host` or `by=work`.

With `--json`, `cedarloom report` prints the page's data instead, as one JSON document, and writes no page and no table: `scan` (the output of `scan.mts --json`), `mishaps` (of `mishap.mts list --json`), `tasks` (the finished tasks with the fields above) and `held` (the held starts per reason, each with its `reason` and `count`).

Each chart has a tooltip and a table view. The page inlines Chart.js and chartjs-chart-matrix from `vendor/`, beside their MIT license texts.

The script reads the session transcripts of three hosts:

- Claude Code: `$CLAUDE_CONFIG_DIR/projects` (default `~/.claude/projects`), each session's file and the transcripts of its subagents, which count for that session in token rows marked as a subagent's. The project label is the transcript folder name, which Claude Code derives from the project's path.
- Codex: `$CODEX_HOME/sessions` (default `~/.codex/sessions`), one file per session. A subagent's file names its parent thread and counts for that session in token rows marked as a subagent's. The project label is the session's working folder, written as Claude Code writes it, so a project has one label on every host.
- Antigravity: `~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl`, one file per conversation. A subagent runs as a conversation of its own and counts as its own session, its token rows not marked as a subagent's. The project label is the conversation's workspace, which the script reads from the conversation's database in `conversations/` with Node.js's built-in SQLite module, written as Claude Code writes it; `other` when the database holds none.

Each session belongs to a repository:

- With `monitor.scripts` on, the SessionStart hook appends one line to `sessions.jsonl` in `${XDG_STATE_HOME:-~/.local/state}/cedarloom`: the session id and the repository of its folder. The scan takes a session's repository from its last line there.
- A session without a line takes the repository of its last working folder that is still a git work tree.
- A repository is `owner/repo`, the last two path parts of its origin's URL on any host, in lower case. Without an origin, or with one that is a local path, it is `local/<name>`, the folder name of its main work tree, so its worktrees count as one.
- A folder outside any git repository, an origin URL whose path has fewer than two parts, or a name with characters other than letters, digits and `. _ -`, gives none.

It counts per host, project, session and day (UTC):

- tools, Claude Code's MCP tools (`mcp__<server>__<tool>`) included, and the calls whose result was an error. Codex runs most tools from a script through its `exec` tool, which counts as one call and as an error when the script fails; a script that outlasts its call reports its failure on the `wait` call that collects it;
- repeated tool calls: a call with the same tool and input as an earlier call of its session, while `features.scores` is on ([Features](plugins.md#features)). The scan compares hashes of the inputs in memory;
- skills: a `Skill` tool call, a slash command whose skill text follows it, and a read of a `SKILL.md` file (named by its folder): on Codex each `SKILL.md` path in a call's input and a skill the user names, on Antigravity a `read_file` of one;
- subagents: the `subagent_type` of an `Agent` or `Task` call (`general-purpose` when it names none), the `agent_type` of a Codex `spawn_agent` call and the `TypeName` of an Antigravity `invoke_subagent` call (`other` when either names none);
- tokens per model: input, output, cache write and cache read. Codex counts reasoning tokens as output; Antigravity reports no cache writes, and a compaction's tokens count for the model before it.

It skips records it does not know and counts the lines it cannot parse. `--project` keeps the sessions whose repository or folder name contains the text, in any case, or whose label is the text. `--worktree <path>` keeps the sessions whose first working folder is the path, and reads no other transcript past that folder: the watcher reads a worker's tokens with it. `--temp <path>` also keeps the sessions whose first working folder is the path or below it, on any host whatever `--host` says, and marks their rows as a reviewer's: the watcher passes the temporary folder a runtime's `status` names, where a worker runs its external reviewers. `--json` prints the counts instead of the table. For cost, use [ccusage](https://github.com/ryoppippi/ccusage): the plugin keeps no price table.

## What is stored

The scan writes no file, the report only its page and `report-ready.json` beside it. The scan and the mishap list make no network call. The page reads, with `gh`, the label events of each merged task's issue, for its [hours from ready to merge](#task-records), for at most 2 minutes; the first read that fails ends the reads, and the tasks left unread get no value and a warning. Each time read goes into `report-ready.json`, by repository, issue and merge time, and is not read again: the label events before a merge do not change. Nothing else leaves the machine. Its output, the table or the JSON, holds only these fields, and the script refuses to print any other key:

- the host: `claude`, `codex` or `antigravity`;
- tool, skill, subagent, plugin and MCP server names, each one word of letters, digits and `. _ : @ -` (anything else becomes `other`);
- counts and error counts;
- the start of the period and the day of each count;
- session ids, from the transcript file names, Codex's session records and Antigravity's conversation folders;
- model names and token totals;
- the start and end of a session's foreground calls that watched CI;
- an account: the first 12 hex digits of the SHA-256 of the Claude Code account id its transcript's session owner records name, `null` on Codex and Antigravity;
- a project label: a folder name Claude Code derives from the project's path, as above, or with `--hash-projects` the first 12 hex digits of its SHA-256;
- a repository: `owner/repo`, `local/<name>` or `null`, as above, or with `--hash-projects` the first 12 hex digits of its SHA-256.

It never stores prompt text, assistant text, thinking, tool input or output, file contents, file paths, shell commands or secrets; `sessions.jsonl` holds only session ids and repositories. It reads a tool input and a conversation's workspace in memory only to find a name or a label, or to count a repeated tool call. No setting adds a field beyond this list.

## Task records

The [watcher](watcher.md) keeps one record per task, from the queue or claim of its issue to the merge or close of its pull request. It appends one JSON event per line to `tasks.jsonl` in its state folder, before the job the event comes from leaves `jobs.json`, so its cleanup loses none. `cedarloom tasks [--json] [--since <time>]` ([CLI](../cli/README.md)) folds the events into the records and lists those that ended at or after `--since` (`<number>` and `m`, `h` or `d`, or a date) or have not ended. A line a crash cut off is skipped, so a crash loses at most that event.

An event names `at` (UTC), `repo` (`owner/repo`), `issue` and `pr` (`null` where it has none) and one of:

- `queued`: the [start order](watcher-start-order.md#start-order) first held the ready issue in this watcher run;
- `claimed`: a build worker started for the issue;
- `ended`: one of the watcher's jobs ended: its job id, `kind` (`build`, `follow-up`, `conflict` or `fix` for a worker, or `schedule` for a scheduled run), `start`, `exitAt` (when it exited: the newest write of its Claude Code transcripts in its worktree since its start, read as the [stall check](watcher-start-order.md#stall-and-usage-cap) reads them; `null` without one, on Codex or Antigravity, and for a job the watcher stopped out of time, which ends at its event's `at`), `active` (its run's active time in whole minutes up to that end: its start, for a continued run that run's own, to its end, less its waits, overlaps counted once), `waits` (its waits within that time per cause, `owner`, `unwatched` and `ci`, and `limit`, the wait a continued run continued from and its own, in whole minutes; [Active time](watcher-start-order.md#active-time)) and `ownerWaits` (its `owner` waits within that time, each `from` and `to`), `outcome` (`null` for a scheduled run that ended done without a question), `runtime`, `host`, `model` and `effort` (as the watcher started it; `null` where it names none, and the host a `limit` end names), `tokens`, `sessions` (the ids of its host's sessions in its worktree since its start) and `calls` (its `failed` and its `repeated` tool calls, `null` while `features.scores` is off), all three `unreadable` where they cannot be read (the reason in the watcher log), and, for a run that continues a job after its usage limit, `first` (the job id of its first run), and `overridden` (`true`) for a job your [cap of its task](watcher-start-order.md#stall-and-usage-cap) applied to, which leaves its kind's usage caps, `waitedOut` (`true`) for a job the [wait limit](watcher-start-order.md#wait-limit) set aside, with outcome `null` and out of its kind's usage caps, and `version`, the CedarLoom version of the watcher that started it. A scheduled run opens no pull request: its event joins no task record. A job that ended `failed`, `timed out`, `stalled`, `stopped` or `capped` adds `reason`, why, as the watcher logs it: its `class` and its `text` (for a failed job the `reason` of its result file, else the adapter's; for a stop, what stopped it). A worker that ended done with its pull request open has outcome `null` and no `reason`, whatever its result file's `reason` holds. The classes:
  - `no result`: it failed with no result file the watcher could read;
  - `checks red`: it failed with a reason that names red or failing checks;
  - `other`: it failed for another reason, or ended without a pull request;
  - `out of time`: the watcher stopped it at its time limit or as stalled;
  - `cap`: the watcher stopped it past its usage cap;
  - `stopped`: `cedarloom stop` stopped it, or something else did, such as the merge or close of its pull request while it ran;
- `closed`: its pull request merged or closed, with what GitHub holds of it: `state`, `pushed` (the first push), `opened`, the CI rounds, the reviews, the watcher's questions and each `needs-owner` label's time.

The events of a pull request join those of the issue an event names beside it, and the runs of one `first` join the task any of them names; a fix worker with neither is a task of its own. A job's `tokens`, `sessions` and `calls` come from the [usage scan](#usage-report) of its worktree's transcripts since it started: per host, model, account, subagent mark and reviewer mark, its input, output, cache write and cache read tokens, those of the external reviewers below its temporary folder included (on any host, where its runtime names that folder), the ids of its sessions, with or without tokens, and the errors and repeats of its tool rows. They are `unreadable` while `monitor.scripts` is off, since the scan refuses then.

A record holds `repo`, `issue`, `pr`, `outcome`, `start` and `end` (`null` until it has an outcome), its jobs (each with its `job` id, its `effort` and `version` from its `ended` event and its `reason`, each `null` without one, ending at its `exitAt`, else at its event's `at`), and a start and end per phase:

- `queued`: from the first hold to the claim;
- `claimed`: from the claim to the first push;
- `build`: from the start of its first `build` or `fix` worker to the latest end of them;
- `push`: from the first push (its first Actions run, or the pull request when that came first) to the pull request;
- `ci`: per head of the pull request, its Actions runs from the first created to the last updated, once all completed: `red` when one failed, timed out, was cancelled or failed to start, else `green`;
- `review`: per GitHub review with a body or a verdict, and per comment with findings, from the last CI round's start before it to the review;
- `fix`: per `follow-up` and `conflict` worker, its run;
- `owner`: per `needs-owner` label, until its removal or the close;
- `merge`: from the end of the last green CI round to the merge.

Its `counts` hold the red and green CI rounds, the review findings by severity (the `Blocking`, `Important` and `Minor` lines of the review text kind), the follow-up and conflict rounds (a run that stopped at its usage limit apart, as the run that continues it counts) and the watcher's questions. The `outcome` is one of:

- `merged` or `closed`: its pull request merged or closed, or, at `ownerAsk` `"bypass"`, the watcher closed its issue because its last worker found every done check already passing ([Defaults taken](watcher-follow-ups.md#defaults-taken));
- `failed`: its last worker failed, or ended without a pull request or a question; a build or fix worker that opened a pull request on its branch never fails, whatever its result file holds;
- `question`: its last worker opened no pull request and asked a question in its result file, or reported its issue's done checks already passing and the watcher gave the issue to the owner ([Defaults taken](watcher-follow-ups.md#defaults-taken)). A job end with outcome `question` is no failure: the [improvement step](#improvements) reads none, and it neither counts toward nor breaks the [mishap detector](plugins.md#mishap-log)'s three failed ends in a row;
- `refused`: the host of its last worker denied the worker its work, such as every file read ([Runtime adapters](runtime-adapters.md#command));
- `stopped`: `cedarloom stop` stopped its last worker, or something else did before it opened a pull request;
- `timed out`: the watcher stopped its last worker at its time limit;
- `stalled`: the watcher stopped its last worker after 15 minutes without a transcript write ([Stall](watcher-start-order.md#stall-and-usage-cap));
- `capped`: the watcher stopped its last worker past its usage cap ([Usage cap](watcher-start-order.md#stall-and-usage-cap));
- `limit`: its last worker stopped at its host's usage limit, and the run that continues it has not ended yet ([Usage limit](watcher-start-order.md#usage-limit));
- `null`: no end yet, such as a worker that ended done while its pull request is open, or a claim after its last worker ended, as a retry starts.

An event holds times, counts, outcomes, runtime and host names, model names and efforts, CedarLoom versions, job and session ids and hashed account ids only, as the usage scan stores them ([What is stored](#what-is-stored)): never a prompt, reply, code, path or command, apart from what a worker or its adapter wrote in a `reason` text. The report page holds per record that ended from the start of the period before its own to today: the day of its end, whether it ended in the period before, its outcome, repository (hashed with `--hash-projects`), score, hours to merge (`null` unless merged), hours from ready to merge, rounds (its follow-up and conflict workers), phase shares, model, host, tokens per host and model (input, output and cache writes; `null` unless each worker's are known), work class, issue and pull request; it drops every other field. Hours from ready to merge run from the last time its issue got the `readyIssues.label` of this machine's config before the merge; they are `null` unless it merged with an issue on GitHub whose label event was read. The merge rate is merged of all ends. A repository pick on the page narrows them; `--project` does not.

`cedarloom tasks --json` adds to each record its `score` (`null` while it runs), its `shares`, its `tokens` and its `waits`, so every reader takes them from one source. `tokens` holds `main` and `subagents`, the input, output and cache write tokens of its main sessions, an external reviewer's included, and of their subagents, and `cacheReads`, the cache reads of both; it is `null` unless each worker's tokens are known. `waits` holds the task's waits by cause in hours, to its end or, while it runs, to now: `queue`, from its first `queued` event to its claim; `owner`, its `needs-owner` spans and its jobs' `ownerWaits`, overlaps counted once, so a worker's question counts once; `ci`, its CI rounds; `limit`, its jobs' `limit` waits. Waiting is ops time, not the worker's: the score's time part leaves out `owner` and `ci`, overlaps counted once, and the `queue` before the claim. Each job of a record carries its `waits` from its `ended` event in minutes, `null` for an event without them. The table adds the score.

### Task scores

A finished task scores 0 to 100, a running one has none. Each component earns its weight times a part from 0 to 1. A component the record holds no data for is left out, and the rest scale to 100. The tokens part also takes the median tokens of each worker kind over all task records, and `features.scores` off leaves out the efficiency part.

| Component | Weight | Part | Why |
|---|---|---|---|
| Merged | 40 | 1 when the outcome is `merged`, else 0 | A task exists to merge; nothing else makes up for a task that did not |
| First CI green | 10 | 1 when the first CI round is green, else 0; left out without CI rounds | A red first round means a fix round the build should have caught |
| Review and fix rounds | 10 | 1 − rounds / 3, at least 0; rounds are the follow-up and conflict workers | Each round costs a worker, a CI run and a review |
| Owner touches | 10 | 1 − touches / 2, at least 0; touches are the `needs-owner` spans and the watcher's questions | The flow should not need the owner |
| Time to merge | 10 | 1 at 1 hour or less, 0 at 25 hours or more, linear between, counted from the claim, else the first worker's start, to the merge, less the time in a `needs-owner` span or a CI round and the jobs' `owner` waits beyond those spans; 0 when not merged | Faster merges unblock the next work; waiting on the queue, the owner or CI is ops time, not the worker's |
| Tokens per change | 10 | usual / (usual + tokens), where usual sums the median tokens of each worker's kind over all task records (a run that stopped at its usage limit counts its tokens, not a median of its own, and no median takes it in): 1/2 at the median, 2/3 at half of it, 1/3 at twice it; left out unless each worker's tokens are known | Tokens are the cost; input, output and cache writes count, cache reads do not. A kind's median ranks a job against the jobs like it |
| Efficiency | 10 | 1 − (failed tool calls + repeated tool calls) / 10, at least 0, summed over its workers; left out unless each worker's calls are known, and while `features.scores` is off | An agent that works around stale instructions leaves failed and repeated calls behind, and they cost no model call to count |

### Rubric scores

Counts miss judgment failures, so a model grades a sample of finished jobs by rubric. `node <plugin folder>/score.mts [--since <time>] [--session <id or transcript file>]... [--host <host>]` runs only with `features.judge` on, off by default ([Features](plugins.md#features)). `--host` grades only the runs whose judge runs on that host. The watcher also runs it on usage room a reset would discard ([Leftover runs](watcher-scheduled.md#leftover-runs)).

- The scorers are `<slug>/scorer.md` files in the [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec) scorer form: front matter with `name`, `description`, `scopeMode: task`, `labels` (each `value`, `score` from 0 to 1 and `description`), `passingScore` and `samplingRate`, and the rubric as the body. The plugin's, in its `scorers/` folder, each encode a rule the working rules or the project's instruction files state: `efficiency`, `procedure-compliance`, `verbosity` and `redundant-tests`. `cedarloom lint` checks scorer files, in a repository's `scorers/` and `.cedarloom/scorers/` folders.
- Scorers load from three folders: the plugin's, yours (`$XDG_CONFIG_HOME/cedarloom/scorers/`, `~/.config` when the variable is unset or not absolute) and the repository's `.cedarloom/scorers/`. A scorer replaces one of the same `name` in a folder before it: the repository's yours, yours the plugin's. The repository's folder counts when `score.mts` runs in a clone of it, and only for that repository's jobs. A scorer file with an error, or two scorers of one name in one folder, refuse them; in the repository's folder, so does a link (`.cedarloom`, `.cedarloom/scorers`, a scorer folder or file), as a clone could point it outside itself. A refused repository folder or project config, or a `scoring.scorers` name no scorer has, leaves that repository's jobs ungraded, with a line naming why, and the others are graded.
- It grades each `ended` event of a Claude Code worker in `tasks.jsonl` since `--since` (7 days back by default) whose transcripts still exist, Codex and Antigravity jobs not yet. A run that stopped at its usage limit is graded with the run that continued it, by all their sessions. A job falls in the sample when a hash of its first run's job id is below `scoring.sample` percent (20 by default) times the scorer's `samplingRate`, so each run picks the same jobs. `--session` grades local Claude Code sessions instead, by session id or transcript file, each with every scorer of the plugin's folder and yours.
- `scoring.scorers` (all scorers by default) names the scorers that run. Each job takes `features.judge`, `scoring` and `models.judge` (else `models.light`) from the user config and its repository's `repos` section; a local session from the user config alone. A job of the clone's repository runs only the scorers its project config's `scoring.scorers` also names: a project narrows the selection, as each scorer is one judge call that spends your usage, and sets nothing else of these.
- The judge is the [judge role](plugins.md#model-map)'s first candidate on Claude Code or Codex of another host than the job's, else its first one there. It runs in an empty folder with the prompt on stdin, without hooks, MCP servers, the host's user config or a kept session, and on Claude Code without tools; Codex keeps its shell in its read-only sandbox. The condensed transcript (messages, tool calls, failed calls with their errors and the diff stat of the edits) goes to the judge's host and nowhere else.
- Each graded job and scorer appends one row to `scores.jsonl` in the CedarLoom state folder: `at`, `scorer`, `label`, `score`, `passed` (score at or above `passingScore`), `reason` (one sentence of the judge), `repo`, `issue`, `pr`, `job`, `sessions` and `judge` (host, model, effort). A job and scorer with a row is not graded again.
- `node <plugin folder>/score.mts report [--since <time>]` prints the rows of `scores.jsonl` graded in the window, the last 7 days by default, as one JSON object: `window` (`since` and `until`), `scorers` (each `scorer` with its `days`, one per UTC day with a graded row: `day`, `graded` and `passed`) and `failed` (the rows with `passed` false, newest first: `at`, `scorer`, `label`, `score`, `reason`, `repo`, `issue`, `pr` and `job`). `--since` takes what `cedarloom tasks --since` takes. `cedarloom scores` ([CLI](../cli/README.md)) runs it.

### Phase shares

`shares.time` gives each phase its share of the task's time, from its start to its end, or to now while it runs. Phases overlap, so an instant goes to the first phase active in this order: `owner`, `ci`, `review`, `fix`, `build`, `push`, `merge`, `claimed`, `queued`. So a slow CI shows as `ci` while a worker waits on it, and a review as `review` once CI is done. An instant in no phase is `wait`.

`shares.tokens` gives each phase its share of the task's tokens: a `build` or `fix` worker's count for `build`, a `follow-up` or `conflict` worker's for `fix`. It is `null` unless each worker's tokens are known. A share is a fraction rounded to three digits; a phase without time or tokens is left out.

### Kaizen measures

`/kaizen` runs `node skills/kaizen/kaizen.mts [--since <time>] [--until <time>]` in the plugin folder, which reads `tasks.jsonl` and `watcher.log` and prints one JSON object for the window, the last 7 days by default. Both options take what `cedarloom tasks --since` takes. `cedarloom measures` ([CLI](../cli/README.md)) runs the same script. It counts the task records that ended in the window (a `limit` end apart), the jobs that ended in it, whatever their outcome, and the [held starts](#held-starts) logged in it. Every measure but `window` (its two times) is a number or an object of numbers, 0 where the window holds nothing to measure:

- `tokensPerMerge`: the input, output and cache write tokens of every job in the window, failed, stopped and conflict jobs included, over the merged tasks; `tokensPerMergeByHost` splits it by host, so the hosts add up to it, up to rounding;
- `merges` and `mergesPerDay`;
- `firstTryRate`: the share of ended tasks that merged with one `build` or `fix` worker (a run that stopped at its usage limit is part of the one that continues it) and no follow-up or conflict round;
- `ownerStops`: the jobs that ended `stopped`;
- `heldStarts` and `heldByReason`, counted by reason class as the report page counts them;
- `medianHours`, over the merged tasks: `claimToPr` (from the claim, else the task's start, to the pull request), `prToOwner` and `ownerToMerge` (from the pull request to the first `needs-owner` phase and from there to the merge, over the tasks with one), `claimToMerge`;
- `ownerTouchesPerMerge`: the `needs-owner` phases and the watcher's questions per merged task;
- `runs`: the ended tasks (what `firstTryRate` rests on), the jobs, the jobs whose tokens are unread (missing from the tokens) and the merged tasks with an owner phase (what `prToOwner` and `ownerToMerge` rest on); the other medians and the per-merge measures rest on `merges`;
- `window`: `since` and `until`.

Further options:

- `--by day` or `--by week` prints an array of these objects, one per UTC day or week from Monday that the window touches, each cut to the window;
- `--rows` prints an array of one row per job that ended in the window, by its end: `repo`, `issue`, `pr`, `job`, `kind`, `host`, `start`, `end`, `outcome`, `reason` (as its `ended` event holds it, or `null`), `tokens` (input, output and cache writes; `null` where unread), `calls` (its `failed` and `repeated` tool calls, or `null`), `taskOutcome`, `taskScore` (the [task score](#task-scores), as `cedarloom tasks` gives it) and `scores` (its newest [rubric score](#rubric-scores) per scorer from `scores.jsonl`);
- `--repo <owner/repo>` and `--owner <owner>`, each repeatable, keep the tasks, jobs and held starts of those repositories, case aside.

### Improvements

With `features.kaizen` on in the user config, off by default ([Features](plugins.md#features)), `/kaizen` adds an improvement step, run by `node skills/kaizen/improve.mts` in the plugin folder. It turns failures seen in two or more runs into one [plan issue](plugins.md#plan-issues) for you, each item proposing to replace instruction text; it changes no file and opens no pull request:

- `read [--since <time>] [--until <time>]` prints the window's failures as JSON, the last 7 days by default: each [rubric score](#rubric-scores) below passing, each job of `tasks.jsonl` that ended `failed`, `timed out`, `stalled` or `capped`, and each reply of the owner (the gh login) to the review agent on the pull requests that merged or closed in the window. Agents post as the owner, so the review agent's text is the owner's agent text with findings; a reply is the owner's text that is no agent text, after it with no other agent text between them, such as a fixer's answer in a thread. A reply is feedback on the review agent, `plugins/cedarloom/claude-code/agents/review.md`. A failure's run is its task: its issue, else its pull request; a job with neither, or a local session, is a run of its own.
- The model of the [improve role](plugins.md#model-map), in a subagent of the session, groups the failures by cause. Each cause names one Markdown file of the plugin under `skills/`, `instructions/`, `claude-code/agents/` (the agents' source) or `hosts/`, its runs, the existing rule it ignored, if any, and the change.
- `rank <failures file> <causes file>` checks the causes against the failures, ranks them by runs times severity (3 for a failed job, 2 for an owner's reply, 1 for a failed score, the highest of its runs) and appends one row per cause to `improvements.jsonl` in the CedarLoom state folder: `at`, `window`, `cause`, `surface`, `runs`, `severity`, `score`, `proposal`, `reason`, `change` and `title` (`improve: <cause in kebab case> in <surface>`, the title of its plan item; two causes of one title are refused). A cause becomes a proposal when seen in at least two runs with no existing rule ignored, as more text would not prevent a failure that an ignored rule already names, and only the top three proposals do.
- `file <ranked file> <failures file>` files the proposals of `rank`'s output as one plan issue in CedarLoom/cedarloom, `Plan: kaizen <date>`, labelled `cl:from-improve` and `needs-owner`, or adds them to the open plan that is not yet accepted ([Plan issues](plugins.md#plan-issues)). Each item, titled by its `title`, holds the cause, the runs and rank, and the change on its surface. It refuses a ranked file with more than three proposals or an entry `rank` would not give. A title that an open plan holds, that a closed plan dropped, or whose accepted item's issue is still open, is skipped. A text that names a local path, mentions a login, or names a repository of the failures, its owner or its name, is left out as `unfit`, as the [weekly analysis](#weekly-analysis) does. Labels on a new issue need triage access in CedarLoom/cedarloom, so the step is for its maintainers. An accepted item becomes an issue labelled `cl:plan`, or the ready label where its body passes the ready check.
- `report [--since <time>]` prints the causes of `improvements.jsonl` in the window, the last 7 days by default, whatever `features.kaizen`: the newest row of each cause, ranked by `score`, each with `cause`, `surface`, `runs`, `severity`, `score`, `proposal`, `reason`, `change` and `issue`, the `cl:from-improve` plan that holds its `title` as an item, an open one else the newest (`number`, `url`, `state` as `open` or `closed`), or `null`; and `counts`, the plans by state. One `gh issue list` reads them. `cedarloom improvements` ([CLI](../cli/README.md)) runs it.

With no proposal, the step reports each cause's reason and files nothing.

## Choices

Each default the [watcher](watcher.md) takes in place of asking you, at `ownerAsk` `"balanced"`, `"auto"` or `"bypass"` ([Owner asks](watcher-config.md#owner-asks)), adds one JSON line to `choices.jsonl` in its state folder once the comment that says it is posted, written as `tasks.jsonl` is: a line a crash cut off is skipped. A post that fails adds none, and the watcher posts it again on a later poll; only the comments after a merge (past sensitive paths or weakened tests, or of a red default branch's fix), and the count comment of one more conflict follow-up whose merge the watcher pushed itself, are not posted again, and their line has no link. `cedarloom choices [--since <time>] [--json]` ([CLI](../cli/README.md)) lists the lines newest first, those since `--since` (`<number>` and `m`, `h` or `d`, or a date). A line names:

- `at` (UTC) and `task`, the pull request or issue as `owner/repo#n`;
- `reason`, why the watcher would have asked, and `choice`, what it took in place of asking: a worker's own text for a worker's default;
- `ask`, the level that took it, and `asks`, the loosest level that still asks you;
- `url`, the link of its comment, the issue's for an issue it closed, else `null`;
- `risk`, by the default:

| Default | `risk` | `asks` |
| --- | --- | --- |
| A worker stopped past its usage cap without a red check, a failed build run's one retry, review bot threads a follow-up answered | `routine` | `strict` |
| A worker's default, by the most its level lets it decide: a reading of the issue's text at `balanced`, a product choice too at `auto`, anything but work only you can do at `bypass` | `routine`, `elevated`, `critical` | `strict`, `balanced`, `auto` |
| At `bypass`: one more follow-up past the safety stop, a pull request left open at the stop, any other worker out of time, the issue of a build run left open | `elevated` | `auto` |
| At `bypass`: a pull request left open for review threads by a person or an app outside `trustedAuthors`, a merge past sensitive paths or weakened tests, the merge of a red default branch's fix (critical or not: its worker labels a critical one `needs-owner` only below `bypass`), an issue closed as completed | `critical` | `auto` |

## Held starts

The watcher logs a start it holds to `watcher.log` in its state folder, again each time the text of its reason changes, at level `debug` while its class stays ([Log](watcher.md#log)), so a log at `warn`, `error` or `off` holds none. The report page counts the held starts of the period per reason class, each start once until its class changes or another line about it ends the hold. The classes: `blocked` (an open blocking issue), `starts after` (a time or pull request of the issue's Starts after line), `overlap` (a file it names that an open pull request, a starting worker or an earlier pick changes), `red branch` (an earlier red fix runs), `rate limit`, `paused`, `conflict follow-up`, `machine` (memory, load, disk or a machine incident), `usage` (host usage, account or model window), `worker cap`, `limit` (a scope's limit) and `other`. A hold for lack of capacity takes the class of the last model the watcher tried. It holds the classes and counts only, never a log line, and no host or repository pick filters them. A log it cannot read leaves the counts empty with a warning.

## JSON output

`node scan.mts --json` prints one object, `schema_version` 8:

| Field | Value |
|---|---|
| `schema_version` | `8`; a change to the fields below raises it |
| `since` | the start of the period (ISO 8601), `null` for `all` |
| `files`, `sessions`, `skipped_lines` | transcript files read, sessions counted, lines that were not JSON |
| `usage` | one row per host, project, session, day, kind and name: `host`, `project`, `repo` (the session's repository or `null`), `session`, `day`, `kind` (`tool`, `skill` or `subagent`), `name`, `count`, `errors`, `reviewer` (`true` for a session below `--temp`), on a `tool` row while `features.scores` is on `repeats` (its repeated calls), and on a Claude Code `Bash` row whose session watched CI `ci_waits`: one `[start, end]` pair of UTC times per foreground call of the session that runs `node <plugin>/skills/workflow/wait-checks.mts`, `gh run watch` or `gh pr checks --watch` as one of its commands, from the call to its result, or to the scan while it still waits; a call that sends that command to the background with `&` or `run_in_background`, one that only quotes it, as an `echo` does, and a subagent's call count none |
| `tokens` | one row per host, project, session, day, model, account and subagent mark: `host`, `project`, `repo`, `session`, `day`, `model`, `account`, `subagent` (`true` for a subagent transcript's tokens), `reviewer` (`true` for a session below `--temp`), `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens` |
