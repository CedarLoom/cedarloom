# cedarloom merge

## `cedarloom merge on | off <owner/repo>`

Sets what [merges by itself](../watcher/config.md#autonomy) in a watched repository: the `merge` row of `autonomy.actions` in its `watch` entry of the user config. Then it prints what merges there now: nothing, low risk, up to medium risk, up to high risk or everything.

- `on` leaves a row that already lets something merge. Else it takes the row of the repository's level, or up to medium risk where that level merges nothing.
- `off` lets nothing merge there, whatever the level.
- The repository's `cedarloom.json` only makes the row stricter: `on` says so where it asks for every merge.
- For another row, set the level or the row with [`cedarloom config set`](config.md), or choose it in the app under **Merges by itself**.

The watcher then merges a pull request only when all of its [merge conditions](../watcher/follow-ups.md#merge) hold, among them: the row lets a merge at its risk run, every check is green, no sensitive path is touched, no test is weakened and the [merge grade](../watcher/follow-ups.md#merge-grade) allows it.

## `cedarloom merge keep [--scope project]`

A config with the key `merge` is refused, as the `merge` row alone decides, and the message names this command. It takes the key out of the user config, or with `--scope project` out of the `cedarloom.json` of the repository you are in, and sets the rows that leave what merges as it was, with merging on and with it off:

- Where merging was on, the row stays the level's.
- Where it was off, for all, an owner or one repository, the row there lets nothing merge.
- A repository that is not watched has no row to set: a warning names each one that had it off.
- It keeps the file before the change beside it, and writes nothing where no key is left.

## `cedarloom merge`

In a terminal only: lists the `merge` steps of `todo` without `cl:needs-human`, or with it only because [the merge waits for you](../watcher/follow-ups.md#merges-that-wait), numbered, those that change the watcher's own code (a package the watcher loads, such as `packages/watcher` or `packages/config`, or more changed files than it read) last, and asks once which to merge: `all`, numbers (`1 3`), or `none` (an empty answer).

- Where [`whoseWork`](../watcher/config.md#several-watchers-on-one-repository) is `mine` or `mine-and-shared`, it offers only your own pull requests, those your GitHub App opened too.
- Any other answer merges nothing.
- It merges them in that order, each read again first: a head or base other than the listed one, a pull request that is no longer such a step (labelled `cl:needs-human` for another reason meanwhile, say), or a failed merge stops the run, which names the steps not merged, and it exits 1.
- Each merges through the repository provider, squashed and pinned to the listed head; where the host turns auto-merge on in place of a merge, it turns it off again and stops.
- While the host still computes a merge state (`UNKNOWN`), it reads it again up to 5 times, 3 seconds apart.
- Without a terminal on stdin and stdout it refuses before it reads anything, so a plain script cannot answer for you; a wrapper that gives it a terminal (`script`) can.
- The [guard](../plugins/github.md#guard) refuses it in an agent session, plain or through a runner such as `npx`, but not through such a wrapper: that guard's limits.
