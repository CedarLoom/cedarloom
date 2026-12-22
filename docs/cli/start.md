# cedarloom start

## `cedarloom start [--debug]`

Starts the watcher under a supervisor that starts it again after a crash or a kill, and the supervisor under a launchd agent (macOS) or, for a user with lingering, a systemd user unit (Linux), which start it again after a kill or a reboot ([Start and stop](../watcher/index.md#start-and-stop)); it refuses while one runs.

- It logs at the level of `watch.logLevel`, with `--debug` at `debug` ([Log](../watcher/index.md#log)); `cedarloom update` restarts it at `watch.logLevel`.
