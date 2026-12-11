# Bench

The bench replays merged tasks of this repository in four arms of Claude Code. It compares the arms by acceptance, tokens, cost and time. It needs Node.js and a signed-in `claude`, and nothing else. Results stay on your machine under `bench/runs/`, which git ignores.

## Commands

| Command | What it does |
| --- | --- |
| `node bench/run.mts <task>` | Runs one task in the arms side by side, each in its own temporary clone, and prints a table of pass, tokens, cost and time per arm. |
| `node bench/run.mts --verify <task>` | Makes no model call: the acceptance must fail on `start` and pass on `merge`. Exits 1 otherwise. |
| `node bench/campaign.mts --model <m> --passes <n>` | Runs every task in every arm for each pass. It skips a run already in `results.jsonl` with the same model, effort and pass, so a stopped campaign resumes. A run whose transcript check could not run (`invalid` is `null`) runs again. |
| `node bench/summary.mts <folder>` | Prints the summary of a results folder and writes it to `<folder>/summary.md`. |
| `node bench/baseline.mts --log <watcher log> --since <date> --until <date>` | Prints the [baseline](#baseline) of the builds the watcher ran in that window; `--json` prints the same numbers as JSON. |

`<task>` is an id under `bench/tasks/` or a task folder. Options of `run.mts`, each recorded in the result line:

- `--arms`: comma list of the arms (default all four).
- `--model` (default `opus`) and `--effort` (default `high`): the same for every arm.
- `--pass <n>`: the pass number (default 1).
- `--timeout-min`: minutes each arm may run (default 45).
- `--out <folder>`: the results folder (default `bench/runs`).

`campaign.mts` takes the same options, plus:

- `--passes <n>`: the number of passes.
- `--max-runs <n>` (default 20): stops after that many runs.

With `cswap` installed, the campaign also stops before the next run when the active account reaches its usage lines from cswap, which the watcher uses too: its 5-hour line or its weekly line ([Watcher](../docs/watcher.md#what-it-does)). An unreadable reading, or unreadable lines, stops too.

## The arms

| Arm | What loads |
| --- | --- |
| `vanilla` | Claude Code with no CedarLoom plugin and no hook. |
| `rules` | The working-rules hook only. A `--settings` file holds the `working-rules.mts` entry of `plugins/cedarloom/hooks/claude-code.json`, with the plugin folder written in. |
| `minimal` | The protected hooks only: the GitHub guard and the ask switch. A `--settings` file holds the `github-guard.mts` and `ask.mts` entries of `plugins/cedarloom/hooks/claude-code.json`, with the plugin folder written in. |
| `full` | `plugins/cedarloom` (`--plugin-dir`). |

The plugin folder comes from the checkout the runner runs from, not from the task's clone. Every arm runs `claude -p --output-format json` with the same `--model`, `--effort`, `--permission-mode acceptEdits` and `--allowed-tools` (Bash, Read, Edit, Write, Glob, Grep, Skill, Agent). Every arm also gets `--setting-sources project` and `--strict-mcp-config`. Claude Code runs with only `PATH`, `HOME`, the user, shell, locale, terminal and temp variables, so no `CLAUDE_*` variable of a calling session loads its plugins.

The prompt is `bench/prompt.md` followed by the task's `task.md`, the same for every arm. Each clone starts at `start`, with an `origin` that is a local bare repository holding only that commit's history.

## Isolation

On Claude Code 2.1.334, a run with `CLAUDE_CONFIG_DIR` set to a new empty folder fails to sign in on the subscription login (`Not logged in`, `api_error: no_credential`). So no config folder is set. The arms isolate with `--plugin-dir`, `--settings` and `--setting-sources project`, which keep user-level plugins, skills and settings out.

Claude Code writes each session's transcript to `~/.claude/projects/` as usual, whatever `CLAUDE_CONFIG_DIR` the runner's shell sets. The runner copies it, subagents included, into the run folder.

## Tasks

A task is a folder with `task.md` (the issue text) and `task.json`:

- `id`, `type`, `pr`, `issues`.
- `start`: the commit the run starts at. `merge`: the commit that merged the pull request.
- `files`: the files the pull request changed.
- `acceptance`: `ref` (a commit), `paths` (files copied from `ref` over the clone after the run) and `command` (the argv that judges the result; exit 0 passes).

`start`, `merge` and `ref` must be in the repository the runner runs from.

Each task replays a merged pull request from its parent commit. Its acceptance is the pull request's test file at `merge`, run with the test command of the clone's `AGENTS.md`. A pull request without a test file or check cannot be a task.

| Task | Pull request | Type |
| --- | --- | --- |
| `665-config-set-dots` | CedarLoom/cedarloom#699 | fix |
| `pr644` | CedarLoom/cedarloom#644 | docs |
| `pr643` | CedarLoom/cedarloom#643 | routine fix |
| `pr642` | CedarLoom/cedarloom#642 | routine fix |
| `pr641` | CedarLoom/cedarloom#641 | multi-file |
| `pr657` | CedarLoom/cedarloom#657 | multi-file |
| `pr647` | CedarLoom/cedarloom#647 | multi-file |
| `pr651` | CedarLoom/cedarloom#651 | critical |
| `pr593` | CedarLoom/cedarloom#593 | critical |

`pr644` is the only docs task, because no other recent docs pull request has a test or check. Its acceptance is the site link check `.github/scripts/site-links.mjs`, run with `node`, taken from the later commit that added it.

## After a run

1. The diff against `start` is saved to `diff.patch` and counted.
2. The acceptance `paths` are copied over the clone and `command` runs.
3. Regressions: each plugin test file outside the acceptance paths runs alone with the test command of the clone's `AGENTS.md` (Vitest after the root install where the clone has `vitest.config.mjs`, else `node --test`), at `start` and after the run. A file that passes at `start` and fails after counts.
4. The transcript check reads the session's start records: the attachments before the first answer, never a tool result. The run is `invalid` when they show an element the arm lacks: the opening line of `plugins/cedarloom/instructions/global.md` outside `rules` and `full`, the `cedarloom:workflow` skill outside `full`, or any hook output in `vanilla`. The clone's own `AGENTS.md` loads in every arm. `check.json` holds what the check saw.

## Result fields

One JSON line per run, appended to `<out>/results.jsonl`. A value that cannot be read is `null`, never estimated.

- Identity: `task`, `type`, `arm`, `model`, `effort`, `pass`, `date`, `claude_code_version`, `bench_commit` (the runner's commit), `session_id`, `timeout_min`, `run_dir`.
- Outcome: `accepted`, `regressions`, `stopped`, `ok` (accepted and not stopped), `invalid`. `stopped` is true when the final message ends with a question, `is_error` is true, the timeout hit or Claude Code printed no result.
- Cost: `input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` and `output_tokens`, from `plugins/cedarloom/scan.mts` for the session, subagents included. `total_cost_usd` is Claude Code's list-price estimate. Also `wall_ms`, `turns` and `tool_calls`.
- Change: `diff_lines_outside`, the added plus deleted lines in files outside `task.json` `files`, counted before the acceptance files are copied.
- Review: `review_calls` and `review_findings`, counted in the final messages of `cedarloom:review` subagents: each line that starts with `Blocking`, `Important` or `Minor` (list marks and bold aside, a "none" line skipped), and each numbered item under a heading that names only one of them. Both are `null` outside the `full` arm.

The run folder also keeps the command, Claude Code's JSON output and stderr, the acceptance log, the regressions and the transcript.

## Summary

`summary.md` names the commit, model, Claude Code version and date. It leaves out runs that are invalid or unchecked. It shows:

- Per task and arm: accepted passes, and the mean and SD over the passes of total tokens, `total_cost_usd` and `wall_ms`.
- Per arm, paired by task: accepted tasks, regressions, `diff_lines_outside` and cost per accepted task. A task counts as accepted when more than half of its passes are. A total with an unread task reads `-`, and the cut rule leaves it out of its cost test.
- The cut rules for `full` against `rules` (the workflow) and `rules` against `minimal` (the rules text), paired by task. The arm without the element wins a cut when it accepts at least as many tasks, or one fewer at most, and costs at least 20% less in total tokens or in wall time. The element stays when removing it loses two or more tasks. Anything between reads "needs more runs".
- `minimal` against `vanilla`: the numbers only. Its hooks are protected and never cut.

## Baseline

The baseline gives the rates a change to the build flow is judged against. It reads the watcher's log (`watcher.log` in the watcher's state folder, [Watcher](../docs/watcher.md)) and makes no model call.

- A build is an issue a coordinator started for between `--since` and `--until` (UTC days, both included). An issue started again counts once.
- Its pull request is the one of the issue's repository that closes the issue, read with `gh`: the merged one, else an open one, else a closed one. A build without one is closed unmerged once its issue is closed, else still open.
- Its follow-ups are the follow-up starts the log holds for that pull request, at any time. A conflict follow-up is one started for a merge conflict.
- `needs-owner` counts a build whose issue or pull request carries the label now.

Per repository it prints the issues of its builds. Per repository and in total, it prints the builds and, each as a share of the builds: merged, merged without a follow-up, follow-ups, conflict follow-ups, `needs-owner`, closed unmerged and still open.

Choose the window before the change under test reached the watcher, and end it at least a few days before the run, so most of its pull requests have merged or closed. A window of a week or more evens out the days with few builds.

## Limit

The tasks may sit in the model's training data. That affects every arm alike.
