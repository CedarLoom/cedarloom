# cedarloom attention

## `cedarloom attention list [--json]`

Prints your marks on the entries that ask for you in the app ([attention states](../decisions/0021-attention-states.md)): each entry's id, `seen` or `resolved`, and when you set it, from `attention.json` in the watcher's state folder.

- An entry's id is its kind, then its subject where it has one: `task-gave-up:owner/repo#12`, `check-failed:<check>`, `mishap:<slug>`, `proposal:<id>`.
- A mark holds while the entry's latest event, such as the end of a task that gave up, is no newer than the mark: an entry that recurs is new again. An entry without an event time, such as a failed setup check, keeps its mark until you restore it.
- A mark older than 90 days is dropped on the next edit.
- `--json` prints `{ "marks": [{ "id", "state", "at" }] }`, a document of the [JSON contract](../../cli/README.md#json-contract).

## `cedarloom attention seen|resolve|restore <id>... [--json]`

Marks one or more entries at once: `seen` takes them off Home, the bell and the badges and keeps them in their list; `resolve` takes them out of their list too, where a filter still shows them; `restore` makes them new again and refuses an id that has no mark. `--json` prints the marks after the edit, as `attention list --json` does.

- A proposal resolves through [`cedarloom proposals file` or `dismiss`](proposals.md#cedarloom-proposals-file-id---json), which decide whether the backlog proposes it again, and a dismissed one opens again through [`cedarloom proposals restore`](proposals.md#cedarloom-proposals-restore-id---json): `resolve` refuses it, `seen` takes it.
