# 0010: Flow as code, a fixed spine with hook points

The fixed spine and the rejection of named flows are superseded by [0013](0013-flow-templates-and-run-journal.md): flow templates, with today's spine as `builtin/implement-review`. The rest of this record holds.

## Context

CedarLoom checks every change on one path: classify, build, review, fix, gate, pull request, follow-up and merge. The review depth per risk class and the follow-up caps are code in `packages/config/src/flow.mts`. Two config keys added commands at two places of that path: one before the gate and one for a conflict follow-up. Projects and extensions ask for checks at further places, and each new place would otherwise become a key of its own.

## Decision

The path is a fixed spine, and one `flow` key of `cedarloom.json` sets what varies on it.

- **The spine.** Its steps and their order are code. No config adds, removes, skips or reorders a step.
- **The key.** `flow` holds the gates per risk class (`flow.gates`), the follow-up caps and the hook points (`flow.points`). `packages/config/src/flow.mts` holds the table of defaults and points, and the config loader checks each layer against it.
- **Hook points.** A point is `<step>.<point>`, set as `flow.points.<step>.<point>`: a list of steps, each a `run` command, a `container` command or an extension's check. There are 10:

| Point | Runs in | Fails |
|---|---|---|
| `ready.before` | the watcher, before a start | closed |
| `gate.before` | `gate.mts`, before the gate command | closed |
| `review.before` | `review.mts`, before the reviewers | open, closed at critical |
| `review.findings` | `review.mts`, after the reviewers | open, closed at critical |
| `pr.before` | `gate.mts`, after the gate passed | closed |
| `followUp.redCi` | the watcher, on a red check | open |
| `followUp.redCiFix` | the watcher, before the agent on red checks | open |
| `followUp.conflictFix` | the watcher, before the agent on a conflict in generated files only | open |
| `followUp.conflict` | the watcher, in the dev container | open |
| `merge.before` | the watcher, after the built-in merge checks | closed, with an `atNever` setting per step |

- **Add-only effects.** A step adds a hold, a finding or context. It never skips a step, approves, merges or lowers a risk class. The three points that push a commit in place of a follow-up's agent (`followUp.redCiFix`, `followUp.conflictFix`, `followUp.conflict`) leave every check and merge rule of that commit in force.
- **Tighten-only layers.** A project config adds steps and tightens gates. Only the user or local config loosens a gate or drops a step. A watcher point takes no project `run` step: a cloned repository must not choose a command the watcher runs on this machine.
- **Apart from hooks.** Flow points are not agent-host hooks and not the guard. Hooks steer one agent session; the guard refuses commands in it; a flow point runs a check of the CedarLoom path. Each keeps its own config and its own rules.
- **Wiring by need.** `gate.before`, `followUp.conflict` and `review.before` are wired first. Each other point is wired when a real check needs it.

## Consequences

- A new check needs no new config key: it is a step at a point the table names.
- A project cannot make its own review weaker than the user's floor, and an extension adds holds and findings only.
- The watcher's decisions stay in code; points feed them holds and findings.

## Rejected options

- **A free stage graph.** Stages a config could add, drop and connect, as CedarLoom/cedarloom#573 weighed. It makes every change's path a matter of config, so no review floor holds, and the watcher could no longer tell what a step means.
- **Named flows.** Several flows to pick per task, before a second flow is needed. The risk classes already pick the depth.
- **Points inside the model's own work.** Hooks between a session's tool calls or inside its build. The agent hosts already offer hooks there, and a CedarLoom point would duplicate them per agent.
