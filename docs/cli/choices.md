# cedarloom choices

## `cedarloom choices [--since <time>] [--json]`

The [defaults the watcher took](../monitor.md#choices) in place of asking you, at `needsHuman` `elevated`, `critical` or `never`, newest first: per default its time, task (`owner/repo#n`), risk class, the level that took it, the loosest level that still asks, the choice, the reason and the link of the comment that says it.

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the defaults taken since then.
- `--json` prints them as a JSON array.
- It reads the watcher's `choices.jsonl` and nothing else.
