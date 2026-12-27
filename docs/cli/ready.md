# cedarloom ready

## `cedarloom ready <owner/repo#n> [--refine] [--json]`

Adds the ready label (`labels.ready` of the repository's config, as the watcher reads it) to an issue once the start checks pass: the issue is open and has no `cl:session` or `cl:needs-human`, the default trigger `implement` is on, the watcher polls the repository and your repository host login can push there, as the watcher starts only on a label set with write access ([Ready issues](../watcher/start-order.md#ready-issues)). Then it wakes the watcher, and names the repository's [work mode](mode.md) where that holds the issue.

- A failed check prints its reason and exits 1 with no label added.
- `--refine` adds the refine label (`labels.refine`) too, before the ready label, so the start refines the issue first and then builds it.
- It adds only the labels the issue lacks and names them; `--json` prints `{ "added": [name] }`, what [`cedarloom issue edit --remove-label`](issue.md) takes off again.
- It never adds `cl:removal-ok`, the owner's consent the [guard](../plugins/github.md#removals-need-your-consent) keeps from sessions.
