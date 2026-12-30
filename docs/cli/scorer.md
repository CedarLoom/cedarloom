# cedarloom scorer

Manages [scorer files](../plugins/scorers.md): a rubric or a command of yours. `scorer new` changes your settings, so the guard refuses it to an agent session.

## `cedarloom scorer list [--json]`

Each scorer a job of the current folder's repository can be graded by: its name, its kind (`rubric`, `command`, or `script` for the built-in ones without a model), where it comes from (`built-in`, `yours` or `repository`) and its description. `--json` adds `passingScore` and `samplingRate`.

## `cedarloom scorer new <name> [--command]`

Writes an example rubric scorer to `<name>/scorer.md` in your scorers folder, or with `--command` a command scorer with its `check.mjs`. It overwrites no file and takes no name a scorer of yours has. `<name>` is up to 64 lowercase letters, digits and `-`. The new scorer runs with the next scoring, unless [`scoring.scorers`](../monitor.md#rubric-scores) leaves it out.

## `cedarloom scorer check [--json]`

Reads every scorer file of your folder and of the repository's, and prints each problem with its file and line, a command whose program cannot run included. It exits 1 where there is one, and runs no command.

## `cedarloom scorer try <name> [--count <n>] [--dry-run] [--json]`

Grades the last finished tasks of the watcher, 5 by default and up to 50, by that scorer alone, without saving: every ended job of each, graded before or not. It prints the number of jobs and the estimated input tokens first, then each grade and how many of them agree with [your own scores](../monitor.md#your-own-scores). A repository's scorer takes that repository's tasks only.

- A command scorer costs no tokens. It needs `features.judge` on, as every scorer does.
- `--dry-run` stops after the cost: it calls no judge and runs no command.
- `--json` prints `scorer`, `tokens`, `jobs` (each `job` and `tokens`), `rows`, `agreement` (`tasks`, `grades` and `agreed`) and `problems`, why a job got no grade; the cost line goes to standard error.
