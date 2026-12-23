# cedarloom scores

## `cedarloom scores [--json] [--since <time>] [--repo <owner/repo>]... [--owner <owner>]...`

Runs the plugin's `score.mts report` and prints the [rubric scores](../monitor.md#rubric-scores) of `scores.jsonl` graded in the window from `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days by default) to now: a table per scorer, one row per UTC day with a graded run, with its graded and passed runs and their rate, then the failed runs, newest first, each with the judge's reason, then the judge's and kaizen's tokens of the window.

- `--json` prints the script's JSON: `window`, `tokens` (`judge` and `kaizen`, each with `input`, `output`, `cacheWrite` and `unread`), `scorers` (each `scorer` with its `days`: `day`, `graded`, `passed`) and `failed` (each `at`, `scorer`, `label`, `score`, `reason`, `repo`, `issue`, `pr` and `job`).
- It reads `scores.jsonl` and `improvements.jsonl`.
- A refusal of the script is printed and exits 1.
