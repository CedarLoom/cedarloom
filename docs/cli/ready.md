# cedarloom ready

## `cedarloom ready <owner/repo#n>`

Adds the ready label (`labels.ready` of the repository's config, as the watcher reads it) to an issue once the start checks pass: the issue is open and has no `cl:session` or `cl:needs-human`, the default trigger `implement` is on, the watcher polls the repository and your repository host login can push there, as the watcher starts only on a label set with write access ([Ready issues](../watcher/start-order.md#ready-issues)). Then it wakes the watcher, and names the repository's [work mode](mode.md) where that holds the issue.

- A failed check prints its reason and exits 1 with no label added.
- It never adds `cl:removal-ok`, the owner's consent the [guard](../plugins/github.md#removals-need-your-consent) keeps from sessions.
