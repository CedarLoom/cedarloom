# cedarloom tickets

## `cedarloom tickets [<owner/repo>] [--state <state>]... [--json]`

Lists every open ticket of the repository, or of every watched one without a name, by priority, each in one state with why: `working`, `ready`, `refine`, `unmarked`, `owner` or `deferred` ([Where each ticket stands](../watcher/start-order.md#where-each-ticket-stands)). The tickets of an outside tracker whose issues build in the repository (`providers.issueMap`) are listed with it. It calls no model and changes nothing.

- `--state` keeps the tickets in that state; give it again for more states. `--state refine` lists the tickets to refine, with what each lacks.
- The lowest `cl:p<number>` goes first, and a ticket without one counts as `cl:p2`, as in the [start order](../watcher/start-order.md#start-order).
- `--json` prints `{ "tickets" }`, each with `repo` (an outside tracker's key for its tickets), `number`, `title`, `url`, `priority` (its label, `null` without one), `risk` (the class of its risk label, `null` without one), `held` (it has the deferred label, whatever its state), `state` and `reasons`, a list of sentences, empty for a ready ticket nothing blocks.
- It reads the newest 1000 open tickets and the newest 1000 open pull requests of each repository, with one more call per ready ticket and, on a provider other than GitHub, whose list of pull requests does not name the issues each closes, per open pull request. It reads four GitHub repositories at once.
- A repository it cannot read prints a warning, the rest is still listed, and the command exits 1. Where it can read none, it prints no list.
