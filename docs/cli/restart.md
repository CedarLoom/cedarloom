# cedarloom restart

## `cedarloom restart [--debug]`

Ends the watcher and starts it again, as [`cedarloom start`](start.md) starts it, with the same options. Its workers, scheduled runs and a running [Kaizen run](../watcher/scheduled.md#kaizen-by-itself) keep running, and the new watcher takes them over; [`cedarloom stop`](stop.md) ends them.

- It works with the watcher under a launchd agent or systemd user unit, which it removes and writes again, and with the supervisor in the background ([Start and stop](../watcher/index.md#start-and-stop)).
- With no watcher running it says so and starts one.
- A watcher in a step of its round ends after that step: `restart` says that it waits, then starts it. Interrupted during that wait, it leaves the watcher to end and starts none.
- While the service of your user serves another state folder, it ends nothing and says so, as [`start`](start.md) would not start the watcher again.
- Where the loader refuses the user config, it ends nothing and names the refusal.
