# 0004: GitHub is the work queue, and one worker builds each ready issue

What the watcher starts per ready issue is amended by [0013](0013-flow-templates-and-run-journal.md): a flow run, whose steps start their workers. The watcher writes each step's brief in code, and `instructions/worker.md` holds only the rules that end it. The rest of this record holds.

## Context

CedarLoom builds the issues you mark ready without a session of yours. That needs a queue of work, a way to start one worker per item and a way to track each worker until its pull request merges.

A model session per repository could do this: read each issue, fill the worker brief, start the workers through the session provider and read their status about every 5 minutes ([From issue to merge](../architecture.md#from-issue-to-merge)). Each of these steps has a fixed outcome. Such a session starts on the Claude candidates alone, and its workers join `jobs.json` only at its end, so their usage counts on no agent while it runs ([Worker cap](../watcher/start-order.md#worker-cap)).

## Decision

- **Queue.** GitHub issues are the work queue. An issue joins it with the ready label (`cl:ready-for-agent` by default), takes a priority with `cl:p<n>` and waits for another issue through GitHub's blocked-by relationship. The watcher's pick rules decide which issue starts ([Ready issues](../watcher/start-order.md#ready-issues)). Your local queue, `queue.json`, only moves issues ahead in the [start order](../watcher/start-order.md#start-order).
- **One worker per issue.** The watcher starts one build worker per ready issue, in code, after its stall check. It reads the issue's trusted text, writes the brief from `instructions/worker.md`, starts the worker through the session provider and tracks it in `jobs.json`, as it does for follow-up workers. The worker builds, reviews and opens one pull request that closes its issue.
- **No orchestrating session.** No model session starts or tracks workers.

## Consequences

- No session spends tokens on starting and tracking workers. These steps run as tested code.
- The watcher records each worker's agent, so the worker's usage counts on that agent, and a build worker can start on any agent the build role names.
- One issue maps to one worker, one branch and one pull request. A failed worker holds up only its own issue, and the follow-up limits apply per pull request.
- Nothing between the label and the worker refines an issue: the issue must hold everything the worker needs ([0007](0007-specs-checked-once-when-written.md)).

## Rejected options

- **A model session per repository that starts and tracks workers.** It spends tokens on steps with fixed outcomes, starts on Claude alone and hides its workers' agents from the usage check.
- **A queue of CedarLoom's own, in a file or a service.** It would copy what labels and issue dependencies already hold, and the two copies could drift. A service is against [0001](0001-plugin-and-cli-only.md).
- **One worker for several issues.** One failure or review finding would hold up every issue of the batch, and one pull request would close several issues at once.
