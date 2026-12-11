# 0004: GitHub is the work queue, and one worker builds each ready issue

## Context

CedarLoom builds the issues you mark ready without a session of yours. That needs a queue of work, a way to start one worker per item and a way to track each worker until its pull request merges.

The watcher starts one coordinator per repository: a model session of the `coordinate` skill. The coordinator reads each issue through `pipeline/issue.mts`, fills the worker brief, starts the workers through the runtime adapter and reads their status about every 5 minutes ([From issue to merge](../architecture.md#from-issue-to-merge)). Each of these steps has a fixed outcome. A coordinator starts on the Claude candidates alone, and its workers join `jobs.json` only at its end, so their usage counts on no host while it runs ([Worker cap](../watcher.md#what-it-does)).

## Decision

- **Queue.** GitHub issues are the work queue. An issue joins it with the `cl:ready` label, takes a priority with `cl:p<n>` and waits for another issue through GitHub's blocked-by relationship. The watcher's pick rules decide which issue starts ([Ready issues](../watcher.md#ready-issues)). Your local queue, `queue.json`, only moves issues ahead in the [start order](../watcher.md#start-order).
- **One worker per issue.** The watcher starts one build worker per ready issue, in code, after its stall check. It reads the issue's trusted text, writes the brief from `instructions/worker.md`, starts the worker through the runtime adapter and tracks it in `jobs.json`, as it does for follow-up workers. The worker builds, reviews and opens one pull request that closes its issue.
- **No coordinators.** No model session starts or tracks workers.

## Consequences

- No session spends tokens on starting and tracking workers. These steps run as tested code.
- The watcher records each worker's host, so the worker's usage counts on that host, and a build worker can start on any host the build role names.
- One issue maps to one worker, one branch and one pull request. A failed worker holds up only its own issue, and the follow-up limits apply per pull request.
- Nothing between the label and the worker refines an issue: the issue must hold everything the worker needs ([0007](0007-specs-checked-once-when-written.md)).
- The coordinator's parts leave the plugin: the `coordinate` skill, its brief folder and the watcher's coordinator start.

## Rejected options

- **A coordinator session per repository.** It spends tokens on steps with fixed outcomes, starts on Claude alone and hides its workers' hosts from the usage check.
- **A queue of CedarLoom's own, in a file or a service.** It would copy what labels and issue dependencies already hold, and the two copies could drift. A service is against [0001](0001-plugin-and-cli-only.md).
- **One worker for several issues.** One failure or review finding would hold up every issue of the batch, and one pull request would close several issues at once.
