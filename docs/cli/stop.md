# cedarloom stop

## `cedarloom stop`

Stops the watcher, every worker it started and a running leftover run, and removes the launchd agent or systemd user unit ([Start and stop](../watcher/index.md#start-and-stop)). A job whose task you took (`cedarloom take`) is left as it is, its worktree yours, and it prints a line for each; one whose take is still `taking` has its worker stopped and recorded `taken` first, and a stop that fails prints the worker as not stopped and exits 1.
