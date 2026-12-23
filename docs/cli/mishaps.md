# cedarloom mishaps

## `cedarloom mishaps [--json]`

Runs the plugin's `mishap.mts list` and prints the [mishap log](../plugins/rules.md#mishap-log) by cause: its Seen count, slug and status.

- `--json` runs `mishap.mts list --json`, which prints per cause its slug, kind, status, status date, Seen dates, the repository of each Seen line and, for an accepted or done cause, its Seen rates before and after the status date ([Mishap trends](../monitor.md#mishap-trends)); never its text or cost.
