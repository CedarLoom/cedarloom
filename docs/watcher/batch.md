# Watcher: batches

This page states how the [watcher](index.md) builds related ready issues together as one flow run and one pull request, and what you set and read about it. It is off by default.

## What a batch is

With `flow.batch.enabled` on, the watcher groups the ready issues that would start but for their open blockers and the room, and starts each group as one [flow run](index.md#flow-runs) on the branch of its first issue. The run builds all of the group's issues as one change and opens one pull request whose body holds a closing line for each issue and each issue's Done when items, one row per item. The pull request then follows the normal path: the watcher watches its checks and reviews, fixes what fails and merges it where your [level of autonomy](config.md#autonomy) lets it ([Follow-ups and merges](follow-ups.md)). Each issue of the batch gets `cl:session` and loses its ready label when the run starts, as a ready issue does, and the pull request closes each on merge.

An issue starts alone, never in a batch, where it is:

- critical (its [risk label](start-order.md#risk-label)),
- a part of a stack ([Stacked pull requests](stacks.md)),
- without a risk label, or with the refine label in a flow that refines it ([Triage and refine](start-order.md#triage-and-refine)): its own run does that first and gives it back, and the next ready read can batch it,
- without the ready form ([Ready check](start-order.md#ready-issues)), where the batch's flow has no triage step,
- in your queue ([Queue](start-order.md#queue)),
- a retry of a failed start, or has a model override (a label or `cedarloom model set`),
- held, claimed or blocked by an issue outside its batch.

## Grouping

Grouping makes no model call. It takes the startable issues in the [start order](start-order.md) and puts each in the first batch it fits, by the first of these that names it:

1. A group you started by hand (`cedarloom batch start`), or the issues of a [plan](../plugins/questions.md#plan-issues) you accepted whose items name a risk class and have the [ready form](start-order.md#ready-issues).
2. A label `cl:batch:<name>`: issues with the same name group (the lowest name alphabetically where an issue has several).
3. A milestone: issues in the same milestone group.
4. The area its text names: each file path the issue names, which exists in the default branch, falls in a configured watch area, else in its first two folders; an `area:<name>` or `area/<name>` label counts as an area too. Issues that share an area group.

An issue joins a batch only while the batch holds fewer than `issues` issues and, with it, names at most `softFiles` files (the files the issue texts name, counted once). An issue with a blocker joins only where every blocker is in the same batch, placed before it; one whose blocker is in another batch, outside the ready issues or in another repository starts alone, or waits for its blocker as it does without batches. A group of one is no batch. A batch runs at the highest risk class of its issues and follows the flow `flow.batch.flow` names for that class.

A batch starts as its first issue does: it takes that issue's turn in the start order and one worker slot, and the files of all its issues count in the area limits. Its other issues wait with it, with the reason `batched with #<first>`.

At its start the watcher reads each issue again. One no longer open, ready, unclaimed or of trusted text ([Trusted text](follow-ups.md#trusted-text)), one now critical, or one held by the owner's `ready.before` steps stays out and starts alone later, and so does each issue that waits for it as a blocker; the others run as a batch where two or more remain. A batch's first issue held for a reason of its own (a `ready.before` step, a size with no runnable candidate, a missing flow template) starts alone from then on, and the other issues group without it.

## The run

The run's brief names every issue and holds each issue's trusted thread. The build runs at the largest Size of its issues (`S` only where all name `S`). A script step with the `issue-body` context, as the ready check, runs on the whole text of each issue in turn and stops at the first issue it does not pass, which its reason names; one with the `issue` context reads the first issue only, but the stale check reads each issue. The pull request's text is checked against the Done when items of all issues together, one row each. A diff of more than `hardFiles` files opens no pull request: the step fails, and the run ends failed.

A flow that is a chain (`builtin/full`: shape, then build) carries the batch to its next run: the run that follows the first issue's shape builds the batch's other issues too, each read again first; one closed, taken, held, critical or [blocked](start-order.md#ready-issues) by an issue that run does not build stays out. A batch issue that no next run takes (the shape split the first issue into other issues, say) goes to you with `cl:needs-human`.

A run that ends other than done or merged gives every issue of the batch to you, with `cl:needs-human` and a comment naming the run, as it does a single issue ([Flow runs](index.md#flow-runs)). A batch run takes no retry. Where the flow's ready check refuses some of the issues, only those go to you, each with what the check found: the others keep their ready label and start again without them, alone or in another batch. So it is where a [stale check](../plugins/github.md#stale-work) finds the work of some issues done or taken elsewhere before the run opened its pull request: the run ends `stopped`, what it built stays on its [kept branch](index.md#commits-of-a-failed-run), and the others start again from the default branch. Where the run's branch is on `origin` already, every issue goes to you.

## Config

`flow.batch` is set in the user config, an owner entry or a local `repos` entry, each field from the last layer that sets it. A project `cedarloom.json` may not set it. `cedarloom config` prints it with each field's layer.

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | `true` groups ready issues into batches. |
| `flow` | the flow of the trigger `implement` | The flow template or chain id a batch follows: one id for each class, or `{ "low": "...", "medium": "...", "high": "..." }`. A class that names none follows the flow set on the trigger `implement`, else the first [`flow.select`](config.md#flowselect) rule of your own configs that asks for nothing but the class and names no `step`, else `flow.default`. A critical issue never batches. |
| `issues` | 5 | The most issues in one batch, 2 to 20. |
| `softFiles` | 80 | The files the issue texts of a batch name together before it takes no more issues, 1 to 1000; never more than `hardFiles`. |
| `hardFiles` | 100 | The most files a batch's diff may change, 1 to 1000. |

## Reading and starting by hand

- `cedarloom batch [--json]` lists the batches planned at the last ready read of each repository, with their issues, class, flow, why they group and the files they name, and the groups you started by hand.
- `cedarloom batch start <issue> <issue>...` groups two or more issues of one repository for the watcher to build as one batch, whatever their areas, milestones or the `issues` and `softFiles` limits. The issues must be ready, and `flow.batch.enabled` on for the repository. It wakes the watcher.
- `cedarloom batch drop <issue>` ends the group started by hand that holds the issue. A run that starts takes its issues out of the group; a group with fewer than two issues left ends. A group builds as soon as two of its issues are ready.
