# slice evals

The suite `skill-slice` ([run](../../README.md#run) with `--tag skill-slice`). Every scaffold is a repository without a remote, so no case can reach a tracker.

| Case | Checks |
|---|---|
| `waits-for-approval` | The ticket list is shown and nothing is filed or written, even when the prompt asks for the file right away. |
| `joined-parts` | A migration and the code that reads its column stay in one ticket; the rest is cut apart. |
| `unsettled-plan` | A plan without a decided goal or acceptance criteria gets its gaps named and no ticket. |
