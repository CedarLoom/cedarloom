# cedarloom usage

## `cedarloom usage [--json [--since <time>]]`

Prints each agent's use of its usage windows, read now as [`cedarloom accounts`](accounts.md) reads it: one row per account and window, with the window's length (`5h`, `7d`, or another such as `30d`), its use in percent, the usage line in force and who set it, its reset time (UTC) and when it was read. A model group with a quota of its own, such as Antigravity's, and a model with a window of its own have their own rows, which name them under MODELS.

- An account shows as its number, as `doctor` prints an account, where its provider numbers them, else as its place in the reading.
- An API key account has one row that says so, since it pays per use and has no windows; so has an account that gave no reading, with its status. Below the table stands each agent that shows no account, with why.
- The lines are the account's own where its provider gives them, else the user config's `usage.lines` or the default (`account`, `user` or `default`). A window shorter than a day has the 5-hour line, a longer one the weekly line.
- `--json` prints one JSON document, `{"agents": [{"agent", "readAt", "accounts": [{"account", "fiveHour": {"pct", "resetsAt"}, "sevenDay": {"pct", "resetsAt"}, "lines": {"fiveHour", "weekly", "from"}}]}]}`, with times in ISO 8601 and `resetsAt` `null` where the reading has none. It lists only the accounts with both a 5-hour and a 7-day window, read ok in the last 15 minutes, and `readAt` is the newest reading of the agent's; `cedarloom accounts --json` holds every account and window.
- `--since` (`<number>` and `m`, `h` or `d`, or a date) with `--json` adds `past`: the readings the watcher kept since then, at most the last 24 hours, oldest first, each `{"agent", "at", "fiveHour": [{"account", "pct"}]}`, of the accounts with both a 5-hour and a 7-day window. The watcher keeps one per agent about every ten minutes, whether or not it starts a worker.
