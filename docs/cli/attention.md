# cedarloom attention

## `cedarloom attention list [--json]`

Prints your marks on the entries that ask for you in the app ([attention states](../decisions/0021-attention-states.md)): each entry's id, `seen` or `resolved`, when you set it and the time of the event it marks, where the entry has one, from `attention.json` in the watcher's state folder.

- An entry's id is its kind, then its subject where it has one: `task-gave-up:owner/repo#12`, `check-failed:<check>`, `mishap:<slug>`, `proposal:<id>`.
- A mark holds while the entry's latest event, such as the end of a task that gave up or an owner step's newest question, is no newer than the event it marks, or than the mark where it holds none: an entry that recurs is new again. An entry without an event time, such as a failed setup check, keeps its mark until you restore it.
- A mark older than 90 days is dropped on the next edit.
- `--json` prints `{ "marks": [{ "id", "state", "at", "event" }] }`, `event` only where the mark holds one, a document of the [JSON contract](../../cli/README.md#json-contract).

## `cedarloom attention seen|resolve <id>[=<time>]... [--json]`

Marks one or more entries at once: `seen` takes them off Home, the bell and the badges and keeps them in their list; `resolve` takes them out of their list too, where a filter still shows them. `--json` prints the marks after the edit, as `attention list --json` does.

- `<time>` is the time of the event you mark, as `2026-12-18T12:00:00.000Z`: the `at` of a step of [`cedarloom todo --json`](todo.md). With it, an event you had not seen when you set the mark still shows as new.
- A proposal resolves through [`cedarloom proposals file` or `dismiss`](proposals.md#cedarloom-proposals-file-id---json), which decide whether the backlog proposes it again, and a dismissed one opens again through [`cedarloom proposals restore`](proposals.md#cedarloom-proposals-restore-id---json): `resolve` refuses it, `seen` takes it.

## `cedarloom attention restore <id>... [--json]`

Makes marked entries new again, each named by its id without a time, and refuses an id that has no mark. `--json` prints the marks after the edit.
