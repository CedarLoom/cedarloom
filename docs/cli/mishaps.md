# cedarloom mishaps

## `cedarloom mishaps [--json]`

Runs `mishap.mts list` of the `cedarloom-skills` plugin's `kaizen` skill, which writes the log, and prints the [mishap log](../plugins/rules.md#mishap-log) by cause: its Seen count, slug and status, [returned causes](../plugins/rules.md#mishap-log) first.

- `--json` runs `mishap.mts list --json`, which prints per cause its slug, kind, status, status date, whether it returned, Seen dates, the repository of each Seen line and, for an accepted or done cause, its Seen rates before and after the status date ([Mishap trends](../monitor.md#mishap-trends)); never its text or cost.
- Without the `cedarloom-skills` plugin it says so and exits 1.
