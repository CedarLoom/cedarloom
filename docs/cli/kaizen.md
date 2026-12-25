# cedarloom kaizen

## `cedarloom kaizen improve <read|group|rank|file|find> [args...]`

Runs the plugin's `packages/monitor/src/improve.mts` backend (`read`, `group`, `rank`, `file` or `find`, or `--help`) and forwards all arguments, output and exit code directly.

- `read`, `group`, `rank`, `file` and `find` require `features.kaizen` on in the user config.
- `find --repo <owner/repo> [--since <time>]` finds the causes of one project's failures in one run and keeps those that qualify as [local proposals](proposals.md); it files no issue. `find --dry-run [--since <time>]` calls no model and prints each project's failures and estimated input tokens ([Improvements](../monitor.md#improvements)).

## `cedarloom kaizen auto`

Prints as JSON what Kaizen may do by itself: `auto` (the rules of `kaizen.auto`, `null` while it is off), `spent` (the tokens it spent by itself in the last 7 days), `limited` (whether it stopped at its limit) and `waits` (while it is off, the finished tasks no one scored and the new failures no search for causes read). It calls no model ([Kaizen by itself](../watcher/scheduled.md#kaizen-by-itself)).
