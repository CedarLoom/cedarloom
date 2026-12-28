# cedarloom task

## `cedarloom task <owner/repo#n> [--json]`

One [task record](../monitor.md#task-records) in full, by the number of its issue or of its pull request: its phases, each job with its agent, model, effort, outcome, reason, cost and [inventory](inventory.md) hash, the cost of each step (`?` where a part of it is unknown), its [score](../monitor.md#task-scores) parts and the workers on it now. It exits 1 where the watcher has no record of it.

- `--json` prints the record as [`cedarloom tasks --json`](tasks.md) gives it, `cost_usd` included, with `workers`: each job of the watcher's [list](list.md) on it that runs, is paused, waits for you or that you took, with its `job`, `kind`, `agent`, `model`, `effort`, `sessionProvider`, `status`, `started`, `branch`, `active` minutes, `waits`, `tokens` against their cap (`null` with that metric off), `metrics` and `lastProgress`. A running job has no cost yet.
- It reads the watcher's records and jobs, and your session transcripts for the cost. It calls the repository host only for a number no record names, to find the issue a pull request closes.
