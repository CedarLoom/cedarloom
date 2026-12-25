# cedarloom project

## `cedarloom project <owner/repo> [--json]`

Prints the settings of one watched repository, as the watcher reads them with the `cedarloom.json` of its default branch, each with the config layer it comes from (`default`, `user`, `owner`, `local` or `project`): `workMode`, `merge`, `priority`, `needsHuman`, `session`, `maxWorkers`, `maxOpenPullRequests`, `areas`, `flow.default` and `flow.select`.

- `maxWorkers` and `maxOpenPullRequests` are the repository's own limits. Where nothing sets one, `maxWorkers` is `auto`, the host's worker cap decides, and `maxOpenPullRequests` is the host's.
- `--json` prints `{"repo", "settings": {"<name>": {"value", "layer", "key"}}}`: `key` is the path in the user config that sets the value for this repository alone; a top-level `needsHuman` overrides every repository's, so where one is set its key is the top-level one.
- A repository that is not watched ends it with exit 1.

## `cedarloom project [--json]`

Prints what GitHub holds of each watched repository: its default branch's checks, latest release and the commits since. A repository of another repository provider is left out.

- It takes the watcher's [stored answers](../watcher/index.md#stored-answers), else reads GitHub, one query for each repository without one.
- `--json` prints `{"projects": [...], "reads": [...]}`: each project with `repo`, `release` (`tag`, `published` and `url`), `unreleased`, `defaultBranch` and `checks`, `null` where it has none (`unreleased` also where the release's tag is not among the 10 newest), and when each repository's data was read.
- A repository that cannot be read prints a warning and exits 1 with the rest.
