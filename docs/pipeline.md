# Pipeline

The pipeline runs one issue through fixed steps, one script per step, in code. Each run has its own job folder, and each step ends with one outcome from a closed list. Nothing starts the pipeline yet.

## The runner

`node plugins/cedarloom/pipeline/run.mts <job folder>` runs the steps in order: `issue`, then `worktree`. It starts each step as `node plugins/cedarloom/pipeline/<step>.mts <job folder>`, reads the outcome the step prints and goes on while the outcome is `done`. A step that runs longer than 10 minutes is ended. It prints the run's outcome as JSON and exits 0 when every step is done, else 1.

The runner resumes a job: it skips each step up to the last finished one in `job.json`. A step that runs again reads the actual state, such as the branch and its head, and does only what is missing.

## The job folder

The caller creates the job folder and its `job.json`. A step reads `job.json` and writes only inside its own job folder, so two jobs never share a file.

| File | Written by | Holds |
| --- | --- | --- |
| `job.json` | the caller, then the runner | `repo` (`owner/name`), `issue` (its number), `clone` (the absolute path of the repository's clone) and `step`, the last finished step |
| `steps.jsonl` | the runner | one line per step run: `step`, `kind`, `reason` where the outcome has one, `at` (start time) and `seconds` |
| `<step>.log` | the runner | the step's last 60 log lines: its stderr, and its stdout when that is no outcome |
| `issue.json` | `issue` | the issue as one trusted value |
| `worktree/` | `worktree` | the job's worktree of the clone |

A file name in the job folder starts with a lower-case letter, holds only lower-case letters, digits and hyphens, and ends in `.json`, `.jsonl` or `.log` (`pipeline/job.mts`).

## Outcomes

A step prints one JSON object on stdout. `pipeline/outcome.mts` defines the kinds as one union, and the runner's switch handles each; a kind without a case fails the type check.

| Kind | Fields | The runner |
| --- | --- | --- |
| `done` | none | records the step in `job.json` and runs the next step |
| `refused` | `reason` | ends the run; nothing more starts for the issue |
| `needs-owner` | `reason` | ends the run for the owner |

Output that is not one such object, or a step that exits non-zero, gives `needs-owner`. Its reason names the step's log, which holds the last 60 lines.

## Network errors

A `gh` or `git` call that reaches the network retries a transient error up to 3 times, 2, 4 and 8 seconds apart (`pipeline/network.mts`). Transient errors are a lost or refused connection, a timeout and an HTTP 500, 502, 503 or 504. A rate limit or an authentication error is no transient error. No retry starts a session.

## Steps

| Step | Reads | Does | Outcomes |
| --- | --- | --- | --- |
| `issue` | `job.json` | reads the issue through `pipeline/issue.mts`, which decides whose text counts, and writes `issue.json`: number, title, state, author, labels, default branch (`base`), branch, trusted thread and the number of comments left out | `done`; `refused` with `issue-closed` or `untrusted-issue` |
| `worktree` | `job.json`, `issue.json` | adds `worktree/` on the issue's branch: from the clone's local branch when it has one, else from the remote branch, else from the default branch. A worktree already there on the branch stays as it is | `done`; `needs-owner` for a link, a folder that is not the clone's worktree, or a worktree on another branch |
