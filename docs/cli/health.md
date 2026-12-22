# cedarloom health

## `cedarloom health [--json]`

Runs the plugin's `health.mts`, which checks each part of CedarLoom from the watcher's state files and the machine, with no model call. Each check has an `id`, an `area`, a `status` (`ok`, `warn`, `fail` or `unknown` where it could not be read), its `value`, its `threshold` and the `command` that looks further.

- Areas: `watcher` (alive, last poll age, poll duration), `throughput` over 7 days (merges per day, median hours to merge, follow-up rounds per merged task, failed runs), `queue` (oldest ready wait, stale claims), `branches` (each watched default branch red, the release pull request red or behind its branch too long), `resources` (CPU use against `cpu.holdPct` of `host.json`, free memory, leftover containers (running containers while no worker runs, other projects' included), orphan processes), `bugs` (one error pattern of the watcher log, one reason of repeated job failures), `tokens` (the most a task spent against the median) and `app` (its startup, the 95th percentile of its render time and of its API route latency, and its client errors, of the last 24 hours, from the `app-metrics.jsonl` the app writes in the state folder; `unknown` where the app has not run).
- `--json` prints `{"schema_version", "at", "checks": [{"id", "area", "status", "value", "threshold", "command", "since", "fix"}]}`; `since` is when the check's status last changed, `fix` what to do about it or `null`.
