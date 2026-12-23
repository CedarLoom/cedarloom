# cedarloom triage

## `cedarloom triage [<owner/repo>] [--dry-run | --last] [--json]`

Gives each open ticket of the repository (the current folder's by default) that lacks a risk or a priority label the missing one, by a model call without tools for up to 20 tickets (`packages/watcher/src/triage-open.mts`, [Triage run](../watcher/scheduled.md#triage-run)). It changes no text, starts no work and replaces no label.

- It prints a line per ticket: the labels set and why, what a ticket too thin to build from leaves open, or why a ticket got no triage.
- `--dry-run` calls the model too, but sets no label and records nothing. `--last` prints the last triage, by the watcher or by hand, and calls no model.
- `--json` prints `{ "repo", "dryRun", "tickets" }`, and with `--last` `{ "repo", "at", "run", "tickets" }`, `run` being the flow run or `null` by hand, or `null` where none ran. Each ticket has `repo`, `number`, `title`, `url`, `updatedAt`, `labels` (those set), `reason`, `value`, `missing` and `problem`.
