# cedarloom run

## `cedarloom run show <runId> [--json]`

Prints one run of the watcher's run journal, `$XDG_STATE_HOME/cedarloom/watcher/runs/<runId>/journal.jsonl`, by its run ID: a take records its claim in a run under the job's ID, and a merge held at grade high its owner gates in the journal of the flow run that holds the pull request.

- Without `--json`: its status and outcome, template, risk, task, start and end, steps, claim, verdicts, gates (each by kind, status and head) and artifact count.
- `--json` prints `{"state": ..., "events": [...], "recoveredTail": ...}`: the run's state as the journal reduces its events, with each time in UTC (`Z`), the events in order as the journal holds them, and whether a torn last line was left out. Control and format characters in either output are escaped.
- `state` also carries `headSha` (the head of the run's pull request that the watcher last saw, else `null`) and `batch` (`{ "issues": [...], "hardFiles": n }`: the other issues the run builds with its own as one [batch](../watcher/batch.md) and the most files its diff may change, else `null`); the text output names them in a `batch:` line.
- Each verdict of a review holds in `items` its [findings](../plugins/index.md#reviewers), and in `cut` how many were left out.
- Each verdict in `state.verdicts` carries `current`: `true` when it holds at the head of the run's pull request that the watcher last saw (`pulls.json`), given on that head's tree and merge base or carried over a clean merge of the pull request's base branch, as the merge check reads it; `false` when not; `null` for a run without a pull request, or where that head or the repository's clone cannot be read. It says where the verdict was given, not whether the merge check counts it: that also takes its reviewer's newest verdict, a value other than `void` and the gates of the pull request's risk class.
- An unknown run (`run.unknown` as its [error document](../../cli/README.md#errors) with `--json`), a journal with only a torn line, or one it cannot read, exits 1; a run ID outside `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` exits 2.

## `cedarloom run list [--since <time>] [--json]`

Prints each open run of the watcher's run journal and, with `--since` (`<n>m`, `<n>h`, `<n>d` or a date), each run that ended since then. A run folder without a started run is left out.

- Without `--json`: a line per run with its ID, status, task and running steps (of a parallel step, those of its branches), and a line on stderr per run it cannot read.
- `--json` prints `{"runs": [...], "unreadable": [...]}`. Each run holds `runId`, `repo`, `tracker` (the outside tracker whose issue it is, `null` for one of `repo` itself), `issue`, `pr`, `template`, `risk`, `step` (an open run's newest running step, else `null`), `status`, `outcome`, `startedAt`, `endedAt`, `trigger` (the flow trigger that started it, else `null`), `parentRunId` (the run it follows in a chain, else `null`), `chainOf` and `next` (the [flow chain](../workflow.md#flow-chains) it is a link of and the flows it still runs after it, else `null` and none), `agent` (the agent that works it, else `null`), `headSha` (the head of its pull request that the watcher last saw, else `null`), `waiting` (what an open run waits for, as `{"kind", "reason"}`: `"gate"` for an open gate of its running step, or an owner gate at that head; `"question"` for its worker's question that waits for an answer; `"hold"` for the watcher's newest line of the run that says its step's start is held, since its newest step started or ended; `null` for an ended run and while nothing holds it), `steps` (each with `step`, `kind`, `status`, `startedAt` and `endedAt`), `claim`, `verdicts` and `gates`, as `run show --json` gives them in `state`, each verdict with its `current` and without its findings (`items`, `cut`). Each unreadable run holds `runId` and `error`. Control and format characters are escaped.
- A `--since` it cannot read exits 2.

## `cedarloom run artifact <runId> <artifactId>`

Writes the bytes of one artifact a run recorded to stdout, found by its ID in the run's journal (`run show --json` lists them in `state.artifacts`), never by a path.

- It refuses, exit 2, an invalid or unknown run ID, an ID the journal does not record, a file that is gone, a link or not a regular file, and a file whose size or SHA-256 is not the recorded one. A journal or folder it cannot read exits 1.

## `cedarloom run log <runId> [--step <id>] [--from <byte>] [--json]`

Reads what one worker of a flow run says, one short line per message and tool call, from a byte offset, so a reader can tail it: from `output.jsonl` in the job folder of the newest worker of the run (of step `--step`, if given) under the plain session provider, which keeps one. A worker of another session provider keeps none.

- Each agent's JSON events become lines of at most 200 characters: a message's text, a tool call as `<tool>: <what it works on>` (its command, search, address or file, else its input as JSON), and the error the run ended with. Tool results and other events give no line, so a read can move the offset on with an empty text. A line that is no JSON event is given as it is, cut at the same length.
- It reads whole lines only, at most 1 MiB of the file (a line longer than that comes whole with the lines after it, up to 16 MiB of them; a line over 16 MiB exits 1), after `--from` (0 by default), with ANSI escapes stripped and each secret of a recognizable shape replaced by `[redacted]` ([`packages/shared/src/redact.mts`](../../packages/shared/src/redact.mts)); a secret of no such shape stays, so the output is no safe place for one. A last line without its newline waits until it ends, and so does a message that Antigravity prints in parts, with what follows it.
- Without `--json`: the text on stdout, control characters escaped, and `next <offset>` on stderr. `--json` prints `{"runId", "step", "text", "next", "streams"}`; pass `next` as the following `--from`. `streams` is `false`, with an empty text, for a worker of another session provider.
- `--from` must be 0 or the `next` of an earlier read of the same worker (a step that runs again has a new worker and a new output): an offset inside a line, or past the end, exits 2, since a start inside a line or a message in parts could show the end of a secret whose start was cut off. An unknown run (`run.unknown`, as for `run show`), a run with no worker, a worker that keeps no output file (without `--json`) or has none yet, and an output it cannot read exit 1; an invalid run ID or flag exits 2.
