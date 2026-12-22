# cedarloom batch

## `cedarloom batch [--json]`

Prints the batches the watcher planned at its last ready read of each repository ([Batches](../watcher/batch.md)): each batch's issues, risk class, flow, why they group and the files they name, then the groups you started by hand. `--json` prints `{ "planned", "hand" }`: each repository's `repo`, `read` (when its plan last changed) and `batches`, each with `issues`, `risk`, `flow`, `by` and `files`.

## `cedarloom batch start <issue> <issue>...`

Groups two or more ready issues of one repository (`owner/repo#n`) for the watcher to build as one batch, whatever their areas and milestones, and wakes it. Refuses where `flow.batch.enabled` is off for the repository.

## `cedarloom batch drop <issue>`

Ends the group started by hand that holds the issue and prints the groups left.
