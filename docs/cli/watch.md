# cedarloom watch

## `cedarloom watch add <owner>`

Watches every repository of a user or organization on the repository host (`watch.owners`), lifting its [work mode](mode.md) `off`; its repositories' entries in `watch.repos` move under it.

## `cedarloom watch add <owner/repo> [<path>]`

Watches a repository: with the path of its clone, in its entry under its owner when the owner is watched, else in `watch.repos`.

- It lifts the entry's [work mode](mode.md) `off`; under an owner of work mode `off` an entry without another mode gets `fix`.

Both forms of `watch add` print the [work mode](mode.md) the owner or repository starts in and, unless it is `build`, the command that lets the watcher build there: `cedarloom mode <owner | owner/repo> build`.

## `cedarloom watch remove <owner | owner/repo>`

Stops watching an owner with its repositories' entries, or a repository: its entry goes, or, when its owner is watched, gets the work mode `off` and keeps its other keys.

- It refuses with exit 1 and writes nothing where the owner or repository is not watched. For a repository of a watched owner that the user config does not name, it asks the watcher's last poll, else the host, whether the watcher finds it there.

## `cedarloom watch list [--json]`

Prints the repositories the watcher polls, sorted by name: those with a watch entry, and each watched owner's repositories as the watcher lists them (its own, not archived or forks, that you can push to), those of work mode `off` left out.

- Each line names its [work mode](mode.md) and what the watcher merges there by itself (`merges`, from the user config and the `cedarloom.json` of the default branch, as `todo` reads it).
- It takes the `cedarloom.json` of each repository's default branch from the watcher's [stored answers](../watcher/index.md#stored-answers), else reads it, the reads at once, and resolves all of them in one config loader process.
- An owner whose repositories cannot be listed prints a warning and exits 1 with the rest; a `cedarloom.json` that cannot be read ends it with exit 1.
- `--json` prints `{"repos": [...], "pages": {...}, "reads": [...]}`: `pages` holds the web addresses of each repository and outside tracker, as the watcher script's [`pages`](../watcher/index.md) names them; then when each repository's data was read, and each repository with its `repo` (`owner/repo`), `workMode`, `merges` (`none`, `low`, `medium`, `high` or `full`, the highest risk that merges by itself), `clone`, the absolute path of the folder the watcher works in there (the entry's `path`, else its own clone, made or not), and `cloned`, true when the watcher would work there: the folder is the top folder of a Git working tree whose `origin` names the repository and whose config the watcher's hook-free git accepts, as the plugin's watcher script names them.
