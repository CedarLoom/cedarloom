# cedarloom pr

## `cedarloom pr [--json] [--local]`

Your open pull requests in the watched repositories, those your [GitHub App](../providers/sandbox.md#a-github-app) opened too, as [`overview`](overview.md) reads them, those that need you first: checks, review state, the worker on it, age, and why it waits or what the watcher last said.

- `--json` prints `{"pullRequests": [...], "needsHuman": [...], "reads": [...]}`: each pull request as in `overview --json` with `workers`, as in [`task --json`](task.md), the `repo`, `number`, `title` and `url` of each one labelled `cl:needs-human` (whoever opened it, or only yours where [`whoseWork`](../watcher/config.md#several-watchers-on-one-repository) is `mine` or `mine-and-shared`), and when each repository's data was read.
- `--local` never asks the host: it takes the watcher's [stored answers](../watcher/index.md#stored-answers) up to an hour old; `checks` counts a review bot's commit status too.

## `cedarloom pr <owner/repo#n> [--json]`

One pull request: its status, merge state and what the base branch still asks for (as [`todo`](todo.md) names it), its head's checks with the review bots' apart, its task's CI rounds and reviews, the workers on it and one timeline.

- `--json` prints `status` (`open`, `draft`, `merged` or `closed`), `needsOwner`, `capped` and `cap`, `mergeState`, `unmet`, `changedPaths` (how many paths its files have and had, a rename counting both, `null` where they were not read), `head`, `checks` with the runs in `runs` and `botRuns`, `review`, `watcher`, `followUps`, `task` with its `risk` (`null` without a record), `ci`, `reviews`, `botThreads`, `workers`, `jobs` (those that ended) and `timeline`, each entry with `at`, `end`, `event` and `detail`.
- `ci`, `reviews`, `botThreads` and the timeline's push, CI rounds and reviews come from the task record, which holds them once the pull request is merged or closed. The record keeps the first push only.
- It reads the pull request, its checks, its changed files and its comments from the host, and where the merge is blocked it checks the branch rules, as `todo` does.
