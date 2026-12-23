# cedarloom report

## `cedarloom report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--by <group>] [--hash-projects] [--json]`

The [usage report](../monitor.md#usage-report): runs the plugin's `scan.mts`, which prints the table of the most used tools, skills and subagents of your sessions, with their time and [cost](../monitor.md#cost).

- `--by plugin`, `skill`, `subagent`, `mcp`, `model`, `account` or `inventory` prints the tokens, time and cost [per group](../monitor.md#groups) in place of the table; with `--json` they are in `scan.groups`.
- Costs come from the ccusage that npm installs with this command, offline. Where it is missing or has no price, the cost is `-`, or `null` in the JSON, and one line on the error output says why.
- `--json` runs its `report.mts` instead, which prints the usage data as one JSON document, `{"scan", "mishaps", "tasks", "held"}`; `scan.inventories` names the [inventory](inventory.md) of each counted session that recorded one.
- A refusal of the script is printed and exits 1.
