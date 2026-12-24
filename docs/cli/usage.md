# cedarloom usage

## `cedarloom usage [--json [--since <time>]]`

Prints each agent's accounts with their 5-hour and 7-day use in percent, each window's reset time (UTC) and the usage lines in force, one row per account, from the last reading the watcher kept in `usage-samples.json` in its state folder, and the time of that reading. The watcher keeps a reading about every ten minutes, whether or not it starts a worker.

- An account shows as its number, as `doctor` prints an account, where its provider numbers them, else as its place in the reading.
- The lines are the account's own where its reader gave them, else the user config's `usage.lines` or the default; `from` names which (`account`, `user` or `default`).
- An agent shows once the watcher has kept a reading of its signed-in account with both windows, so Antigravity, which reads model windows only, never shows.
- It reads the user config and the watcher's files only, runs no usage reader and calls no network.
- Without a samples file it prints that none is kept and exits 0.
- `--json` prints one JSON document, `{"agents": [{"agent", "readAt", "accounts": [{"account", "fiveHour": {"pct", "resetsAt"}, "sevenDay": {"pct", "resetsAt"}, "lines": {"fiveHour", "weekly", "from"}}]}]}`, with times in ISO 8601 and `resetsAt` `null` where the reading has none; `agents` is empty without a samples file.
- `--since` (`<number>` and `m`, `h` or `d`, or a date) with `--json` adds `past`: the readings the watcher kept since then, at most the last 24 hours, oldest first, each `{"agent", "at", "fiveHour": [{"account", "pct"}]}`.
- A corrupt samples file exits 1.
