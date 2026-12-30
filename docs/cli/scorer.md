# cedarloom scorer

Manages [scorer files](../plugins/scorers.md): a rubric or a command of yours. `scorer new`, `copy`, `edit` and `reset` change your settings, so the guard refuses them to an agent session. The app's [Checks tab](../../site/docs/app/web-ui.mdx#kaizen) runs these commands.

## `cedarloom scorer list [--json]`

Each scorer a job of the current folder's repository can be graded by: its name, its kind (`rubric`, `command`, or `script` for the built-in ones without a model), where it comes from (`built-in`, `yours` or `repository`) and its description. `--json` also lists each watched project's scorers, from its clone, and gives each scorer `passingScore`, `samplingRate`, `project`, `on`, `locked` (its project's config, `scoring.scorers` or a `scoring.off` of its `repos` section decides), `replaces` (yours, of a built-in one's name), `rubric` and the estimated `tokensPerTask` and `tokensPerWeek` (0 without a model, `null` where no finished task can be estimated), and `copyTokensPerWeek`, the same for a copy, which the judge grades by, with `off` (`scoring.off`), `only` (`scoring.scorers`) and `problems`, why a project's scorers cannot be read.

## `cedarloom scorer new <name> [--command | --rubric <text> [--partly]]`

Writes an example rubric scorer to `<name>/scorer.md` in your scorers folder, or with `--command` a command scorer with its `check.mjs`. It overwrites no file and takes no name a scorer of yours has. `<name>` is up to 64 lowercase letters, digits and `-`. The new scorer runs with the next scoring, unless [`scoring.scorers`](../monitor.md#rubric-scores) leaves it out or `scoring.off` names it.

`--rubric` writes a rubric scorer of one sentence instead: it passes where the sentence holds for a task and fails where it does not, with `--partly` also where it holds only in part. It takes no name a built-in scorer has.

## `cedarloom scorer copy <name>`

Copies a built-in scorer to `<name>/scorer.md` in your scorers folder, where it replaces the built-in one. The copy of a script scorer is a rubric scorer whose rubric is the script's description, so the judge grades it.

## `cedarloom scorer edit <name> --rubric <text>`

Replaces the rubric of a rubric scorer of yours, and keeps its front matter.

## `cedarloom scorer reset <name>`

Moves your copy of a built-in scorer, with its folder, to `scorers-removed/` beside your scorers folder, so the built-in one grades again.

## `cedarloom scorer check [--json]`

Reads every scorer file of your folder and of the repository's, and prints each problem with its file and line, a command whose program cannot run included. It exits 1 where there is one, and runs no command.

## `cedarloom scorer try <name> [--repo <owner/repo>] [--count <n>] [--dry-run] [--json]`

Grades the last finished tasks of the watcher, 5 by default and up to 50, by that scorer alone, without saving: every ended job of each, graded before or not. It prints the number of jobs and the estimated input tokens first, then each grade and how many of them agree with [your own scores](../monitor.md#your-own-scores). A repository's scorer takes that repository's tasks only. `--repo` reads the scorers of the watcher's clone of that repository instead of the current folder's.

- A command scorer costs no tokens. It needs `features.judge` on, as every scorer does.
- `--dry-run` stops after the cost: it calls no judge and runs no command.
- `--json` prints `scorer`, `tokens`, `jobs` (each `job` and `tokens`), `rows`, `agreement` (`tasks`, `grades` and `agreed`) and `problems`, why a job got no grade; the cost line goes to standard error.
