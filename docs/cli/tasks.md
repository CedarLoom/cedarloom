# cedarloom tasks

## `cedarloom tasks [--json [--local] [--fields <name>,...]] [--since <time>] [--repo <owner/repo>]... [--search <text>] [--<filter> <value>]...`

The watcher's [task records](../monitor.md#task-records), from the queue or claim of an issue to the merge or close of its pull request, oldest first: per task its outcome, start and end, red and green CI rounds, review findings by severity, follow-ups, questions, tokens and [score](../monitor.md#task-scores).

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the tasks that ended since then or have not ended; `--repo`, given again for each, those of the repositories.
- `--search` keeps the tasks that hold the text in their title or their issue's or pull request's `owner/repo#number`. Each [filter](../monitor.md#task-filters) keeps those that have its value, case aside, and together they keep those that have them all; each is given once: `--created-by` (`team`, `outside`, `bots`, `unknown` or a login), `--status`, `--model`, `--built-by`, `--work-done`, `--problem`, `--agent`, `--risk`, `--priority` and `--flow`. A value the filter does not know exits 1 with the known ones, those of all your tasks included.
- `--json` prints the records with each task's title, author, author group, priority, size, flow and risk class, each phase's start and end, each job's effort, the CedarLoom version that ran it, the hash of its [inventory](inventory.md), its flow, step, causes, the step that caused it and its review verdicts, its tokens per agent, model, account, subagent mark, step and role, its failed and repeated tool calls and why it failed or was stopped, and the task's score, [phase shares](../monitor.md#phase-shares), tokens apart (its main sessions', its subagents' and its cache reads) and `waits`, its hours per wait cause (`queue`, `owner`, `ci`, `limit`).
- `--json` also gives each job and task `cost_usd`, an estimate in US dollars ([Cost](../monitor.md#cost)): a job's tokens at what its own sessions cost per token, else, as for its external reviewers or once its transcripts are gone, at the average of the agent's sessions on that model. It is `null` where a job's tokens are not known or a model has no price. Each job's price is worked out once and [kept](../monitor.md#cost-per-merged-pull-request) in `job-costs.json` in the watcher's state folder. With `--local` it prints the kept costs at once, `null` for a job not priced yet, and has those priced in the background; only the first read ever waits.
- `--fields` with `--json` prints only these fields of each record, on one line: comma-separated names, a dot before a field of a field or of each item of a list, as `repo,issue,phases.ci.result,jobs.tokens.model`. A field a record does not have is left out.
- It reads the watcher's `tasks.jsonl` and `origins.json` and the feature `scores` of the CedarLoom config ([Features](../plugins/index.md#features)), and with `--json` your session transcripts, for the cost, and nothing else.

## `cedarloom tasks --breakdown [--json] [--since <time>] [--repo <owner/repo>]... [--search <text>] [--<filter> <value>]...`

Where the tokens of these tasks went ([Tokens per step](../monitor.md#tokens-per-step)): the mean, median and share per flow, per step and per reviewer, the rework each step's output caused, each reviewer's findings, and per flow, build model and risk class what followed the merges.

- `--json` prints `tasks` and `unread`, the tasks counted and left out as a job's tokens are not known, with `flows`, `steps`, `rework`, `reviewers` and `merged`.
