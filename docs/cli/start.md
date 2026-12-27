# cedarloom start

## `cedarloom start [--debug]`

Starts the watcher under a supervisor that starts it again after a crash or a kill, and the supervisor under a launchd agent (macOS) or, for a user with lingering, a systemd user unit (Linux), which start it again after a kill or a reboot ([Start and stop](../watcher/index.md#start-and-stop)); it refuses while one of its version runs. One of another version, which `cedarloom update` left running on a refused config, it ends as an update does, after the step it runs, and starts its own; the workers keep running.

- Your user has one such service. While it serves another state folder, or one that cannot be read, `start` starts nothing, names that folder and leaves the service as it is; it also names the command that runs this watcher beside it, in the foreground.
- It starts nothing while the watcher would lack the token of a watched repository's provider or of a mapped tracker, and names each with the `cedarloom config set workers.tokens.<provider>` command that gives it by reference ([The watcher's token](../providers/index.md#the-watchers-token)). The token of the shell alone does not reach the service.
- It logs at the level of `watch.logLevel`, with `--debug` at `debug` ([Log](../watcher/index.md#log)); `cedarloom update` restarts it at `watch.logLevel`.
