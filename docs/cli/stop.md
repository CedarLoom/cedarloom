# cedarloom stop

## `cedarloom stop`

Stops the watcher, every worker it started and a running [Kaizen run](../watcher/scheduled.md#kaizen-by-itself), and removes the launchd agent or systemd user unit ([Start and stop](../watcher/index.md#start-and-stop)), but never one that serves another state folder: it prints which folder that one serves. To start the watcher again and keep its workers, use [`cedarloom restart`](restart.md) instead. A watcher in a round or a cleanup ends after its current step: `stop` says that it waits, for at most 60 seconds, or up to 3 minutes while it starts a worker, merges or pushes. A job whose task you took (`cedarloom take`) is left as it is, its worktree yours, and it prints a line for each; one whose take is still `taking` has its worker stopped and recorded `taken` first, and a stop that fails prints the worker as not stopped and exits 1.
