# cedarloom mode

## `cedarloom mode <owner | owner/repo> <off|maintain|active>`

Sets what the watcher does in a watched owner's repositories or in one repository, and wakes the watcher ([Work mode](../watcher/config.md#work-mode)).

- It writes the `workMode` of the owner's or the repository's `repos` entry in the user config. A repository's own mode beats its owner's.
- An owner or repository that is not watched is refused: [`cedarloom watch add`](watch.md) watches it first. So is a repository of a watched owner that [discovery](../watcher/config.md#which-repositories) skips, such as a fork, until it has its own entry.

## `cedarloom mode <owner/repo> follow`

Takes the repository's own `workMode` out of its `repos` entry, so its owner's holds again, or the default `maintain` where its owner sets none.

- The entry keeps its other keys, and goes where none is left.
- A repository that only its `workMode` has the watcher poll, such as a fork of a watched owner, is refused: [`cedarloom watch remove`](watch.md) stops watching it.

## `cedarloom mode <owner> <off|maintain|active> --follow <owner/repo>`

Sets the owner's mode and takes the own mode of each repository named with `--follow` (given once per repository) out, in one write.

- Each named repository is one of the owner's and watched, else nothing is written.
- Repositories not named keep their own mode.


## The app's API

`POST /api/watcher/mode` takes `{"repo", "workMode"}`, where `follow` takes the repository's own mode out, or `{"owner", "workMode", "follow", "own"}`: the owner's mode, the repositories that then follow it (`follow`) and those that get a mode of their own (`own`, each `{"repo", "workMode"}`), both lists optional. The own modes are written first, one by one, then the owner's mode with the followers in one write.

It answers with `output` and `before`, the body that brings back what was set before: post `before` to the same route to undo the change. `before` is `null` where the watched repositories could not be read.

`GET /api/watcher/repos` gives each repository's `modeFrom` and `wouldStart`, and the watched `owners` with their modes, as [`cedarloom watch list --json`](watch.md) prints them.
