# cedarloom mode

## `cedarloom mode <owner | owner/repo> <off|watch|fix|build>`

Sets what the watcher does in a watched owner's repositories or in one repository, and wakes the watcher ([Work mode](../watcher/config.md#work-mode)).

- It writes the `workMode` of the owner's or the repository's `watch` entry in the user config. A repository's own mode beats its owner's.
- An owner or repository that is not watched is refused: [`cedarloom watch add`](watch.md) watches it first. Under a watched owner every repository of the owner takes a mode, and one that discovery skips, such as a fork, is watched once it has [its own entry](../watcher/config.md#watch).
