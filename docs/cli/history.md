# cedarloom history

## `cedarloom history [--json] [--since <time>] [--repo <owner/repo>]`

What was done and what happened, newest first: per entry its time, `kind`, `actor`, repository, command, target, outcome and reason.

- `kind` `action`: a write command of this command (`config set`, `flow save`, `triggers enable`, `cap`, `queue move`, `gate`, `answer`, `ext add`, `sign-in` and the other commands that edit the config, a queue, a task or an extension), recorded once it ended; `actor` is `cli`, or `app` when `CEDARLOOM_ACTOR=app` is set, which the app does on each command it runs. `outcome` is `ok` or `refused`, with the first line of the refusal as `reason`, and the next one where that ends in a colon. A config write also has `config`: `scope`, `key` as `config set` takes it, and the values `before` and `after`; for a secret key (a name holding `token`, `secret`, `key`, `password`, `credential`, `webhook`, `topic` or `url`) or a value holding a URL with a path both are `null` and `redacted` is `true`. The note of a `tell` or a `retry` and the summary of a `handback` are in `note`, any secret in them redacted.
- `kind` `task` and `choice`: the watcher's [task events](../monitor.md#task-records) and [defaults](../monitor.md#choices), `actor` `watcher`.
- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the entries since then; `--repo` those of one repository.
- `--json` prints them as a JSON array.
- It reads `actions.jsonl`, `tasks.jsonl` and `choices.jsonl` in the watcher's state folder and nothing else. The daily cleanup deletes the actions older than `watch.logDays`.
