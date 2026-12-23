# cedarloom report

## `cedarloom report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--hash-projects] [--json]`

The [usage report](../monitor.md#usage-report): runs the plugin's `scan.mts`, which prints the table of the most used tools, skills and subagents of your sessions.

- `--json` runs its `report.mts` instead, which prints the usage data as one JSON document, `{"scan", "mishaps", "tasks", "held"}`; `scan.inventories` names the [inventory](inventory.md) of each counted session that recorded one.
- A refusal of the script is printed and exits 1.
