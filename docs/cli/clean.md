# cedarloom clean

## `cedarloom clean [--dry-run] [--json]`

Asks the running watcher for its [daily cleanup](../watcher/scheduled.md#daily-cleanup) at its next poll and wakes it; it exits 1 while no watcher runs. This cleanup alone also takes the [unused folders](../watcher/scheduled.md#disk-use) out of CedarLoom's state folder.

- `--dry-run` lists each job folder that cleanup covers, then each unused folder of the state folder, and changes nothing: its job or name, repository, pull request, age in days, size, verdict (`remove`, `salvage`, `prune dependencies` or `keep`) and reason, the reason on a line of its own.
- `--json` prints the watcher's answer as it is, with `--dry-run` `{"rows": [...]}`, each row with `job`, `repo`, `pr`, `age`, `bytes`, `verdict` and `reason` ([Watcher](../watcher/index.md)).
