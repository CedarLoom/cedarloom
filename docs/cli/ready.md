# cedarloom ready

## `cedarloom ready <owner/repo#n|KEY-n> [--refine] [--json]`

Adds the ready label (`labels.ready` of the repository's config, as the watcher reads it) to an issue once the start checks pass: the issue is open and has no `cl:session` or `cl:needs-human`, the default trigger `implement` is on, the watcher polls the repository and your repository host login can push there, as the watcher starts only on a label set with write access ([Ready issues](../watcher/start-order.md#ready-issues)). Then it wakes the watcher, and names the repository's [work mode](mode.md) where that holds the issue.

- Where [`whoseWork`](../watcher/config.md#several-watchers-on-one-repository) keeps your watcher from taking the issue, as it is assigned to nobody or to somebody else, the label is added all the same and a warning on stderr says so, with whom to assign it to or the command that queues it.
- A failed check prints its reason and exits 1 with no label added. Where the host refuses a label, the command tries to take off again what it added. If that fails too, it says which labels the issue may keep: look at the issue and remove them there.
- One `ready` command at a time works on an issue on this machine; another waits up to 30 seconds for it, then exits 1.
- `--refine` adds the refine label (`labels.refine`) too, before the ready label, so the start refines the issue first and then builds it.
- The watcher reads no ready label on an [outside tracker](../watcher/start-order.md#outside-trackers-experimental). Its issue, as `KEY-n`, goes last into the [queue](queue.md) instead, once it is open, has neither label and the watcher polls the repository it builds in; `--json` then prints `{ "added": [], "queued": "KEY-n" }`. `--refine` and `--undo` refuse it: `cedarloom queue remove <KEY-n>` takes it out again.
- It adds only the labels the issue lacks and names them; `--json` prints `{ "added": [name] }`, what `--undo` takes off again.
- It never adds `cl:removal-ok`, the owner's consent the [guard](../plugins/github.md#removals-need-your-consent) keeps from sessions.

## `cedarloom ready <owner/repo#n> --undo <label>...`

Takes the ready or refine label off again, one `--undo` per label, and wakes the watcher. It refuses any other label. Once work on the issue runs, in a watcher job or by the session label, it exits 1 and changes nothing: [`cedarloom cancel`](cancel.md) stops the work.
