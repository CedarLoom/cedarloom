# cedarloom measures

## `cedarloom measures [--json] [--since <time>] [--by day|week | --rows | --cost] [--repo <owner/repo>]... [--owner <owner>]...`

Runs the plugin's `packages/monitor/src/kaizen.mts`, the measures script of the kaizen skill, and prints its [kaizen measures](../monitor.md#kaizen-measures) of the window from `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days by default) to now: tokens per merged change, first-try rate and the others, one per line.

- `--by day` or `--by week` prints each measure per UTC day or week from Monday, one column per period by its start, the first and last cut to the window.
- `--rows` prints one row per job that ended in the window, with its task, why it failed or was stopped, tokens, tool calls, the task's outcome and score, and its rubric scores.
- `--cost` prints in place of them what a [merged pull request cost](../monitor.md#cost-per-merged-pull-request) at list prices, per week of the last eight; it takes no `--since`.
- `--repo` and `--owner`, each repeatable, narrow every output to those repositories.
- `--json` prints JSON: one object, an array of them per period, or an array of rows.
- A refusal of the script is printed and exits 1.
