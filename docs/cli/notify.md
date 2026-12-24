# cedarloom notify

## `cedarloom notify test`

Sends one [notice](../watcher/scheduled.md#the-notice) of kind `test` to every place that is set up: the desktop notifier where installed, `notify.ntfy`, `notify.command` and each of `notify.providers`. It prints `<place>: sent` or `<place>: not sent: <why>` for each, and exits 1 when one failed, none is set up or the user config is no JSON.
