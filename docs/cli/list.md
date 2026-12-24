# cedarloom list

## `cedarloom list [--json]`

The workers and scheduled runs the watcher has not handled yet: repository, pull request or issue, session provider, status, job and, for a running one, its use of each usage metric switched on as the watcher's last poll read it against its cap in force, such as `tokens 152k of 2000k` or `active minutes 40 of 90` (`tokens 152k` without a cap, `?` before a read, `-` for one not running or with neither). When a worker has a session link, its `open` shell command follows on an indented line under its row.

- `--json` prints the watcher's list as it is, each job with its `agent`, `model` and `effort` where its start chose them, `conflict` or `review` for a job of that kind, its `metrics`: per metric `used` (`null`: not read yet) and `cap` (`null`: none), and its `active` time and `waits` per cause (`owner`, `limit`, `unwatched`, `ci`) up to now, in minutes ([Active time](../watcher/start-order.md#active-time)), `lastProgress`, when a poll last saw progress (`null`: none yet; [Stall](../watcher/start-order.md#stall-and-usage-cap)), its `branch` and `worktree` (the absolute path its last status named, `null` before), and its `session` (`{"id", "open"}` or `null`).
