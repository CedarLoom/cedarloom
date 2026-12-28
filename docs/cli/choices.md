# cedarloom choices

## `cedarloom choices [--since <time>] [--json]`

The [defaults the watcher took](../monitor.md#choices) in place of asking you, where [`autonomy`](../watcher/config.md#autonomy) lets it, newest first: per default its time, task (`owner/repo#n`), risk class, the level that took it, the loosest level that still asks, the choice, the reason and the link of the comment that says it.

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the defaults taken since then.
- `--json` prints them as a JSON array.
- It reads the watcher's `choices.jsonl` and nothing else. The daily cleanup deletes the lines older than `watch.logDays`.

## `cedarloom choices --as <level> [--repo <owner/repo>] [--since <time>] [--json]`

What another [level of autonomy](../watcher/config.md#autonomy) would have done: the recorded decisions of the last 30 days that it would have answered differently, newest first, each with its action, the risk it was read at, what was done and what would have been done instead (asked, told, or done without telling you) and the link of its pull request or issue.

- `<level>` is `none`, `low`, `medium`, `high`, `full` or one of your own levels. It takes the place of `autonomy.level`; an owner or a repository with a level of its own keeps that one.
- `--repo` sets the level for that repository instead, as its watch entry would, and replays its decisions alone.
- Everything else holds as your config says today: your own levels, changed `autonomy.actions` and the `cedarloom.json` of each repository as the watcher last read it.
- **Not replayed, only counted:** a decision whose record names no action, and one the level would not ask about but an allow or block list or a `cedarloom.json` the watcher has not kept still could. The watcher keeps that file for repositories on GitHub.
- Each decision is replayed alone, by the one action its record names; what would have followed is unknown. The guard's own decisions in a session are not recorded, but for the ready label.
- `--json` prints `as`, `repo`, `since`, `changed` (each with `at`, `task`, `pull`, `url`, `reason`, `action`, `risk`, `answer` and `would`), `same` and `notReplayable`. `answer` and `would` are `ask`, `notify` or `allow`.
- It reads the user config, `choices.jsonl` and `pulls.json`, asks no host and no model, and writes nothing.
