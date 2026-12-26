# cedarloom merge

## `cedarloom merge on | off <owner/repo>`

Sets `merge` in the repository's section of the user config. The watcher then merges a pull request only when all of its [merge conditions](../watcher/follow-ups.md#merge) hold, among them:

- `merge` is on.
- The `merge` row of `autonomy.actions` does not ask at the pull request's risk. [`autonomy.level`](../watcher/config.md#autonomy) sets that row: at the default level, `none`, every merge [waits for you](../watcher/follow-ups.md#merges-that-wait).
- Every check is green, no sensitive path is touched, no test is weakened and the [merge grade](../watcher/follow-ups.md#merge-grade) allows it.

`merge on` says so where every merge there still waits for you, with the command that lets the watcher merge up to medium risk.

## `cedarloom merge`

In a terminal only: lists the `merge` steps of `todo` without `cl:needs-human`, or with it only because [the merge waits for you](../watcher/follow-ups.md#merges-that-wait), numbered, those that change the watcher's own code (a package the watcher loads, such as `packages/watcher` or `packages/config`, or more changed files than it read) last, and asks once which to merge: `all`, numbers (`1 3`), or `none` (an empty answer).

- Any other answer merges nothing.
- It merges them in that order, each read again first: a head or base other than the listed one, a pull request that is no longer such a step (labelled `cl:needs-human` for another reason meanwhile, say), or a failed merge stops the run, which names the steps not merged, and it exits 1.
- Each merges through the repository provider, squashed and pinned to the listed head; where the host turns auto-merge on in place of a merge, it turns it off again and stops.
- While the host still computes a merge state (`UNKNOWN`), it reads it again up to 5 times, 3 seconds apart.
- Without a terminal on stdin and stdout it refuses before it reads anything, so a plain script cannot answer for you; a wrapper that gives it a terminal (`script`) can.
- The [guard](../plugins/github.md#guard) refuses it in an agent session, plain or through a runner such as `npx`, but not through such a wrapper: that guard's limits.
