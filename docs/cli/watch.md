# cedarloom watch

## `cedarloom watch add <owner> [--dry-run] [--mode <mode>] [--labels] [--json]`

Watches every repository of a user or organization on the repository host (the `workMode` of its entry in `owners`): an entry without a [work mode](mode.md) gets `maintain`, any other keeps its own.

- `--dry-run` writes nothing and takes neither `--mode` nor `--labels`. It lists the repositories watching the owner would watch, and those it would leave out with why: `fork`, `archived`, `no-push` (no push right), or `removed` (`watch remove` left it alone). With `--json` it prints `{"owner", "watches": ["owner/repo"], "leftOut": [{"repo", "reason"}]}`.

## `cedarloom watch add <owner/repo | address> [<path>] [--mode <mode>] [--labels] [--json]`

Watches a repository, in its entry in `repos`. It first checks that the repository exists on the host and that your login sees it.

- A git address, such as `https://github.com/owner/repo` or `git@github.com:owner/repo.git`, names it too, on the host of your repository provider.
- `<path>` is the folder of your clone. Without one the watcher works in a clone of its own.
- It takes `watched` out of the entry and leaves its [work mode](mode.md) as it is. Without a path and a watched owner, an entry without a work mode gets `maintain`.

Two options of both forms:

- `--mode <off|maintain|active>` sets the [work mode](mode.md) in the entry, in place of the one it would keep or get.
- `--labels` then creates the CedarLoom labels the repository lacks, or each repository of the owner that comes in. A label that cannot be created exits 1; the entry stays written. It takes no `--json`.

Both forms of `watch add` print the [work mode](mode.md) the owner or repository starts in and, unless it is `active`, the command that lets the watcher build there: `cedarloom mode <owner | owner/repo> active`. With `--json` they print `{"target", "workMode"}` instead.

## `cedarloom watch plan <owner | owner/repo | address>` and `cedarloom watch plan --folder <path>`

Prints what `watch add` would bring in, and writes nothing. An address, or the `origin` of a folder, must be on the host of your repository provider. It names the owner or repository (of a folder, by its `origin`; the folder must be the top folder of a Git repository), whether it is watched already, the repositories that come in, which of them keep a work mode of their own, and those left out (archived, a fork, no write access, or left alone by `"watched": false`), and the labels missing. `--json` prints `{"target", "path", "watched", "workMode", "repos", "leftOut": [{"repo", "why"}], "ownModes": [{"repo", "workMode"}], "labels": [{"repo", "names"}], "unread"}`; `unread` holds the repositories of an owner whose labels could not be read.

## `cedarloom watch remove <owner | owner/repo> [--json]`

Stops watching an owner with its repositories' entries, or a repository: its entry goes, or, when its owner is watched, gets `"watched": false`, which [leaves it alone](../watcher/config.md#which-repositories), and keeps its other keys.

- It refuses with exit 1 and writes nothing where the owner or repository is not watched. For a repository of a watched owner that the user config does not name, it asks the watcher's last poll, else the host, whether the watcher finds it there.
- `--json` prints `{"removed": [{"key", "value"}]}`: each `owners` and `repos` entry it changed, with its value before, `null` where there was none. `cedarloom config set <key> '<value as JSON>'` puts each back.

## `cedarloom watch restore <owner | owner/repo>`

Puts back what the last `watch remove` of it took out: each entry it changed, with all its settings. A repository of the owner that is watched again keeps its newer entry. Without one, or where the owner or repository is watched again, it exits 1 and writes nothing.

## `cedarloom watch list [--json]`

Prints the repositories the watcher polls, sorted by name: those whose own entry watches them, and each watched owner's repositories as the watcher lists them (its own, not archived or forks, that you can push to), those whose entry sets `watched` `false` left out.

- Each line names its [work mode](mode.md) and what the watcher merges there by itself (`merges`, from the user config and the `cedarloom.json` of the default branch, as `todo` reads it).
- It takes the `cedarloom.json` of each repository's default branch from the watcher's [stored answers](../watcher/index.md#stored-answers), else reads it, the reads at once, and resolves all of them in one config loader process.
- A repository in work mode `off` merges nothing (`merges` `none`).
- A repository the host does not find (deleted, moved, or one your login cannot see) and an archived one get a line of their own, with what is wrong and `cedarloom watch remove <owner/repo>`; in `--json` their entry has `problem`, `missing` or `archived`, and `merges` `none`.
- An owner whose repositories cannot be listed prints a warning and exits 1 with the rest; a `cedarloom.json` that cannot be read ends it with exit 1, but that of a repository the host does not find.
- `--json` prints `{"repos": [...], "owners": [...], "pages": {...}, "reads": [...]}`: `owners` holds each watched owner with its mode (`owner`, `workMode`); `pages` holds the web addresses of each repository and outside tracker, as the watcher script's [`pages`](../watcher/index.md) names them; then when each repository's data was read, and each repository with its `repo` (`owner/repo`), `workMode`, `modeFrom` (`own`, its own entry's mode; `owner`, its owner's; `default`, neither sets one), `wouldStart` (how many ready tickets would start if it were `active`: those no label and no open blocker holds at the watcher's last read of its ready issues, `null` where it has read none, or not the blockers of a ticket no label holds; the list asks the host nothing for it), `merges` (`none`, `low`, `medium`, `high` or `full`, the highest risk that merges by itself), `clone`, the absolute path of the folder the watcher works in there (the entry's `path`, else its own clone, made or not), `problem` for a missing or archived one, and `cloned`, true when the watcher would work there: the folder is the top folder of a Git working tree whose `origin` names the repository and whose config the watcher's hook-free git accepts, as the plugin's watcher script names them.
