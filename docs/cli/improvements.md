# cedarloom improvements

## `cedarloom improvements [--json] [--since <time>]`

Runs the plugin's `packages/monitor/src/improve.mts report` and prints the causes the kaizen skill ranked ([Improvements](../monitor.md#improvements)) in the window from `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days by default) to now, the newest row of each cause, by score: its score, its project (none for the plugin's own), the cause, the state and URL of the plan that holds it, and the rank's reason under it, then the plans counted by state.

- `--json` prints the script's JSON: `window`, `causes` (each `repo`, the project whose instruction files it is about, or `null` for the plugin's own, `cause`, `surface`, `runs`, `severity`, `score`, `proposal`, `reason`, `change` and `issue`: `number`, `url` and `state` (`open` or `closed`), or `null`) and `counts` (`open` and `closed`).
- It reads `improvements.jsonl` and, with one `gh issue list`, the `cl:from-improve` plan that holds each cause's title in CedarLoom/cedarloom.
- A refusal of the script is printed and exits 1.
