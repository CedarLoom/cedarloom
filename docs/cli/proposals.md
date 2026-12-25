# cedarloom proposals

## `cedarloom proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json]`

Lists local proposals stored in `$XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl` (open proposals by default).

- Filter by `--status`, `--repo` or `--origin` (`backlog`, `kaizen`).
- A proposal that recurs after one dismissed as `fixed` or `wrong` names that proposal's id in `recurrenceOf`.
- `--json` prints `{"proposals": [...]}`.

## `cedarloom proposals file <id> [--json]`

Files an open local proposal as an issue through its repository's configured issue provider and appends a `proposal.filed` event to `proposals.jsonl`.

- A pull request for the issue of a `kaizen` proposal never merges by itself: the watcher holds it for you ([Merge grade](../watcher/follow-ups.md#merge-grade)). It matches the issue by repository name and number: where no number can be read from the new issue's URL, a warning on stderr says that nothing holds it, and a repository renamed after the filing no longer matches.
- The stored text is checked as the body of [`cedarloom issue new`](issue.md): on GitLab, by the guard's [quick-action rules](../plugins/github.md#gitlab). A refused proposal files nothing, stays open and exits 1.
- Refuses unknown, dismissed or already filed proposals and exits 1.

## `cedarloom proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json]`

Dismisses an open local proposal and appends a `proposal.dismissed` event with its `type` to `proposals.jsonl`.

- `--type wontfix`, the default, keeps its fingerprint suppressed across future `backlog propose`, kaizen runs. A dismissal written without a type counts as `wontfix`.
- `--type fixed` (the problem was fixed) or `--type wrong` (its analysis was wrong) lets the next proposal of the same fingerprint open again, with an id of its own and `recurrenceOf` naming the dismissed proposal's id.
- `--json` prints `{"id", "status": "dismissed", "type", ...}`.
- Refuses unknown, filed or already dismissed proposals and exits 1.

## `cedarloom proposals restore <id> [--json]`

Opens a dismissed local proposal again and appends a `proposal.undismissed` event to `proposals.jsonl`; its fingerprint is no longer suppressed.

- `--json` prints `{"id", "status": "open", ...}`.
- Refuses unknown, open or filed proposals, and one a later proposal of the same problem replaced, and exits 1.
