# Ledger

Return to [SKILL.md](../SKILL.md) for pass order and controls.

The ledger stores cleanup state so an interrupted or compacted run resumes without asking or writing twice. It lives in `.cedarloom/backlog/` of the clone, local only: `bl` refuses any symlink in its path or directly inside it, any tracked file under it or a `.gitignore` rule that keeps it unignored, and adds `.cedarloom/backlog/` to the file named by `git rev-parse --git-path info/exclude`. Clear it by deleting that folder only after `! test -L .cedarloom && ! test -L .cedarloom/backlog` succeeds.

| File | Written by | Holds |
|---|---|---|
| `inventory.json` | a complete `bl fetch` | `repo`, `tracker` (`gh`, `glab`, `tea`, `fj`, `az`, `acli` or `pasted`), `state`, `fetchedAt`, `baseline` (`commit`, `branch`), `viewerPermission` (when reported by the tracker), `complete`, `trustedOnly`, `issues` (normalized fields: number, optional Jira key, title, body, state, labels, milestone, assignees, comments, timestamps, closing pull requests), `failures` (pages, rate limits, truncated comments, parse errors) |
| `inventory.partial.json` | a `bl fetch` that stopped early (`complete: false`) | the same shape as `inventory.json`; exists only while the last fetch stopped early, and the next complete fetch removes it |
| `ledger.json` | you | session controls, coverage, verdicts, graph, decisions, prior issue text and completed passes |
| `plan.json` | you | the action plan validated and executed by `bl apply` |
| `verdicts-<model>.json` | you, one per model in a panel (`verify.md`) | `model` and `verdicts`, that model's verdicts keyed by issue number |
| `applied.json` | `bl apply` | one entry per attempted action: `plan`, `repo`, `action`, `kind`, `issue`, `result` (`done`, `skipped`, `failed`), `why`, `updatedAt` after the write, `at` |

`ledger.json` holds:

- `settings`: `scope`, `tracker`, `depth`, `interaction`, `execution` (`audit-only`, `plan-and-apply`, `autonomous` or `recurring`; `bl apply --apply` requires `plan-and-apply`), and `delegations` (each category of decisions the user handed over, its limits and date).
- `coverage`: per issue number `pending`, `reviewed`, `excluded` or `blocked`, with the reason; per component path `inspected` or not.
- `verdicts`: per issue number `status` from `verify.md`, `evidence` and `confidence`.
- `graph`: edges from `graph.md`, each `from`, `to`, `type` and evidence.
- `decisions`: per decision ID the issues, card recommendation, user's answer, rationale and date.
- `prior`: per edited issue the title and body before the first edit, for recovery.
- `passes`: finished passes, and `lastRun` (the `fetchedAt` of the last finished run, which a recurring run starts from).

## Plan

```json
{ "id": "2026-12-04T0930", "repo": "owner/name", "tracker": "gh", "actions": [
  { "id": "A1", "issue": 12, "kind": "edit", "updatedAt": "2026-11-30T09:00:00Z", "approved": false, "body": "...",
    "evidence": ["src/config.ts:40 loadConfig"], "confidence": "high", "risk": "low", "dependsOn": [] }
] }
```

- `id` (plan) and each action `id`: letters, digits, dot, dash or underscore. Give every new plan a new `id`. Keep an action's ID once shown to the user; give a changed action a new ID, while refreshing only `updatedAt` keeps the ID so a rerun finds a note it already posted. `bl apply` refuses a plan whose IDs already exist in `applied.json` for another repo, issue or kind.
- `tracker` (optional): `gh`, `glab`, `tea`, `fj`, `az`, `acli` or `pasted`. When omitted, inferred from `repo` (`owner/name` -> `gh`, `group/sub/project` -> `glab`, Jira `PROJ` -> `acli`) or overridden by `--tracker`.
- `updatedAt`: the issue's `updatedAt` planned against, from the inventory or a fresh read.
- `approved`: `true` only for an action approved under the execution and interaction controls (`apply.md`).
- By `kind`:
  - `comment`: needs `body`.
  - `edit`: needs `title`, `body` or both (full new text).
  - `labels`: needs `add`, `remove` or both (label names without commas).
  - `defer`: adds `label` if set, or neutral `deferred` by default.
  - `milestone`: needs a milestone title or `null`.
  - `close`: needs `reason` (`completed`, `not planned`, `duplicate`), `duplicateOf` for `duplicate`, and optional `note` (closing comment).
  - `reopen`: needs `note` (justification).
  - `blocked-by`: needs `blocker` (issue number in `repo`, `owner/repo#n`, or Jira `KEY-n`), and optional `unblock: true` to remove the relationship.
- `evidence`, `confidence`, `risk`, `dependsOn` and extra fields are for reporting; `bl` ignores them.
