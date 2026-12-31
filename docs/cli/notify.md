# cedarloom notify

## `cedarloom notify test [--json]`

Sends one [notice](../watcher/scheduled.md#the-notice) of kind `test` to every place that is set up: the desktop notifier where installed, the topic `notify.ntfy` [names](../watcher/scheduled.md#addresses-for-notices), each chat of [`notify.chat`](../watcher/scheduled.md#notices-in-a-chat), `notify.command`, each of `notify.providers` and a [connected chat](../watcher/chat.md). It prints `<place>: sent` or `<place>: not sent: <why>` for each, and exits 1 when one failed, none is set up or the user config is no JSON. With `--json` it prints `{"places": [{"to", "failed"}]}` instead, `failed` null where the notice was sent.
