# cedarloom release

## `cedarloom release <owner/repo#n|KEY-n> [--json]`

Removes the deferred label that [`cedarloom hold`](hold.md) adds and wakes the watcher, which may then start the issue again.

- On an issue without the label it prints that and changes nothing.
- The app's Release button on a queued task calls this command, for a task whose issue the watcher's ready read recorded (`hold` in `overview --json`).
- `--json` prints `{ "changed", "output" }`: whether this call changed the label, and the line it prints without `--json`.
