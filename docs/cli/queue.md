# cedarloom queue

## `cedarloom queue [--json]`

Prints what starts next from every source, in the watcher's [start order](../watcher/start-order.md#start-order) as its last poll wrote it to `order.json`: each start's class, source (`queue` marks your local queue's entries), priority, what it starts (a ready issue as the queue writes it, `owner/repo#12` or `PROJ-12`, else repository and number) and title, with its held reason or `started` under it. Then the entries of the local queue ([Queue](../watcher/start-order.md#queue)) that poll did not reach.

- `--json` prints `{ "starts", "queue", "unreached" }`: each start with `issue`, a ready start's issue as the queue writes it, else `null`; `queue`, every entry of the local queue, the first to start first; and `unreached`, those of them the poll did not reach.

## `cedarloom queue add <entry> [<position>]`

Adds an issue to the queue, as `owner/repo#n` or as `<KEY>-<n>` of an outside tracker `providers.issueMap` maps ([Outside trackers](../watcher/start-order.md#outside-trackers-experimental), Experimental), at the position (1 is the top) or last, and wakes the watcher. The [guard](../plugins/github.md#the-ready-label) lets a session queue an issue only where `autonomy.actions.ready` passes it, as for the ready label.

## `cedarloom queue move <entry> <position>`

Moves a queued issue to the position and wakes the watcher.

## `cedarloom queue remove <entry>`

Takes an issue out of the queue and wakes the watcher.
