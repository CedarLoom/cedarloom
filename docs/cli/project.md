# cedarloom project

## `cedarloom project <owner/repo> [--json]`

Prints the settings of one watched repository, as the watcher reads them with the `cedarloom.json` of its default branch, each with the config layer it comes from (`default`, `user`, `owner`, `local` or `project`): `workMode`, `merge`, `priority`, `needsHuman`, `session`, `maxWorkers`, `maxOpenPullRequests`, `areas`, `flow.default` and `flow.select`.

- `maxWorkers` and `maxOpenPullRequests` are the repository's own limits, those of its priority where nothing sets one.
- `--json` prints `{"repo", "settings": {"<name>": {"value", "layer", "key"}}}`: `key` is the path in the user config that sets the value for this repository alone; a top-level `needsHuman` overrides every repository's, so where one is set its key is the top-level one.
- A repository that is not watched ends it with exit 1.

## `cedarloom project [--json]`

Prints what GitHub holds of each watched repository: its default branch's checks, open issues, latest release, the commits since and when its latest pull request merged into the default branch. A repository of another repository provider is left out.

- It takes the watcher's [stored answers](../watcher/index.md#stored-answers), else reads GitHub, one query for each repository without one.
- `--json` prints `{"projects": [...], "reads": [...]}`: each project with `repo`, `openIssues`, `release` (`tag`, `published` and `url`), `unreleased`, `defaultBranch`, `checks` and `latestMerged` (`number`, `title`, `author`, `merged` and `url`), `null` where it has none, and when each repository's data was read.
- A repository that cannot be read prints a warning and exits 1 with the rest.
