# cedarloom task

## `cedarloom task <owner/repo#n|KEY-n> [--json]`

One [task record](../monitor.md#task-records) in full, by its issue, an outside tracker's issue as `KEY-n` ([Outside trackers](../watcher/start-order.md#outside-trackers-experimental)), or by its pull request: its phases, each job with its agent, model, effort, outcome, reason, cost and [inventory](inventory.md) hash, the cost of each step (`?` where a part of it is unknown), its [score](../monitor.md#task-scores) parts and the workers on it now. It exits 1 where the watcher has no record of it.

- `--json` prints the record as [`cedarloom tasks --json`](tasks.md) gives it, `cost_usd` included, with `workers`: each job of the watcher's [list](list.md) on it that runs, is paused, waits for you or that you took, with its `job`, `kind`, `agent`, `model`, `effort`, `sessionProvider`, `status`, `started`, `branch`, `active` minutes, `waits`, `tokens` against their cap (`null` with that metric off), `metrics` and `lastProgress`. A running job has no cost yet.
- It reads the watcher's records and jobs, and your session transcripts for the cost. It calls the repository host only for a number no record names, to find the issue a pull request closes.

## `cedarloom task <owner/repo#n|KEY-n> --events [--json]`

What happened in the task, one line per event in time order, each with its time, kind, step and who did it: steps with their cost, pushes, CI results, review verdicts, guard refusals, questions, answers, approvals and the merge. It reads the task record, the journals of the task's flow runs, the [action log](../monitor.md#action-log) and the watcher's jobs, and calls no model. The app's task page shows the same list as its timeline.

- `--json` prints `{repo, issue, pr, goneBefore, goneFrom, unread, events}`; each event has `at`, `kind` (`step`, `push`, `ci`, `review`, `refusal`, `question`, `answer`, `approval` or `merge`), `step` and `by` (`null` where no record names one) and `detail`, a step also `end` and `cost_usd`.
- The watcher deletes a run's journal `daysKept` days after it ends and its other records past `watch.logDays`, some later. `goneBefore` is the time before which details may be deleted, `null` for a task that began since; `goneFrom` is from when some of a finished task's may be. `unread` counts the runs whose journal could not be read, so their events are missing.
- No record names who merged. A question a worker waits with shows while its job runs, its answer once the job ended.

