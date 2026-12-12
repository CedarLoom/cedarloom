# Pipeline

The pipeline's step scripts run in code, each on its own job folder, and each ends with one outcome from a closed list. Nothing starts them yet.

## The issue step

`node plugins/cedarloom/pipeline/issue.mts <job folder>` reads the job's issue through `pipeline/issue.mts`, which decides whose text counts, and writes `issue.json`: number, title, state, author, labels, default branch (`base`), branch, trusted thread and the number of comments left out. Its outcome is `done`, or `refused` with `issue-closed` or `untrusted-issue`. A failed `gh`, `git` or config call exits 1 and names its cause on stderr.

## The job folder

The caller creates the job folder and its `job.json`. A step reads `job.json` and writes only inside its own job folder, so two jobs never share a file.

| File | Written by | Holds |
| --- | --- | --- |
| `job.json` | the caller | `repo` (`owner/name`), `issue` (its number) and `clone` (the absolute path of the repository's clone) |
| `issue.json` | `issue` | the issue as one trusted value |

A file name in the job folder starts with a lower-case letter, holds only lower-case letters, digits and hyphens, and ends in `.json` (`pipeline/job.mts`).

## Outcomes

A step prints one JSON object on stdout. `pipeline/outcome.mts` defines the kinds as one union.

| Kind | Fields | Means |
| --- | --- | --- |
| `done` | none | the step did its work |
| `refused` | `reason` | nothing more starts for the issue |

## Network errors

A `gh` or `git` call that reaches the network retries a transient error up to 3 times, 2, 4 and 8 seconds apart (`pipeline/network.mts`). Transient errors are a lost or refused connection, a timeout and an HTTP 500, 502, 503 or 504. A rate limit or an authentication error is no transient error. No retry starts a session.
