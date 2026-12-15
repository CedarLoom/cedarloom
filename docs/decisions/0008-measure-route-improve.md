# 0008: Measure, route and improve

## Context

Every task runs through harness layers: the working rules, the protected hooks, the workflow, reviews and checks ([Risk classes and flows](../workflow.md)). Each layer costs tokens on every task it touches. Records 0001 to 0007 say how CedarLoom works today, but none says what a layer must prove to stay.

Without such a rule, layers only grow. A layer added for one failure stays after the failure is gone, and nothing shows its cost.

The numbers exist in parts. The watcher's task records hold tokens per agent and model for each worker ([Task records](../monitor.md#task-records)). The [bench](../plugins/bench.md#bench) replays merged tasks of a repository in configurations with and without layers. Record 0007 removed a spec check once its cost, about a tenth of output tokens, showed ([0007](0007-specs-checked-once-when-written.md)).

## Decision

- **One definition.** `cedarloom.json` defines the factory: its features, model roles, reviewers and checks. A change to how work runs is a change to that file.
- **Every job records its cost.** Each job, whether worker, reviewer or follow-up, records its tokens per agent and model in its task record.
- **One measure.** The measure is tokens per solved task: the input, output and cache-write tokens of all tasks, divided by the number of tasks solved. A task is solved when its pull request merges, or on the bench when its checks pass.
- **The bench decides.** A bench on the project's own merged issues picks models and harness layers. A layer stays only when its configuration solves at least as many tasks at no more tokens per solved task than the configuration without it, or solves more.
- **The kaizen skill proposes.** A kaizen skill reads the task records and bench results and proposes changes to `cedarloom.json` as a pull request. You review and merge it; the skill changes nothing on its own.

## Consequences

- A new layer, model or role ships with a bench result against the configuration without it.
- An existing layer that fails the bench rule is removed, by the clean-slate rule of `AGENTS.md`.
- A job whose tokens are not known is left out of the measure, so each agent reader must report tokens.
- Bench runs cost tokens on your own credential, outside CI.
- The measure covers tasks like the merged ones. A layer for a rare failure needs bench tasks that show that failure.

## Rejected options

- **A hosted service or a dashboard.** CedarLoom runs no server or app ([0001](0001-plugin-and-cli-only.md)), and the numbers stay on your machine. Rejected for now.
- **Public benchmarks.** Their tasks differ from the project's own issues, so they do not show what a layer does here.
- **Pass rate alone.** It ignores cost, so every layer that helps once would stay.
- **Tokens per task.** It rewards a run that gives up early. Only solved tasks count.
- **A kaizen skill that applies its changes.** A change to `cedarloom.json` changes how every later task runs, so it goes through a reviewed pull request.
