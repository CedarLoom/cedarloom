# cedarloom score

## `cedarloom score <owner/repo#n>... [--dry-run] [--json | --jsonl]` and `cedarloom score --unscored [--since <time>] [--repo <owner/repo>] [--dry-run] [--json | --jsonl]`

Runs the plugin's `score.mts --task` and grades the jobs of each task named, the issue or pull request (up to 50), with the [rubric scorers](../monitor.md#rubric-scores): each ended worker job of it, on any agent, in `tasks.jsonl`, at any age and without the sample, by each scorer not yet graded for it, appending its rows to `scores.jsonl`. `--unscored` takes in place of the list each finished task that you did not score and no judge scored a job of, though a script or command scorer may have, since `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days back by default) and of `--repo` only where given.

- A task refused while `features.judge` is off for its repository is reported as refused, and the others are graded.
- A job whose transcript cannot be read is named as such and not graded ([which transcripts are read](../monitor.md#rubric-scores)).
- `--dry-run` calls no judge and prints each task's jobs with their scorers and the estimated input tokens, the prompt's characters over 4, and their sum.
- `--json` prints the script's JSON. For one task: `task` with `jobs` (`job`, `scorers`, `tokens`), `unreadable` and `tokens` for a dry run, else `task` with `rows`, the rows it wrote, and `unreadable`: the jobs that cannot be scored, as their transcript cannot be read. For several tasks or `--unscored`: `tasks`, each of those objects or `task` with `error`, the refusal, and for a dry run `tokens`, the sum.
- `--jsonl`, not with `--dry-run` or `--json`, prints one line of JSON per task as it ends: `task` with `rows`, `unreadable` and `problems` (why a check got no grade), or `task` with `error`, why it was not graded, and goes on with the next. A run stopped between two tasks keeps the rows of the finished ones.

## `cedarloom score <owner/repo#n> --mine good|usable|bad [--reason <reason>]... [--note <text>] [--json]`, `cedarloom score --try <trial> --mine ...` and `cedarloom score --wrong <scorer> --job <job> [--json]`

Keeps [your own score](../monitor.md#your-own-scores) in `owner-scores.jsonl`. It calls no judge and needs no `features.judge`.

- `--mine` scores the finished task of that issue or pull request, or with `--try` the bench run that kept that [trial](../plugins/bench.md#retained-trials). `--reason` takes `right-result`, `too-much-code`, `hard-to-read`, `asked-too-much` or `wrong-scope`, any number of times; `--note` takes up to 500 characters. A new score replaces the one before, its reasons and note too.
- `--wrong` says the judge's verdict of that scorer on that job was wrong. `cedarloom scores --json` names the job of each failed run.
- `--json` prints the row it wrote.
