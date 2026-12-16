# Ledger

The state of a cleanup, so an interrupted or compacted run resumes without asking or writing twice. It lives in `.cedarloom/backlog/` of the clone, local only: `bl` refuses a link in its path, tracked files in it or a `.gitignore` rule that keeps it, and adds `.cedarloom/backlog/` to the file `git rev-parse --git-path info/exclude` names. The owner clears it by deleting that folder once `test -L .cedarloom` shows no link.

| File | Written by | Holds |
|---|---|---|
| `inventory.json` | a complete `bl fetch` | `repo`, `state`, `fetchedAt`, `baseline` (`commit`, `branch`), `viewerPermission` (the signed-in user's access to the repository), `complete`, `trustedOnly`, `issues` (the issue provider's fields: labels, milestone, assignees, the first 100 comments, timestamps, closing pull requests; with `trustedOnly`, an issue whose author has no write access has no title, body or comments, and a comment whose author has none no body), `failures` (pages, rate limits, truncated comments, fields the provider refused) |
| `inventory.partial.json` | a `bl fetch` that stopped early (`complete` false) | the fields of `inventory.json`; it exists only while the last fetch stopped early, and the next complete fetch removes it |
| `ledger.json` | you | see below |
| `plan.json` | you | the plan below |
| `proposals.json` | you, in an autonomous or recurring run | the proposals `bl propose` files as one plan (`apply.md`, Propose) |
| `verdicts-<model>.json` | you, one per model of a panel (`verify.md`) | `model` and `verdicts`, that model's verdicts as `ledger.json` holds them |
| `applied.json` | `bl apply` | one entry per attempted action: `plan`, `repo`, `action`, `kind`, `issue`, `result` (`done`, `skipped`, `failed`), `why`, `updatedAt` after the write, `at` |

`ledger.json` holds:

- `settings`: scope, depth, interaction, execution (`audit-only`, `plan-and-apply`, `autonomous` or `recurring`, exactly; `bl apply --apply` reads it), and `delegations` (each a category of decisions the user handed over, its limits and when).
- `coverage`: per issue number `pending`, `reviewed`, `excluded` or `blocked`, with the reason; per component path `inspected` or not.
- `verdicts`: per issue number `status` from `verify.md`, `evidence` and `confidence`.
- `graph`: the edges from `graph.md`, each `from`, `to`, `type` and evidence.
- `decisions`: per decision ID the issues, the card's recommendation, the user's answer and its rationale, and the date.
- `prior`: per edited issue the title and body before the first edit, for recovery.
- `passes`: the passes finished, and `lastRun`, the `fetchedAt` of the last finished run, which a recurring run starts from.

## Plan

```json
{ "id": "2026-12-04T0930", "repo": "owner/name", "actions": [
  { "id": "A1", "issue": 12, "kind": "edit", "updatedAt": "2026-11-30T09:00:00Z", "approved": false, "body": "...",
    "evidence": ["src/config.ts:40 loadConfig"], "confidence": "high", "risk": "low", "dependsOn": [] }
] }
```

- `id` (the plan) and each action `id`: letters, digits, dot, dash or underscore. A new plan gets a new `id`, such as the date and time. Keep an action's ID once shown to the user; a changed action gets a new ID, but refreshing only its `updatedAt` keeps the ID, so a rerun finds a note it already posted. `bl apply` refuses a plan whose IDs the log holds for another repository, issue or kind.
- `updatedAt`: the issue's `updatedAt` you planned against, from the inventory or a fresh read.
- `approved`: `true` only for an action approved under the execution mode (`apply.md`).
- By `kind`: `comment` needs `body`; `edit` needs `title`, `body` or both, as the full new text; `labels` needs `add`, `remove` or both, names without commas; `defer` needs nothing more and adds the deferred label (`cl:deferred` by default), which `cedarloom setup` creates; `milestone` needs a title or `null`; `close` needs `reason` (`completed`, `not planned`, `duplicate`), `duplicateOf` for a duplicate, and may carry `note`, the closing comment; `reopen` needs `note`, its justification; `blocked-by` needs `blocker`, an issue number of the plan's repository or `owner/repo#n` of another, and takes `unblock: true` to remove the relationship. A note is posted only once the close or reopen passes its checks, right before it.
- `evidence`, `confidence`, `risk`, `dependsOn` and other fields are for the report; `bl` ignores them.
