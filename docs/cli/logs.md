# cedarloom logs

## `cedarloom logs [-f] [-n <lines>]`

Prints the last lines of the watcher's log (`-n`, 50 by default) and, with `-f`, follows it until interrupted.

- Without a log yet it says so.

## `cedarloom logs [--since <time>] [--level <level>] [-n <lines>]`

Prints the last of the matching lines (`-n`, 50 by default), each as its time, level and text. `--since` and `--level` keep lines as with `--json` below. `-f` does not take them.

## `cedarloom logs --json [--since <time>] [--level <level>] [-n <lines>]`

`logs --json` prints the last lines of the watcher's log (`-n`, 50 by default) as one JSON document, read by the plugin's watcher script: `file`, `bytes` (the log's size), `level` (the [log level](../watcher/index.md#log) of the watcher's last start, `null` before one) and `lines`.

- Each line has its `time`, `level`, `ref` (the task as `owner/repo#n` or the repository its key names, the text before its first colon, else `null`), `text` and, for a held start, `reason`: its [reason class](../monitor.md#held-starts), as `measures` counts it.
- Output without a time or a level, such as a crash's, is left out.
- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the lines since then, `--level` the lines of that level and those above it: `--level warn` keeps warnings and errors.
- Without a log yet `lines` is empty.
