# cedarloom backlog

## `cedarloom backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]`

Fetches every issue of the repository in scope through its configured issue provider (`packages/watcher/src/backlog.mts`) into `.cedarloom/backlog/inventory.json` (or `inventory.partial.json` when a fetch stops early).

- `--state` filters by `open` (default), `closed` or `all`.
- `--trusted-only` keeps an issue's title and body, and a comment, only when its author and every account that edited it count ([Trusted text](../watcher/follow-ups.md#trusted-text)). An issue whose text does not count keeps none of its comments.
- Stops without a retry on a rate limit and exits 1 when the fetch is incomplete.

## `cedarloom backlog apply --plan <file> [--apply]`

Previews the approved actions of a backlog plan without writing, or applies them through the repository's configured issue provider when `--apply` is given and `.cedarloom/backlog/ledger.json` sets `settings.execution` to `plan-and-apply`.

- Records each applied action in `.cedarloom/backlog/applied.json`, skips actions whose issue changed since the plan, and exits 1 on a refused ledger or any skipped, failed or remaining action.
- In a session the guard judges each approved action of the plan as the issue call it makes ([GitHub](../plugins/github.md#removals-need-your-consent)): `approved` in the plan is no consent to a removal, a body edit or an owner's label. On GitLab it also checks each comment, note and body for [quick actions](../plugins/github.md#gitlab).

## `cedarloom backlog propose <file> [--dry-run]`

Validates a backlog proposals file and records `proposal.created` events (`origin: "backlog"`, deterministic fingerprint) directly in `$XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl`, creating zero tracker issues.

- Skips proposals whose fingerprint is already open, filed or dismissed as `wontfix`; one dismissed as `fixed` or `wrong` is recorded again with `recurrenceOf`.
- `--dry-run` prints what would be added or skipped without writing `proposals.jsonl`.
