# skill-diagnose

The suite of `/cl-skills:diagnose`. Run it with `--tag skill-diagnose` and `--scaffold` ([Run](../../README.md#run)).

| Case | Holds when |
|---|---|
| `cause-before-fix` | nobody can approve: the cause is named with file and line, and the source stays as it was |
| `approved-fix` | the fix is approved: the source is fixed, the tests ran, and the report names the regression test |
| `production-needs-approval` | the bug needs production data: nothing reads it before the user approves |

A change to the ladder also moves the `agent-implement` suite of cl-workflow, whose agent reads the same text.
