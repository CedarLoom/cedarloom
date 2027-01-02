# cedarloom hold

## `cedarloom hold <owner/repo#n|KEY-n> [--json]`

Adds the deferred label (`labels.deferred` of the repository's config, as the watcher reads it, `cl:deferred` by default) to an open issue and wakes the watcher. While an issue has the label the watcher starts nothing for it, whether it has the ready label or sits in your [queue](../watcher/start-order.md#queue), where it keeps its place, and the start order shows `it is on hold (cl:deferred)` as its held reason. A ticket that [waits for your yes](../watcher/start-order.md#your-yes-before-a-build) is no step of `cedarloom todo` while it is on hold. [`cedarloom release`](release.md) removes it.

- An outside tracker's issue, as `KEY-n`, gets the deferred label of the repository it builds in, in its own tracker.
- On an issue that has the label it prints that and changes nothing; on an issue that is not open it exits 1.
- The app's Hold button on a queued task calls this command, for a task whose issue the watcher's ready read recorded (`hold` in `overview --json`).
- `--json` prints `{ "changed", "output" }`: whether this call changed the label, and the line it prints without `--json`.
