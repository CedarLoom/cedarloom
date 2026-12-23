# cedarloom tasks

## `cedarloom tasks [--json] [--since <time>] [--repo <owner/repo>]... [--risk <class>]`

The watcher's [task records](../monitor.md#task-records), from the queue or claim of an issue to the merge or close of its pull request, oldest first: per task its outcome, start and end, red and green CI rounds, review findings by severity, follow-ups, questions, tokens and [score](../monitor.md#task-scores).

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the tasks that ended since then or have not ended; `--repo`, given again for each, those of the repositories, and `--risk` (`routine`, `elevated` or `critical`) those of the class.
- `--json` prints the records with each task's flow and risk class, each phase's start and end, each job's effort, the CedarLoom version that ran it, the hash of its [inventory](inventory.md), its flow, step, causes, the step that caused it and its review verdicts, its tokens per agent, model, account, subagent mark, step and role, its failed and repeated tool calls and why it failed or was stopped, and the task's score, [phase shares](../monitor.md#phase-shares), tokens apart (its main sessions', its subagents' and its cache reads) and `waits`, its hours per wait cause (`queue`, `owner`, `ci`, `limit`).
- It reads the watcher's `tasks.jsonl` and the feature `scores` of the CedarLoom config ([Features](../plugins/index.md#features)), and nothing else.

## `cedarloom tasks --breakdown [--json] [--since <time>] [--repo <owner/repo>]... [--risk <class>]`

Where the tokens of these tasks went ([Tokens per step](../monitor.md#tokens-per-step)): the mean, median and share per flow, per step and per reviewer, the rework each step's output caused, each reviewer's findings, and per flow, build model and risk class what followed the merges.

- `--json` prints `tasks` and `unread`, the tasks counted and left out as a job's tokens are not known, with `flows`, `steps`, `rework`, `reviewers` and `merged`.
