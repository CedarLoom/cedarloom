# cedarloom tasks

## `cedarloom tasks [--json] [--since <time>]`

The watcher's [task records](../monitor.md#task-records), from the queue or claim of an issue to the merge or close of its pull request, oldest first: per task its outcome, start and end, red and green CI rounds, review findings by severity, follow-ups, questions, tokens and [score](../monitor.md#task-scores).

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the tasks that ended since then or have not ended.
- `--json` prints the records with each phase's start and end, each job's effort, the CedarLoom version that ran it, its tokens per agent, model, account and subagent mark, its failed and repeated tool calls and why it failed or was stopped, and the task's score, [phase shares](../monitor.md#phase-shares), tokens apart (its main sessions', its subagents' and its cache reads) and `waits`, its hours per wait cause (`queue`, `owner`, `ci`, `limit`).
- It reads the watcher's `tasks.jsonl` and the feature `scores` of the CedarLoom config ([Features](../plugins/index.md#features)), and nothing else.
