# cedarloom

The `cedarloom` command starts, stops and steers CedarLoom's [watcher](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md) and edits your user config, from any terminal. It works with the CedarLoom plugin you installed in Claude Code, Codex or Antigravity: it runs the plugin's scripts from its install folder, and shares with the plugin the packages that name the watcher's state files and the rules it checks an argument by. `cedarloom setup` sets up CedarLoom for a repository; the `/setup` skill runs it as part of a guided setup and drafts the repository's agent instructions.

## Install

```sh
npm install --global @cedarloom/cli
```

It needs Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later, and the plugin `cedarloom@cedarloom` installed in the plugin agent (`pluginAgent` in your user config): `claude` (Claude Code, the default), `codex` or `antigravity`. The command reads that key from the user config file itself; without the file or the key it takes `claude`, and any other value is refused. It finds the install by agent:

- `claude`: the user-scope install (scope "user") in Claude Code's `installed_plugins.json`, in `$CLAUDE_CODE_PLUGIN_CACHE_DIR` when set, else in `${CLAUDE_CONFIG_DIR:-~/.claude}/plugins`.
- `codex`: the newest version folder of Codex's plugin cache, `${CODEX_HOME:-~/.codex}/plugins/cache/cedarloom/cedarloom/<version>`.
- `antigravity`: the plugin's `path` in `agy plugin list --json`.

A command that needs the plugin while it is not installed names the agent and its install command. `cedarloom --help` names the plugin agent (`pluginAgent`). The command and the plugin share one version, since the command runs the plugin's scripts by path. When they differ, each command that runs a plugin script refuses with both versions, names what brings both to one (`npm install --global` for a newer plugin, else `cedarloom update`) and exits 1. `update`, `doctor`, `stop`, `--version` and `--help` still run.

## JSON contract

The `--json` documents that readers outside this repository, the Orca panel and user scripts, read form one contract with a version, `{"major", "minor"}`, which `cedarloom capabilities --json` prints as `contract`. `cli/contract/contract.json` holds the version, and `cli/contract/` a JSON Schema per document, whose `title` names its command. The npm package ships the folder, and the site serves it at `https://cedarloom.github.io/cedarloom/schema/cli/`. A schema lists the fields its readers read; a document may hold more. `cli/contract/providers/` holds the schemas of what CedarLoom passes to and accepts from an extension's provider of each capability, written from `packages/providers/src/<capability>/extension.schema.json` by `node .github/scripts/provider-contract.mjs`; any change of one beyond annotations raises the major, since it binds both sides. The app (`app/`) reads only a cedarloom command at its own version and needs no contract version.

The app's zod readers are the source of the schemas: `pnpm --dir app run contract` ([app/packages/use-cases/scripts/contract.ts](../app/packages/use-cases/scripts/contract.ts)) writes each schema of a document the app reads from the JSON Schema of each reader's input, `allOf` of them where several readers parse one document. A part whose `$comment` says it is kept by hand holds the fields only readers outside this repository read, and a document the app does not read is kept by hand whole. The app's check fails when a committed schema differs from what the script writes.

- A field removed, renamed or given another type (`null` included), or an enum value added or removed, raises the major: a reader refuses a value its enum lacks. A schema change beyond new fields, new required names and changed annotations (`$comment`, `description` and `default`, which only say what a reader may assume), a changed constraint included, counts as a break.
- A new document or field raises the minor.
- The release derives the version: a pull request changes the schemas and leaves `contract.json` as it is, so pull requests that each add a field merge in any order. The release pull request sets it one step from the version of the last release tag, the major where a schema since was removed or broken, else the minor where one changed or was added ([Releasing](../docs/releasing.md)). A pull request that breaks a schema the last release holds has its title marked breaking, as in `feat!:` (the squash commit is the title alone), or its title check fails; a schema no release shipped changes freely.
- A reader accepts a command whose major equals its own and whose minor is at least its own.
- `todo --json`, `overview --json` and `status --json`, when they could not read a part, still print their whole document, with that part empty or `null` and a `warning:` line on stderr saying what was not read, and exit 1; a reader shows the document with the warning. In `overview --json`, a failed read of a single issue or pull request, a default branch's head or a ready issue's `blocks` prints no warning and leaves the exit status unchanged ([`cedarloom overview`](#cedarloom-overview---json---since-time)).

## Commands

### `cedarloom start [--debug]`

Starts the watcher under a supervisor that starts it again after a crash or a kill, and the supervisor under a launchd agent (macOS) or, for a user with lingering, a systemd user unit (Linux), which start it again after a kill or a reboot ([Start and stop](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#start-and-stop)); it refuses while one runs.

- It logs at the level of `watch.logLevel`, with `--debug` at `debug` ([Log](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#log)); `cedarloom update` restarts it at `watch.logLevel`.

### `cedarloom stop`

Stops the watcher, every worker it started and a running leftover run, and removes the launchd agent or systemd user unit ([Start and stop](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#start-and-stop)). A job whose task you took (`cedarloom take`) is left as it is, its worktree yours, and it prints a line for each; one whose take is still `taking` has its worker stopped and recorded `taken` first, and a stop that fails prints the worker as not stopped and exits 1.

### `cedarloom status [--json]`

First one line: the jobs `list` shows as `running`, the count of the steps `todo` lists and the next start, the first of the last poll's start order that did not start (as `queue` prints it), then ` | red <repository> <branch>: <note>` for each default branch the watcher holds the merges of, with its red commit, failed checks and adopted or started fix, as its last note says ([Red default branch](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/follow-ups.md#red-default-branch)). These are the counts of `status-line.json` in the watcher's state folder while they are younger than 5 minutes; older or missing ones it reads live, as `todo` does (a step it cannot read prints a warning and exits 1). Then whether the watcher runs, when its last poll ended, why its last run ended when it does not run, the machine-wide readings (`free`, `available`, macOS `compressor`, `load`, `pressure` and `disk`), its log file, how many of your [attention marks](#cedarloom-attention-list---json) are seen and resolved, `needsHuman: never` while the user config sets [`needsHuman` never](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#needs-human), two lines on what CedarLoom uses, its total with the machine's memory and load, then each component's memory ([`cedarloom resources`](#cedarloom-resources---json---since-t); a warning when they cannot be read), and the versions of the command and the plugin, with the reason Claude Code gives when it refuses to load the plugin (`claude plugin list --json`).

- It writes the counts it read live to `status-line.json`, which the plugin's `packages/watcher/src/status-line.mts` prints; with a step it could not read, it keeps the earlier counts there.
- A count line that fails prints a warning and the other lines still follow.
- `status --json` prints the same as one JSON document, without the count line's text: `counts` (`at`, `running`, `steps`, `next` and `red`, the notes of the red default branches, read as the count line reads them; `null` when they cannot be read, with a warning), the watcher script's `running`, `pid`, `ended`, `polled`, `scopes`, `machine`, `log`, `attention` (`seen` and `resolved`, the counts of your marks; `null` with a warning when `attention.json` cannot be read) and, while `needsHuman` is never, `needsHuman`, then `started` (when the running watcher started, `null` while none runs), `supervisor` (the running supervisor's `pid` and `started`, else `null`), `runs`, `resources` (as `resources --json` prints it, `null` with a warning when not read), `version` and `plugin` (`agent` and `version`, `null` when not installed).
- Where an update ended the watcher and none has started it since, `status` says so in a line of its own, and the watcher step of [`todo`](#cedarloom-todo---json----script-file---refresh) in its reason.
- `runs` holds the watcher's runs of the last 7 days from its [log](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#log), oldest first: each `start`, `end`, `cause` and `planned` (`true` for planned stops such as `stop`, `update`, `restart`, `handover`, `shutdown` or `no work`; `false` for unplanned ends such as `signal SIGTERM`, `signal SIGKILL`, `exit code 1`, an uncaught exception or a missing end; `null` while running), from its `started` line to its first end line, its own or the supervisor's; `end` and `cause` are `null` while it runs or when no end was logged (a `SIGKILL` of both, a power loss).

### `cedarloom statusline`

The first line of `status` from the counts `status` last wrote, with their age when older than 15 minutes, for [Claude Code's status line](https://code.claude.com/docs/en/statusline): it reads nothing from the repository host.

- Counts older than 5 minutes, or none yet, start one `cedarloom status` in the background; without counts yet it prints nothing.
- To switch it on, add `"statusLine": { "type": "command", "command": "cedarloom statusline" }` to `~/.claude/settings.json` (under `$CLAUDE_CONFIG_DIR` when set); to switch it off, remove that key.

### `cedarloom logs [-f] [-n <lines>]`

Prints the last lines of the watcher's log (`-n`, 50 by default) and, with `-f`, follows it until interrupted.

- Without a log yet it says so.

### `cedarloom logs --json [--since <time>] [--level <level>] [-n <lines>]`

`logs --json` prints the last lines of the watcher's log (`-n`, 50 by default) as one JSON document, read by the plugin's watcher script: `file`, `bytes` (the log's size), `level` (the [log level](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#log) of the watcher's last start, `null` before one) and `lines`.

- Each line has its `time`, `level`, `ref` (the task as `owner/repo#n` or the repository its key names, the text before its first colon, else `null`), `text` and, for a held start, `reason`: its [reason class](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#held-starts), as `measures` counts it.
- Output without a time or a level, such as a crash's, is left out.
- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the lines since then, `--level` the lines of that level and those above it: `--level warn` keeps warnings and errors.
- Without a log yet `lines` is empty.

### `cedarloom list [--json]`

The workers and scheduled runs the watcher has not handled yet: repository, pull request or issue, session provider, status, job and, for a running one, its use of each usage metric switched on as the watcher's last poll read it against its cap in force, such as `tokens 152k of 2000k` or `active minutes 40 of 90` (`tokens 152k` without a cap, `?` before a read, `-` for one not running or with neither). When a worker has a session link, its `open` shell command follows on an indented line under its row.

- `--json` prints the watcher's list as it is, each job with its `metrics`: per metric `used` (`null`: not read yet) and `cap` (`null`: none), and its `active` time and `waits` per cause (`owner`, `limit`, `unwatched`, `ci`) up to now, in minutes ([Active time](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#active-time)), `lastProgress`, when a poll last saw progress (`null`: none yet; [Stall](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#stall-and-usage-cap)), its `branch` and `worktree` (the absolute path its last status named, `null` before), and its `session` (`{"id", "open"}` or `null`).

### `cedarloom resources [--json [--since <t>]]`

What CedarLoom uses on this machine now: a line with its total memory, CPU and process count, a line with the machine's used and total memory, compressed memory, pressure and load, then a table of the components (`workers` with a row per job, `watcher` with its supervisor, run process and their children, `app`, `sandbox` with its VM size and `shared`, and `other`). `--json` prints the watcher script's JSON; `--since <t>` (`<n>m`, `<n>h`, `<n>d` or a date) adds `past`, the watcher's readings since then, oldest first, from the last 24 hours it keeps ([Resources](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#resources)). The watcher's [Resources](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md#resources) names each component and how it is matched.

### `cedarloom cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>`

Sets the usage caps of a task, named by its issue or pull request, an outside tracker's issue as `KEY-n` where its key names it: of its running job and of each later one, until its pull request merges or closes ([Usage cap](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#stall-and-usage-cap)).

- A number replaces each job's `tokens` cap and keeps its other caps, `x2` sets twice each cap in force of its current job (for a stopped job, the cap it passed), its active minutes too, `unlimited` removes them all.
- The watcher's next poll enforces it, and the brief of each later job names it.
- It refuses a task with no job of the watcher, any value while no metric is on in the user config's `caps`, a number while `tokens` is off or where the job stopped past another metric's cap, a cap at or under what its running job used of that metric by the last poll, and `x2` where that job has no cap.
- On a pull request whose worker the watcher stopped past its cap, it removes `cl:needs-human` when that stop alone set it, and the watcher starts a follow-up that goes on, within the 6 follow-ups of its [safety stop](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/follow-ups.md#follow-ups); another reason's `cl:needs-human` stays.
- It prints each cap in force and wakes the watcher.
- The label `cl:uncapped`, added by a login with write access while no job of the task runs, does what `unlimited` does ([The `cl:uncapped` label](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#stall-and-usage-cap)).

### `cedarloom take <owner/repo#n> [--json] [--open]`

Hands the running job of a task to you, named by its issue, or by its pull request once the watcher links the job to it ([Taken by you](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#taken-by-you)). It records the claim as `taking`, stops the job's worker through its session provider, and records it `taken` once the worker's exit is confirmed, so you and the worker never write the worktree at once. It prints one line with the worktree, and wakes the watcher.

- `--json` prints `{"task", "job", "state", "worktree", "generation", "session"}`: `state` is `taken`, `worktree` the job's worktree or `null` where its provider names none, `session` the worker's session link (`{"id", "open"}`) or `null`.
- `--open` then runs the `open` command of the worker's session link in this terminal, its output on stderr under `--json`, as `cedarloom list` prints it under the worker's row: a session provider with the `link` capability reports one ([Session providers](https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/session.md#command)). Without a link it prints a line that names the worktree and exits 0. An `open` command that fails exits 1, the take kept.
- A stop that fails leaves the claim `taking` and exits 1; the watcher's next poll stops the worker and records `taken`.
- Until `handback`, the watcher does not follow up, continue or merge the task, also once its job ended. The job keeps its slot and its worktree, and its time counts as an owner wait.
- It refuses a task with no running job of the watcher (one stopped, out of time, set aside or waiting after its usage limit, or a regenerate job, which runs no agent, is not running), and a task already taken by its issue or pull request.

### `cedarloom handback <owner/repo#n> [--push | --discard] [--stage build|review|merge] [--summary <text>] [--json]`

Hands a task you took back to the watcher, prints one line and wakes the watcher. It records the claim released (`claim.released`, reason `handback`) in the take's run journal.

- The next poll goes on from the job's status. Text written on its pull request while you held it counts.
- `--stage` picks where the watcher goes on instead, recorded with the release: `build` continues the worker on the worktree as it is, as after a usage limit; `review` gives the pull request a full [review follow-up](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/follow-ups.md) once it would merge, whatever verdicts its head has, also at a risk class whose gates review nothing; `merge` starts no follow-up on the pull request: it merges once the merge checks pass, and one that needs a follow-up goes to you with `cl:needs-human` and a comment, which ends the stage. A stage `review` or `merge` of a task with no pull request goes to you. `--stage` refuses, exit 1, until the take's stop is confirmed (`taken`), and `build` where the job's session provider cannot continue a worker (no `limit` capability). Another stage is a usage error, exit 2.
- Nothing is pushed without `--push`. `--push` first pushes the worktree's head to the job's branch on origin, never forced and without tags or push options: a push git refuses exits 1 and keeps the take.
- `--discard` first checks out, detached as the worker started, the head of the job's branch that origin holds (`git checkout --force --detach` and `git clean -fd`), dropping your changes and untracked files there; no branch moves. A branch origin does not hold exits 1 and keeps the take. `--discard` with `--push` is a usage error, exit 2, and does nothing.
- `--push` and `--discard` refuse, exit 1, until the take's stop is confirmed (`taken`). They run git with its hooks and the config that can run a command off, in the worktree's own git folder: they refuse a worktree whose git config or `.git` file sends git elsewhere, and an origin with any fetch or push URL that names another repository. Git then pushes to or fetches from that URL.
- `--summary` records what you did in the release event, at most 2000 characters without control characters but newline and tab.
- `--json` prints `{"task", "released", "pushed" or "reset", "branch"}`: `pushed` or `reset` is the worktree's head after the push or reset, with the job's `branch`.
- It refuses a task not taken, and, with `--push`, `--discard` or `--stage`, exits 1 without a release when the task was taken again while it ran.
- One handback runs at a time, from its check of the take through its push or reset and its release; another waits up to a minute, then exits 1.

### `cedarloom cancel <owner/repo#n>`

Ends one task's running or waiting watcher job without stopping the other workers, records its `stopped` outcome in `tasks.jsonl`, releases any active take claim in the run journal for it, and wakes the watcher.

- Works on running jobs, jobs waiting on an answer or a usage limit, and set-aside jobs; refuses unknown tasks and already-ended jobs (preserving the outcome of a live worker that already exited).
- If the job's session provider refuses to stop a live worker, exits non-zero and leaves `jobs.json` and `tasks.jsonl` unchanged.
- A task with no such job whose flow run is open gets that run ended `stopped`: its worktree is removed and its issue comes back to you.

### `cedarloom gate approve|reject <owner/repo#n> [--head <sha>] [--reason <text>] [--json]`

Resolves the open owner gate of a task's pull request, named by its issue or pull request, at its current head ([Merge grade](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/follow-ups.md#merge-grade)), in the task's open flow run that waits on a gate. It prints one line, or with `--json` `{"task", "pr", "run", "gate", "head", "decision"}`, and wakes the watcher.

- `cedarloom gate approve` lets the watcher merge that head past its high merge grade while the head is unchanged; `reject` keeps it with `cl:needs-human`. `--head` names the head you checked, `--reason` is kept with the decision.
- A task whose flow run, found by its issue or its pull request, waits on an owner or spec gate gets the run's newest open gate resolved, and the run goes on at the watcher's next poll; the owner gate the watcher opens at a high merge grade must be on the pull request's current head. A number that names a run by its pull request and another task by its own (on GitLab) needs `--head`, which picks the gate. `--json` then prints `{"task", "pr", "run", "gate", "head", "decision"}`, without `pr` for a run that has none.
- It refuses, exit 2, a task with no open owner gate, a pull request that is not open, a gate on an older head than the pull request's, a `--head` that is not the gate's head (a full commit hash), and any worker the watcher lists, of any task, that ran without a sandbox, which could have written the decision itself.

### `cedarloom overview [--json] [--since <time>]`

What the watcher does, as plain tables for an 80-column terminal: long titles cut, the URL last, and the titles or the watcher's reason on an indented line under each row.

- Health: whether it runs, its process, its last poll, the end line of its last run (while it runs, the end and cause of its last run that ended within the 7 days of `status`'s `runs`), its `sessionProvider`, `permissions: the provider's app` when the provider's `capabilities` has `permissionMode: false`, and `maxWorkers`.
- Limits: after the watcher's last poll, the use of the host, and of each owner and repository with a worker or an open pull request, against its `maxWorkers` and `maxOpenPullRequests`: workers running, and the open pull requests that count plus the workers without one yet ([Limits per scope](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#limits-per-scope)).
- In progress: each worker, follow-up and scheduled run that `list` shows as `running`, `paused` or `needs-you`, with its repository, issue or pull request and their titles, session provider, age and, for a running one, its use of each usage metric against its cap as `list` prints them.
- Open pull requests: those of your repository host login in the watched repositories, of the newest 100 of each, with their checks (a check a review bot of the watcher's last poll's `reviewBots.logins` wrote apart, which the watcher never waits on; `botChecks` in `--json` names those whose newest run is not green), merge state, the follow-ups the watcher ran (counted over all its comments), and the newest line the watcher logged on each since its last start, or, with `cl:needs-human`, the line it logged when it set that label (`cl:needs-human, reason not logged` for a label it did not set); for a pull request whose worker the watcher stopped past its usage cap, that line names the `cedarloom cap` command that goes on.
- Merged: your pull requests in the watched repositories merged within `--since`, of the newest 100 of each, (`<number>` and `m`, `h` or `d`; `24h` by default).
- Ops waits: one line with the hours per cause, `queue`, `owner`, `ci` and `limit`, summed over the [task records](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#task-records) that ended within `--since`, as `tasks --json` gives them in `waits`; tasks that cannot be listed print a warning and `not read`, and exit 1.
- Ready issues: per repository, how many ready and queued issues its last ready read found (an issue a worker took, or one closed since, apart), how many an open issue blocks, how many whose blockers that read left unread (one held, or no room under the worker cap), and how long ago it read them.
- Held starts: the newest line the watcher logged of each pull request, issue or repository, since its last start, where that line holds a start or a merge (the worker cap, a scope's limit, a red default branch, a pause, an issue not picked).
- Next starts: the first ten of the last poll's start order, as `queue` prints it.
- It reads `notes.json` and `owner.json` in the watcher's state folder, `status`, `list`, the user config, `ready.json`, the task records, and through the installed plugin's `packages/providers/src/call.mts` the repository and issue providers of each repository: its pull requests, the titles and states of the items above, how many open issues each ready issue blocks, and the checks of a red default branch, the reads at once; the blockers are the watcher's own read.
- `--json` prints the same as one JSON document: `since`, `health`, `limits`, `waits` (`null` where not read), `actions` (the guard's [action log](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#action-log): `days` from the day `--since` starts on, newest first, each with its `day` and the `counts` per action; `null` where not read), `inProgress`, `pullRequests`, `merged`, `held`, `ready` and `next`.
- Each `inProgress` entry has the job's `branch`, `worktree` (its absolute path as its last status named it, `null` before), `metrics`, `active`, `waits` and `lastProgress` as `list --json` names them; each `pullRequests` entry has `capped`, `true` while its `cl:needs-human` comes from the stop of its worker past its usage cap, and `cap`, that cap's metric (`tokens`, `outputTokens` or `minutes`; `null` otherwise), and `review`, its review decision (`approved`, `changes_requested` or `review_required`; `null` where no review is required).
- Each `ready` entry has `repo`, `read` and `issues`, each issue its `number`, `title`, `priority` (its `cl:p` label or `null`), `size` (the value of its body's `Size:` line or `null`), `labels` (its label names), `assignees` (the logins it is assigned to, as the GitHub issue provider reads them), `hold` (whether it has its repository's deferred label), `risk` (the risk class its body names, `elevated` without one), `goal` (its body's `Goal:` line or `null`), `done` (the first line of each Done when item, without its `Check:`); `hold` is `null` where the config's label names were not read; `blockers` (the open issues that block it, `#12` or `owner/repo#12`; `null` where the read left them unread), `blocks` (how many open issues it blocks) and `blocking` (those issues, written as `blockers` are), both `null` while the host was not read.
- A host read of the login, pull requests, comments or labels that fails prints a warning, leaves that part empty (or `null` for `followUps`) and exits 1. A failed read of a single issue or pull request, a default branch's head or a ready issue's `blocks` prints no warning and leaves the exit status unchanged: an item or default branch not read keeps its hold, a missing title is empty, and `blocks` is `null`.

### `cedarloom poll`

Wakes the watcher for a poll now, at the earliest a minute after its last poll ended.

### `cedarloom clean [--dry-run] [--json]`

Asks the running watcher for its [daily cleanup](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/scheduled.md#daily-cleanup) at its next poll and wakes it; it exits 1 while no watcher runs.

- `--dry-run` lists each job folder that cleanup covers and changes nothing: its job, repository, pull request, age in days, size, verdict (`remove`, `salvage`, `prune dependencies` or `keep`) and reason, the reason on a line of its own.
- `--json` prints the watcher's answer as it is, with `--dry-run` `{"rows": [...]}`, each row with `job`, `repo`, `pr`, `age`, `bytes`, `verdict` and `reason` ([Watcher](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/index.md)).

### `cedarloom ready <owner/repo#n>`

Adds the ready label (`labels.ready` of the repository's config, as the watcher reads it) to an issue once the start checks pass: the issue is open and has no `cl:session` or `cl:needs-human`, the default trigger `build` is on, the watcher polls the repository and your repository host login can push there, as the watcher starts only on a label set with write access ([Ready issues](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#ready-issues)). Then it wakes the watcher and names a pause.

- A failed check prints its reason and exits 1 with no label added.
- It never adds `cl:removal-ok`, the owner's consent the [guard](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/github.md#removals-need-your-consent) keeps from sessions.

### `cedarloom hold | release <owner/repo#n>`

`hold` adds the deferred label (`labels.deferred` of the repository's config, as the watcher reads it, `cl:deferred` by default) to an open issue, `release` removes it, and each wakes the watcher. While an issue has the label the watcher starts nothing for it, whether it has the ready label or sits in your [queue](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#queue), where it keeps its place, and the start order shows `it is on hold (cl:deferred)` as its held reason.

- `hold` on an issue that has the label, and `release` on one without it, print that and change nothing; `hold` on an issue that is not open exits 1.
- The app's Hold and Release buttons on a queued task call these commands, for a task whose issue the watcher's ready read recorded (`hold` in `overview --json`).

### `cedarloom answer <owner/repo#n|KEY-n> <letter> [<text>] [--question <id>]`

Reads the newest CedarLoom question on an open pull request or issue again through the issue provider, validates the option letter through the installed plugin's question script, posts the choice as your host login without the agent line, and wakes the watcher.

- Without `<text>`, it posts the uppercase letter (`B`); with single-line text, `<letter>. <text>`; with multi-line text, `<letter>` followed by a blank line and `<text>`.
- `--question <id>` checks that the newest CedarLoom question matches that comment or issue id, database id, URL or timestamp, and refuses when a newer question exists.
- It refuses with exit 1 and posts nothing when the pull request or issue is not open, `cl:needs-human` is no longer on, your host login lacks write access, no CedarLoom question by your login exists, `cl:needs-human` was removed after that question and added again for another reason, your login or the repository owner already replied after it, `<letter>` is not an option of that question (or its label holds `<`), or `<text>` holds the agent line.
- Unknown flags are refused as usage errors (exit 2) so a mistyped flag is never posted as text; pass `--` before text that starts with `-`.

### `cedarloom ready-check <file> [--red-first]`

Runs the plugin's `text.mts ready` on the issue body file and forwards its output and exit code: 0 when ready, 1 on spec failures, 2 on usage or file errors.

- With `--red-first`, once the text rules pass, runs each `Check:` command in a detached worktree of `origin/HEAD` and exits 1 when every check already passes or one exceeds 60 seconds.

### `cedarloom issue new <owner/repo> <file>`

Files one issue in the repository from the file: its first line, without a heading's `#`, is the title, and the lines after it are the body.

- The body must pass the plugin's ready check of a spec (`text.mts ready`: a Size of S, M or L, 1 to 6 Done when items (1 to 8 at size L) each with its `Check:` command, within the word cap, no open question; an HTML comment such as the agent marker counts as no text); else the command prints the failures, exits 1 and files nothing.
- It prints the new issue's link, as the issue provider gives it, and adds no label: `cedarloom ready` adds the ready label.

### `cedarloom issue view <ref> [--json]`

Reads an issue, its comments and its blockers through the configured `IssueProvider` (`github`, `linear`, `jira`, `gitlab`, `gitea`, `forgejo` or `azure`) via the plugin's `issue.mts`.

- `<ref>` is `<repo>#<n>` (`owner/repo#42`, `group/sub/project#42`, `org/project/repo#42`) or `<KEY>-<n>` (`ENG-42`, `PROJ-42`).
- `--json` prints `{ provider, repo, number, ref, state, stateReason, title, body, labels, milestone, createdAt, updatedAt, comments, blockers }`.

### `cedarloom issue edit <ref> [options]`

Edits an issue through the configured `IssueProvider` via the plugin's `issue.mts`: `--title <text>`, `--body <text>` or `--body-file <file>`, repeatable `--add-label <name>` and `--remove-label <name>`, and `--milestone <name>` or `--clear-milestone`, with optional `--json`.

- Refuses owner-only labels (`cl:removal-ok`, `cl:plan-accepted`, `cl:uncapped`, any `cl:model:`, `cl:effort:` or `cl:vendor:` label, and `cl:risk:routine` and `cl:risk:elevated`), and removing any `cl:risk:` label, with exit 2, and enforces the guard's GitLab quick-action rules while `features.guard` is on.
- With the guard on, a new body on GitHub, Gitea, Forgejo and Linear, which keep the old text, is logged in `watcher.log` with the Done when items it drops; one that names a lower risk class is refused with exit 2. On GitLab, Azure DevOps and Jira a new body needs `actions.removals` ([GitHub](../docs/plugins/github.md#removals-need-your-consent)).

### `cedarloom issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]`

Creates one issue per draft file (first line the title, rest the body) in the repository of `<ref>` through the configured `IssueProvider` via the plugin's `issue.mts`.

- `--chain` marks each created issue as blocked by the previous one; `--block-parent` marks `<ref>` as blocked by each created issue.
- Refuses owner-only labels in `--label` with exit 2 and validates all draft files before creating any issue.

### `cedarloom issue block <ref> <blocker> [--remove] [--json]`

Adds (or with `--remove`, removes) a blocked-by dependency on `<ref>` pointing to `<blocker>` (another `<ref>`, or a bare issue number in the same repository) through the configured `IssueProvider` via the plugin's `issue.mts`.

- Refuses self-blocking with exit 2.

### `cedarloom claim <ref> --owner <name> [--json]`

Claims an open issue for a worker outside the watcher through the configured `IssueProvider` via the plugin's `issue.mts`: it adds the session label (`cl:session`) and posts one agent comment with the owner and the time.

- Running it again is the heartbeat: it posts a new comment. The watcher removes `cl:session` from a claim that no worker, flow run or take holds and that has had no heartbeat for `sessionHours`; a claim with no owner comment counts from its label time.
- Needs the `github` issue provider, as the watcher reads who wrote a claim comment only there. Refuses an issue that has the session label without this owner's claim since it was last added, with exit 2. Only a claim comment by an owner, member or collaborator counts. `<name>` is letters, digits, `.`, `_` and `-`, up to 64.

### `cedarloom claim release --owner <name> [--repo <repo>] [--json]`

Removes the session label from every open issue of the repository (by default this clone's origin) whose newest claim is the owner's, and posts a comment on each.

### `cedarloom watch add <owner>`

Watches every repository of a user or organization on the repository host (`watch.owners`), switching a switched-off owner on; its repositories' entries in `watch.repos` move under it.

### `cedarloom watch add <owner/repo> [<path>]`

Watches a repository: with the path of its clone, in its entry under its owner when the owner is watched, else in `watch.repos`.

- It switches the entry on: its `enabled` goes, or is `true` under a switched-off owner.

### `cedarloom watch remove <owner | owner/repo>`

Stops watching an owner with its repositories' entries, or a repository: its entry goes, or, when its owner is watched, gets `"enabled": false` and keeps its other keys.

### `cedarloom watch list [--json]`

Prints the repositories the watcher polls, sorted by name: those with a watch entry, and each switched-on owner's repositories as the watcher lists them (its own, not archived or forks, that you can push to), switched-off ones left out.

- Each line names whether the watcher merges there (`merge`, from the user config and the `cedarloom.json` of the default branch, as `todo` reads it) and whether it is paused.
- It reads the `cedarloom.json` of each repository's default branch, the reads at once, and resolves all of them in one config loader process.
- An owner whose repositories cannot be listed prints a warning and exits 1 with the rest; a `cedarloom.json` that cannot be read ends it with exit 1.
- `--json` prints `{"repos": [...]}`: each with its `repo` (`owner/repo`), `paused`, `merge`, `clone`, the absolute path of the folder the watcher works in there (the entry's `path`, else its own clone, made or not), and `cloned`, true when the watcher would work there: the folder is the top folder of a Git working tree whose `origin` names the repository and whose config the watcher's hook-free git accepts, as the plugin's watcher script names them.

### `cedarloom pause <owner/repo>`

Starts and merges nothing more in a watched repository until `resume` ([Pause](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#pause)).

### `cedarloom resume <owner/repo>`

Ends the pause.

### `cedarloom merge on | off <owner/repo>`

Sets `merge` in the repository's section of the user config.

### `cedarloom merge`

In a terminal only: lists the `merge` steps of `todo` without `cl:needs-human`, numbered, those that change the watcher's own code (a package the watcher loads, such as `packages/watcher` or `packages/config`, or more changed files than it read) last, and asks once which to merge: `all`, numbers (`1 3`), or `none` (an empty answer).

- Any other answer merges nothing.
- It merges them in that order, each read again first: a head or base other than the listed one, a pull request that is no longer such a step (labelled `cl:needs-human` meanwhile, say), or a failed merge stops the run, which names the steps not merged, and it exits 1.
- Each merges through the repository provider, squashed and pinned to the listed head; where the host turns auto-merge on in place of a merge, it turns it off again and stops.
- While the host still computes a merge state (`UNKNOWN`), it reads it again up to 5 times, 3 seconds apart.
- Without a terminal on stdin and stdout it refuses before it reads anything, so a plain script cannot answer for you; a wrapper that gives it a terminal (`script`) can.
- The [guard](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/github.md#guard) refuses it in an agent session, plain or through a runner such as `npx`, but not through such a wrapper: that guard's limits.

### `cedarloom queue [--json]`

Prints what starts next from every source, in the watcher's [start order](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#start-order) as its last poll wrote it to `order.json`: each start's class, source (`queue` marks your local queue's entries), priority, what it starts (a ready issue as the queue writes it, `owner/repo#12` or `PROJ-12`, else repository and number) and title, with its held reason or `started` under it. Then the entries of the local queue ([Queue](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#queue)) that poll did not reach.

- `--json` prints `{ "starts", "unreached" }`: each start with `issue`, a ready start's issue as the queue writes it, else `null`.

### `cedarloom queue add <entry> [<position>]`

Adds an issue to the queue, as `owner/repo#n` or as `<KEY>-<n>` of an outside tracker `providers.issueMap` maps ([Outside trackers](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#outside-trackers-experimental), Experimental), at the position (1 is the top) or last, and wakes the watcher.

### `cedarloom queue move <entry> <position>`

Moves a queued issue to the position and wakes the watcher.

### `cedarloom queue remove <entry>`

Takes an issue out of the queue and wakes the watcher.

### `cedarloom batch [--json]`

Prints the batches the watcher planned at its last ready read of each repository ([Batches](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/batch.md)): each batch's issues, risk class, flow, why they group and the files they name, then the groups you started by hand. `--json` prints `{ "planned", "hand" }`: each repository's `repo`, `read` (when its plan last changed) and `batches`, each with `issues`, `risk`, `flow`, `by` and `files`.

### `cedarloom batch start <issue> <issue>...`

Groups two or more ready issues of one repository (`owner/repo#n`) for the watcher to build as one batch, whatever their areas and milestones, and wakes it. Refuses where `flow.batch.enabled` is off for the repository.

### `cedarloom batch drop <issue>`

Ends the group started by hand that holds the issue and prints the groups left.

### `cedarloom model [--json]`

Prints the model overrides you set on this machine, from `overrides.json` in the watcher's state folder: each issue's override, whether you set it here or in the app, and when.

- `--json` prints `{ "overrides": { "<issue>": { "from", "at", "until", "texts" } }, "grades": { "<issue>": { "<agent>": { "<grade>": ["<model>"] } } } }`, the grades being those of the issue's repository, which name a grade's models, a document of the [JSON contract](#json-contract).

### `cedarloom model set <entry> <text>... [--app] [--expect <time|none>] [--until <time>] [--json]`

Runs an issue (`owner/repo#n`, or `KEY-n` of a tracker `providers.issueMap` maps) on another model or effort from its next start, then wakes the watcher ([Model override](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/start-order.md#model-override)).

- Each text is what a `cl:model`, `cl:effort` or `cl:vendor` label names after `cl:`: `model:[<step>:]<target>`, `effort:[<step>:]<effort>` or `vendor:[<step>:]<agent>`, such as `cedarloom model set acme/app#12 vendor:build:codex model:build:fast effort:review:max`. It replaces the issue's earlier override. `--until <time>` (an ISO date or time in the future) ends it then: `model` stops listing it, and the watcher clears it at its next read and logs that.
- It reads the issue and refuses an override its risk class or flow does not allow now: one below the floor of its review, its verify or any step of critical work, a model in no grade row, a vendor outside your `agents`, a vendor and model that do not belong together, or a step its flow lacks. A class that changes before the start is checked again then.
- The override replaces the issue's override labels, and works on every tracker, GitLab, Gitea and Forgejo included. Only you set it: the guard refuses a session's `cedarloom model set` or `clear`.
- `--json` prints the overrides after the edit, as `cedarloom model --json` does.
- `--expect <time|none>` refuses the edit, with a message, where the issue's override is no longer the one set at that time (`none`: no override), as another session has changed it since you read it; `model clear` takes it too.
- `--app` records the override as the app's (`from: app`), as the app's Model control sets it.

### `cedarloom model clear <entry> [--json]`

Drops an issue's override, so its override labels count again, and wakes the watcher.

### `cedarloom model choices <entry> [--json]`

Prints the issue's risk class, the steps its flow takes an override on, and each override text it allows alone: `model:<grade>`, `effort:<effort>` and `vendor:<agent>` of your `agents`, for the whole task and for each step (`model:build:fast`). A text below a floor of the class is left out. The app offers these in its Model control.

- `--json` prints `{ "risk", "steps", "grades", "choices", "efforts" }`, where `efforts` tells for each effort text whether it is valid alone and with which agents of its scope, a document of the [JSON contract](#json-contract).

### `cedarloom attention list [--json]`

Prints your marks on the entries that ask for you in the app ([attention states](https://github.com/CedarLoom/cedarloom/blob/main/docs/decisions/0021-attention-states.md)): each entry's id, `seen` or `resolved`, and when you set it, from `attention.json` in the watcher's state folder.

- An entry's id is its kind, then its subject where it has one: `task-gave-up:owner/repo#12`, `check-failed:<check>`, `mishap:<slug>`, `proposal:<id>`.
- A mark holds while the entry's latest event, such as the end of a task that gave up, is no newer than the mark: an entry that recurs is new again. An entry without an event time, such as a failed setup check, keeps its mark until you restore it.
- A mark older than 90 days is dropped on the next edit.
- `--json` prints `{ "marks": [{ "id", "state", "at" }] }`, a document of the [JSON contract](#json-contract).

### `cedarloom attention seen|resolve|restore <id>... [--json]`

Marks one or more entries at once: `seen` takes them off Home, the bell and the badges and keeps them in their list; `resolve` takes them out of their list too, where a filter still shows them; `restore` makes them new again and refuses an id that has no mark. `--json` prints the marks after the edit, as `attention list --json` does.

- A proposal resolves through [`cedarloom proposals file` or `dismiss`](#cedarloom-proposals-file-id---json), which decide whether the backlog proposes it again, and a dismissed one opens again through [`cedarloom proposals restore`](#cedarloom-proposals-restore-id---json): `resolve` refuses it, `seen` takes it.

### `cedarloom update`

Reads the latest published version of `@cedarloom/cli` with `npm view @cedarloom/cli version`, then installs that one release tag (`v<version>`) everywhere: every installed host plugin (`claude`, `codex`, `antigravity`) and the plugin in each such host the user config's `agents` name whose CLI is on PATH, as a worker loads its host's own install, this command, and a running watcher. A newer GitHub release that npm does not serve yet is never installed anywhere: if the plugins and this command are already at the npm version and no update left its plugin steps unfinished, `cedarloom update` updates only a global `@cedarloom/app`, as below, and says the release waits for npm.

- A command at another version than npm's moves first: one from npm's global folder installs that version with `npm install --global` and hands it the update; one from elsewhere (a linked checkout, say) stays, prints the npm command and runs that release once with `npm exec`. So no command reads a file of a plugin newer than its own. While npm does not serve the version, or the install fails, nothing changes. The command run that way does everything below, and a command another update replaced since refuses it.
- At its own version too, it repairs an install that lacks a file its `files.json` lists. Codex and Antigravity install it again by the same commands as an update. Claude Code's `plugin update` leaves that version as it is, so there the plugin is uninstalled with `--keep-data`, then installed. A newer release that waits for npm does not skip the repair. A step that then leaves a host without the plugin says that its sessions run unguarded and names the command. OpenCode loads a clone of the `stable` branch, which the update does not touch: `git restore .` and `git pull` there repair it.
- A step that fails ends the update with the step and a command to run next. Failed plugin steps are recorded in the state folder: the next `cedarloom update` runs them again, also while a newer release waits for npm, until they pass.
- A host the `agents` name that has no install takes one after the installed hosts: on Claude Code `claude plugin install cedarloom@cedarloom --scope user` in place of `plugin update`, on Codex and Antigravity the same commands as an update. Its failure is a warning, exit 1 at the end and a `cedarloom todo` step; the command and the installed hosts still move.
- It updates every installed host plugin from the same generated tag `plugin-v<version>` ([Releasing](../docs/releasing.md#plugin-bundle)): `claude plugin marketplace add CedarLoom/cedarloom#plugin-v<version>` (where Claude Code's user settings declare the `cedarloom` marketplace on GitHub at a tag `plugin-v<x.y.z>`, under `extraKnownMarketplaces`, as an earlier `marketplace add` writes it, it first sets that `ref` to `plugin-v<version>`; at another ref, such as `stable`, or in managed settings, a registered `cedarloom` marketplace takes `claude plugin marketplace update cedarloom` instead, warning if that ref installs a version other than `<version>`) and `claude plugin update cedarloom@cedarloom --scope user`, `codex plugin marketplace remove cedarloom`, `codex plugin marketplace add CedarLoom/cedarloom@plugin-v<version>` and `codex plugin add cedarloom@cedarloom`, and `agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v<version>/plugins/antigravity`.
- On Claude Code it moves the `cedarloom-skills` marketplace to the skills release the new plugin requires, `claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v<skills version>`, and updates `cedarloom-skills@cedarloom-skills`. Where the user's settings declare that marketplace on GitHub under `extraKnownMarketplaces`, as `claude plugin marketplace add` writes it (`owner/repo` in any case, or its https git URL), it first sets the declaration's `ref` to that release and adds the marketplace from the source as declared; a declaration in managed settings stays, and the marketplace then takes `claude plugin marketplace update cedarloom-skills`, warning if that ref installs another skills version.
- Where the Copilot CLI has `cedarloom-skills`, it moves that too: `copilot plugin marketplace remove cedarloom-skills --force`, which also uninstalls the plugin, then `copilot plugin marketplace add CedarLoom/skills#cedarloom-skills--v<skills version>` and `copilot plugin install cedarloom-skills@cedarloom-skills`.
- At its end it reads the config with the new version's loader, its `owners` and `repos` sections included: where the loader refuses one, its last lines are the refusal with each key and its section, a renamed key with its new name, and it exits 1. Where the config outside those sections is refused, a running watcher stays on the version before, and `cedarloom update` after the fix restarts it; a refused section stops its repositories only, and the watcher restarts.
- It names each worker or scheduled run that `list` shows as `running`, `paused` or `needs-you`: they keep running, and the restarted watcher picks them up from its state.
- A watcher still in a poll after 10 minutes ends after it: the update says that it waits, then starts it again. The restart runs in a process group of its own, so it goes on when you interrupt the command or the app ends it at its time limit. `cedarloom stop` meanwhile keeps the watcher stopped.
- Antigravity's install replaces the folder the watcher runs from, so with `antigravity` as `pluginAgent` the watcher ends before the install, after the same wait, and starts again after it, also when a step fails. An update interrupted during that wait installs and starts nothing.
- Then, where npm's global folder holds the app, it installs with `npm install --global` the `@cedarloom/app` at the cedarloom version installed after this update, the only command version the app reads. It prints the app's version before and after, asking to restart a running app. While npm does not serve the app at that version the app stays and a line says why; a linked app stays; an app not installed there (one started with `npx`, say) is left alone. A failed read or install warns, exits 1 at the end and stops nothing else.

### `cedarloom config schema --json`

Prints the JSON Schema of every config key from the plugin's loader: its form, default and description, `x-scopes` (the scopes `config set --scope` writes it in), `x-on-only` (a feature a project config only turns on), `x-project` (the project config's form, for each key the project config also holds), `x-effect` (a list of `security` and `merging`) and top-level `x-agents` (known models and valid effort levels per agent), described in [Keys](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#keys).

### `cedarloom config show [--json]`

The config for the current folder, as the loader resolves it: the files it read, the instruction layers the working rules hook adds with their files, each model role with its layer (a role's line is its `critical` level), each level a per-level map sets (`models.<role>.<risk>`, as `build.routine`) with its layer, the features, the monitor's switches, the mode and the watcher's settings, then each one set outside the defaults with its layer, `models` once per layer that sets a model role or level.

- `--json` names the layer that decides each feature and setting in `sources` (`user`, `owner`, `local`, `project` or `default`): for a switch any layer turns off (`merge`, `alerts.enabled`, `alerts.fix`, `resumeOnReply`, `stacks`) the first layer turning it off, for `merge` or `alerts.fix` on the last user, owner or local layer turning it on, for a list that adds up over the layers the last one adding to it, else the last layer that sets the key; for each of the repository's `limits` the project config where its value holds, else the user config where its watch entries change it, else the project config where its `priority` does.
- `featureDetails` gives each feature (`rules`, `guard`, `away`, `scores`, `judge`, `bench`, `kaizen`, `alerts`, `monitor`, `schedules`) with its config `key` (`null` when only its parts switch), `value`, `default`, `layer`, `model`, `scopes`, `project` rule, `offWins` and `parts`: the automatic-run switches under it (`bench.auto` of `bench`, `scoring.auto` of `judge`, `monitor.analyze` of `monitor`, `alerts.fix` of `alerts`, and `flow.triggers.{maintain,backlog,maintain-merges,backlog-merges}.enabled` of `schedules`), each with its `key`, `value`, `default`, `layer`, `model`, `scopes`, `project` rule and `offWins`.
- `agentModels` gives each supported agent's known `models`, valid `efforts`, and accepted model or effort patterns.
- It also names the repository of the local layer in `repo`, and in `skipped` the model candidates the loader skips, one line per config file with their keys, which also goes to stderr as a warning.

### `cedarloom config compare`

Compares each agent's CedarLoom setup (Claude Code, Codex, Antigravity, OpenCode) with CedarLoom's suggestions and prints one JSON document, `{"rows": [...]}`.

- Each row has the `agent` (`claude-code`, `codex`, `antigravity`, `opencode`), the `key`, the `suggested` and the `actual` value, the `state` (`match`, `differs`, or `missing` where a value is not set or not read) and, unless it matches, the `fix`: a command, or the setting to change.
- A level a per-level map sets has its own row, `models.<role>.<risk>` (as `models.build.routine`), beside the suggested config's level; its `set` resets that level, or the whole role's map where that level is the only one its layer sets.
- Each differing CedarLoom-owned row (`features.*`, `models.build`, `models.light`, `models.review`, `models.<role>.<risk>`) also carries `set`: `{"scope": "user" | "local" | "project", "key": "<dotted key>", "value": <JSON value>}` matching its `cedarloom config set` command; matching rows, `verifier`, and vendor rows omit `set`.
- An agent without the plugin is one row, `installed`, `missing`, with the install command.
- OpenCode counts as installed where `opencode` is on the PATH and the `plugins` list of `$XDG_CONFIG_HOME/opencode/opencode.json` (`~/.config` when the variable is unset or not absolute) names the plugin folder; `enabled` is false where a later entry of that list, such as `-cedarloom`, turns it off; OpenCode has no `models.*` or `verifier` rows.
- An installed agent has `installed`, `version` (against the latest release, read from GitHub's REST API without a login), `source` (Claude Code and Codex: the marketplace, suggested `CedarLoom/cedarloom#stable`), `enabled`, `hooks` (Claude Code: not turned off by `disableAllHooks` in the user settings; Codex: each CedarLoom hook trusted in `/hooks` for the plugin folder as it is now, since Codex runs a plugin hook only while the folder's contents match the ones you trusted, with the plugin enabled and Codex's `hooks` and `plugins` features on; the plugin's own check, which Orca runs before a Codex worker starts), each `features.<name>`, `models.build`, `models.light`, `models.review` and `verifier`, as that agent runs them.
- The suggestions are the loader's defaults, the actual config is the one the loader resolves for the current folder.
- It writes nothing and exits 1 only when the loader refuses the config.

### `cedarloom config set [--scope user|owner|local|project] <key> <value>`

Sets a key of the config file of the scope: `user` (the default) the user config; `project` the `cedarloom.json` of the repository whose top folder is the current folder; `owner` the user config's `owners["<login>"]` entry of that origin's owner, and `local` its `repos["<owner/repo>"]` entry of the repository whose origin the current folder has, an existing entry found ignoring case.

- A key the scope may not hold is refused with the loader's rule, and with `project`, `owner` or `local` so is a value the other layers of the current folder refuse (a `user` write is checked alone, as it applies in every folder); a project `cedarloom.json` that is a link or no regular file is refused, and a project write follows no link; a project key this plugin version does not know is written and named in a warning, as a newer version may read it.
- A config already refused can be repaired key by key: a write that takes a refusal away and adds none is written, as is a removal that takes one away and shows a later one; the refusals left are printed as a warning. This works inside the repository whose section is refused.
- The key is a dotted path (`watch.cleanupTime`); an `owner/repo` name keeps its dots, under `repos` up to the next key of a repository's section (`repos.acme/site.github.io.flow.triggers.build.enabled`), under `watch.repos` and `watch.owners.<login>.repos` up to a key of its entry as the last segment (`watch.owners.acme.repos.acme/site.github.io.priority`).
- The value is JSON (`2`, `true`, `["a"]`) or else text; `null` removes the key.
- Before it replaces an existing file, it keeps that file as `<file>.bak` beside it (beside a link's target), replacing an older backup, and prints its path; the backup and the new file keep the replaced file's mode; a user config written for the first time is readable by its owner alone (0600), in a folder created for its owner alone (0700), and gets no backup, and a refused change writes none.

### `cedarloom capabilities --json`

Verifies the installed CedarLoom plugin in the plugin agent (`pluginAgent`) and prints its resolved capabilities for the current folder as JSON, with zero network or model calls.

- Prints `{"active": true, "version", "features", "providers", "skills", "githubHost", "contract"}`: `version` is the installed plugin version, `contract` the version of the [JSON contract](#json-contract), `features` holds each resolved feature switch, `providers` holds the resolved `repository` and `issues` providers, `skills` lists the plugin's active skills (`away` stays out while `features.away` is off), and `githubHost` is the GitHub host CedarLoom's GitHub links lead to: the `GH_HOST` of the environment the command runs in, in lower case and with a subdomain of `github.com` as `github.com`, else `github.com`.
- Exits 0 when a matching plugin is installed and readable and the config resolves; exits non-zero otherwise.

### `cedarloom doctor [--json]`

Checks the plugin's install, its setup on this machine and each agent's hooks, then adds advice.

- It checks:
  - the plugin's install in the plugin agent (`pluginAgent`), which its line names, and its version; a missing install of a host the user config's `agents` name, with its CLI on PATH, names `cedarloom update` as the fix; in Claude Code it fails while `claude plugin list --json` names an error that keeps the plugin from loading, such as a cedarloom-skills release outside the plugin's range, and names it;
  - the repository host login of the user config's repository provider, and the login of each issue provider on another host, those of `providers.issueMap` too;
  - the Claude Code version against the plugin's minimum (`claudeCode` in its `release.json`);
  - the cswap accounts through the plugin's accounts provider (one with `usageStatus` `relogin_required` or `no_credentials` fails; skipped while `accounts.claude` is `signed-in`, cswap is not on the PATH, or `host.json` sets `usage.enabled` to `false`);
  - free disk in the home folder against the watcher's 20 GiB floor;
  - the user config, with a `note` line naming the model candidates its loader skips, where it has any;
  - the guard: whether it failed to run in the last 7 days, from `guard-failure.json` in the watcher's state folder, which the guard writes on this host as it refuses a call it could not check (a sandboxed worker's stays in its sandbox); the watcher logs the newest as an error and sends it as a notice, once per cause a day;
  - the heartbeat: a `note` line while the user config sets no `notify.heartbeat`; else the time of the watcher's last ping and whether it was sent, from `heartbeat.json` in its state folder, which fails when it was not sent, with `watcher.log` saying why and is skipped before the first ([Heartbeat](../docs/watcher/scheduled.md#heartbeat));
  - the repository and issue providers of the user config, and of each repository whose `repos` entry names its own, each marked `(experimental)` where it is ([Config](../docs/watcher/config.md#keys)); a repository's line fails when the loader refuses its config, and the first line when the installed plugin's loader prints no providers;
  - when the user config sets `workers.antigravityToken`, a passing line marking container-sandboxed Antigravity workers `(experimental, untested live)` ([Sandbox](../docs/providers/sandbox.md#the-container-sandboxes));
  - each agent's usage lines with their source (Claude's per cswap account from the plugin's accounts provider while `accounts.claude` resolves to `cswap`, which fails when they cannot be read, as the watcher then holds Claude starts; else the user config's `usage.lines` or the default; skipped while `host.json` sets `usage.enabled` to `false`);
  - a `note` line naming each worker agent (`claude`, `codex`, `antigravity`) that the plugin's usage reader finds signed in (an active account read ok) but the user config's `agents` lacks, where no graded role runs, with the `config set agents` command that adds it (none while `usage.enabled` is `false`);
  - a ruleset in each repository the user config names that the watcher polls (a watch entry, or a `repos` section of a watched owner's repository; none for one switched off with `enabled: false`), read for all of them at once (a `note` line where a private repository answers with GitHub's 403 upgrade message: GitHub Free shows no rulesets of a private repository; one its host answers 404 for fails with the config keys that name it and the `cedarloom config set ... enabled false` command that stops watching it);
  - the watcher;
  - the hooks of each agent with the plugin that the user config's `agents` lists, and of the plugin agent; another agent's hooks get a `skip` line.
- It runs these reads at once, and prints its lines in a fixed order once all are read.
- For the hooks, an agent fails where `config compare` finds the plugin or its hooks off or untrusted there (its `enabled` and `hooks` rows).
- Doctor then runs each hook the agent starts at a session's startup and before its shell tool once, those of one event at once and the startup's first, from the agent's hook file, with planted input, a temporary state folder and a temporary `CLAUDE_PLUGIN_DATA`.
- A hook fails that does not start, exits non-zero, prints output that is no JSON object or writes a `cedarloom: ` warning line to stderr; so does a hook file with no hook.
- While the feature `guard` is on, the guard must refuse the planted `gh pr merge 1 --squash`; while `rules` is on, the startup must add the working rules.
- Then it adds one `note` line of advice per finding about the skills and plugins of Claude Code and Codex, the subagents of Claude Code and the MCP servers of the current folder's `.mcp.json`, in user scope and in the current folder, each with its evidence:
  - `loaded twice: <skill>` (an enabled plugin's skill and a skill folder of the same name for one agent);
  - `stale plugin record: <plugin>@<marketplace>` (its marketplace no longer lists it, or the marketplace or its folder is gone);
  - `no lock entry: <skill>` (a global skill folder without an entry in `~/.agents/.skill-lock.json`: nothing updates it);
  - `record bloat: <plugin>@<marketplace>` (its `local` and `project` records whose project folder is gone, with the count and the folders they sat under);
  - `unused for 30 days: <name>` (a skill, subagent or MCP server with no use in the plugin's usage scan whose file is older than 30 days; the scan runs only while `monitor.scripts` is on and the plugin is installed in the plugin agent, else one `skip` line says use is unknown; doctor keeps a scan's rows in `usage-scan.json` in the watcher's state folder with the UTC day and the plugin version, and reuses them that day while the plugin keeps that version, even once the scan would no longer run).
- It also adds one `note` line per project under `${CLAUDE_CONFIG_DIR:-~/.claude}/projects` whose `memory/MEMORY.md` passes 200 lines or 25 KB, the part Claude Code loads at session start: `auto memory does not fully load: <repository or folder>`, with the lines and bytes that do not load, named by the one repository the usage scan gives the folder's sessions of the last 30 days, else by the folder name.
- Last, it adds one `note` line per third-party skill in `~/.agents/.skill-lock.json` (its `local` ones aside) and per plugin of Claude Code and Codex, CedarLoom's own aside, with its [CedarLoom Directory](https://cedarloom.github.io/directory/) rating: `Directory: <name> (<kind>[ in <agent>], <owner/repo/path>): score <score>, flags <flags>` (or `no flags`), with `installed commit <sha> is not the rated <sha>` where the plugin's installed commit differs from the one the Directory rated, or `unrated` where the Directory has no record of it, its index entry is not in the Directory's format, or it has no GitHub source.
- Doctor identifies an item as the Directory does, by its repository and path, else by its marketplace and name.
- It reads the Directory's public `index.json` and the record of each installed item the index lists, and caches for a day under `${XDG_CACHE_HOME:-~/.cache}/cedarloom/directory` only the fields it reads from each, once they pass its format checks.
- An index entry counts only with a Directory id, a kind of `skill`, `plugin` or `extension`, and a numeric score; doctor refuses an index with no such entry, and a record with a flag that is not a lowercase, hyphenated name.
- It sends no local file contents, though a record request names an installed item.
- A flag is advice and fails no check; a `skip` line says when the Directory, an item's record or a file that lists installed items could not be read.
- Doctor refuses a record download over 1 MiB and an index over 32 MiB, before reading the rest of its body.
- A skill's lock entry keeps no commit, so a skill gets no commit note.
- A plugin's agents count with their plugin; an agent file outside a plugin records no source and gets no line.
- Exits 1 when a check fails; advice alone exits 0.
- It writes no state but the Directory cache and the day's usage scan, and runs no model.
- `--json` prints one JSON document, `{"checks": [...]}`: each check with a stable `id` (`plugin`, `login`, `login:<issue provider>` (each issue provider on another host than the repository provider's, those of `providers.issueMap` too), `cswap`, `disk`, `claude-code`, `config`, `skipped-candidates` for the advice on skipped model candidates, `usage-lines:<agent>` (`usage-lines` while skipped), `agents` for the signed-in agent note, `ruleset:<owner/repo>`, `watcher`, `hooks:<agent>` (`hooks` when config compare fails), `skills:<kind>:...`, `memory:<folder>` and `directory:skill:<name>` and `directory:plugin:<claude-code or codex>:<plugin>@<marketplace>` (`directory` while the index or a file that lists installed items is not read) for the advice; `ruleset:<owner/repo>` is advice too where GitHub Free hides a private repository's rulesets), a `status` (`pass`, `fail`, `skipped` or `advice`) and its `text`, and a Directory line also its `directory`: `{"source": "<owner/repo/path>" or null, "installedCommit": <sha or null>, "rating": {"id", "score", "flags", "ratedCommit"} or null}`; with the same exit status.

### `cedarloom setup [<path>] [--yes] [--agents <list>] [--plan <file>]`, `cedarloom setup --apply <file>`

Sets up CedarLoom for this computer and the repository whose top folder is the path (the current folder by default), by the plugin's setup scripts, for the agents on PATH, or of those only the ones `--agents` names, comma-separated.

- Read only, it plans: the keys your user config lacks, which it never changes once set: `agents` and the model roles `skills/setup/scripts/agents.mts` proposes as balanced for those agents, shown with its strict proposal, which `config set` writes (`claude`, `codex`, `agy`, `opencode`), and, with `claude` among them, the repository's `watch` entry with the folder as its path where no entry names it and owner discovery misses it (no owner entry, or a fork); the CedarLoom labels the repository lacks (`skills/setup/scripts/labels.mts`); and as your steps, with `claude` among them, Claude Code's `outputStyle` and `statusLine` where its `settings.json` sets none.
- The plan names each host its `agents` name (`claude`, `codex`, `antigravity`), with its CLI on PATH, that has no install of the plugin at this command's version; applying installs it there, and only there, as `cedarloom update` does at this version (`cedarloom update` run with the version and those hosts handed on, which needs no npm).
- It prints the plan and asks one yes; `--yes` applies without asking, and without a terminal and without `--yes` it applies nothing and says so.
- `--plan <file>` also saves the plan, with its path and agents, in the file; `--apply <file>` makes a new plan for them and applies it without asking when it is the same as the saved one, else applies nothing and exits 1, so what changed since needs a new approval.
- It writes the user config as `config set` does, through the loader's check, with a `.bak` backup, and creates the labels through `labels.mts`; when the user config changed since the plan, it applies nothing and exits 1 (run it again for a new plan).
- Last, it prints the warnings of `skills/setup/scripts/warnings.mts` for the repository, which reads its newest release itself, and that a machine other people use needs a sandbox or a separate OS user.
- A config the loader refuses, a folder without `.git` or an origin that names no supported repository, no such agent on PATH or a failed provider read plans nothing and exits 1.

### `cedarloom accounts [--json]`

Prints each agent's accounts as its accounts provider of the user config (`accounts.<agent>`, [Accounts providers](../docs/providers/accounts.md)) reads them now, one row per account: its opaque id, whether it is active, its status (`off` where the switcher holds it out), its 5-hour and 7-day use with their reset times (UTC), the usage lines in force and when it was read, with each model's own 5-hour/7-day use below it. Then each agent that shows no account: why its reading is unknown, or that it has none.

- It runs each agent's usage reader, as the watcher's capacity check does, so it waits up to that read's limit of 20 seconds.
- The id is the provider's opaque account id (`1`, `2` for cswap; `signed-in`; an account key for Codex; `api-keys` for OpenCode), never an email address: an id that holds one prints as `#` and the account's place in the reading.
- The lines are the account's own where its provider gives them (cswap), else the user config's `usage.lines` or the default; `from` names which.
- `--json` prints one JSON document, `{"agents": [{"agent", "provider", "reader", "vendor", "state": "read" | "unknown", "why", "accounts": [{"id", "name", "active", "disabled", "kind", "status", "readAt", "fiveHour", "sevenDay", "models", "lines": {"fiveHour", "weekly", "from"}}]}]}`. A window is `{"pct", "resetsAt"}` or `null` where the reading has none; `reader` names the agent's usage reader: the command it runs (`cswap`, `agy usage`, `codex-auth`), `opencode` for OpenCode, which reads none; `kind` is `"api-key"` for an account that pays per use and has no usage windows (cswap's `api_key`, OpenCode's keys), else `"subscription"`; `name` is the account's name in its provider (cswap's alias), `null` where it gives none or where it holds an `@`; `models` holds each model's own `fiveHour` and `sevenDay` windows by its name, with `group`, the quota group whose windows it shares (Antigravity's model groups), `null` where the model has its own; `vendor` is the company the agent's accounts sign in with (`anthropic`, `openai`, `google`), `null` for OpenCode; `readAt` is `null` where the reader gives no age; `why` is there only on an unknown reading, whose `accounts` is empty.

### `cedarloom usage [--json]`

Prints each agent's accounts with their 5-hour and 7-day use in percent, each window's reset time (UTC) and the usage lines in force, one row per account, from the last reading the watcher's agent capacity check kept in `usage-samples.json` in its state folder, and the time of that reading.

- An account shows as its number, as `doctor` prints cswap's accounts, else as its place in the reading.
- The lines are the account's own where its reader gave them (cswap), else the user config's `usage.lines` or the default; `from` names which (`account`, `user` or `default`).
- An agent shows once the watcher has kept a reading of its signed-in account with both windows, so Antigravity, which reads model windows only, never shows.
- It reads these two files only, runs no usage reader and calls no network.
- Without a samples file it prints that none is kept and exits 0.
- `--json` prints one JSON document, `{"agents": [{"agent", "readAt", "accounts": [{"account", "fiveHour": {"pct", "resetsAt"}, "sevenDay": {"pct", "resetsAt"}, "lines": {"fiveHour", "weekly", "from"}}]}]}`, with times in ISO 8601 and `resetsAt` `null` where the reading has none; `agents` is empty without a samples file.
- A corrupt samples file exits 1.

### `cedarloom mishaps [--json]`

Runs the plugin's `mishap.mts list` and prints the [mishap log](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/rules.md#mishap-log) by cause: its Seen count, slug and status.

- `--json` runs `mishap.mts list --json`, which prints per cause its slug, kind, status, status date, Seen dates, the repository of each Seen line and, for an accepted or done cause, its Seen rates before and after the status date ([Mishap trends](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#mishap-trends)); never its text or cost.

### `cedarloom health [--json]`

Runs the plugin's `health.mts`, which checks each part of CedarLoom from the watcher's state files and the machine, with no model call. Each check has an `id`, an `area`, a `status` (`ok`, `warn`, `fail` or `unknown` where it could not be read), its `value`, its `threshold` and the `command` that looks further.

- Areas: `watcher` (alive, last poll age, poll duration), `throughput` over 7 days (merges per day, median hours to merge, follow-up rounds per merged task, failed runs), `queue` (oldest ready wait, stale claims), `branches` (each watched default branch red, the release pull request red or behind its branch too long), `resources` (CPU use against `cpu.holdPct` of `host.json`, free memory, leftover containers (running containers while no worker runs, other projects' included), orphan processes), `bugs` (one error pattern of the watcher log, one reason of repeated job failures), `tokens` (the most a task spent against the median) and `app` (its startup, the 95th percentile of its render time and of its API route latency, and its client errors, of the last 24 hours, from the `app-metrics.jsonl` the app writes in the state folder; `unknown` where the app has not run).
- `--json` prints `{"schema_version", "at", "checks": [{"id", "area", "status", "value", "threshold", "command", "since", "fix"}]}`; `since` is when the check's status last changed, `fix` what to do about it or `null`.

### `cedarloom todo [--json | --script <file>] [--refresh]`

Lists the open steps only you can take, one line each with the reason it is open: a repository host login, or that of an issue provider on another host, with the page on [providers](https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support), a released plugin version that is not installed (`cedarloom update`), a host the user config's `agents` name, with its CLI on PATH, without the plugin at this command's version (`cedarloom update`; its workers load their host's own install), a watcher that is not running, a green pull request with merge state `CLEAN` that the watcher leaves to you (labelled `cl:needs-human`, from a fork, a release pull request of release-please or changesets, or in a repository where `merge` is off, by the user config and the `cedarloom.json` of its default branch), for `cedarloom merge`, or with its page when it is labelled `cl:needs-human`, a `cl:needs-human` pull request it cannot merge (a conflict, review threads), which you take by hand, an open issue of a watched repository labelled `cl:needs-human` or `cl:needs-decision` and not `cl:deferred`, and each step the running watcher left to you in `notes.json`, as a failed push-only run on a default branch with its workflow and run page, or a red default branch whose fix is used up, with its checks page ([Red default branch](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/follow-ups.md#red-default-branch)).

- The steps that unblock the most open issues come first: an issue step by the open issues it blocks, a pull request step by the sum of those each issue it closes blocks (the issue provider's blocking issues, read at once), and the reason ends with `; unblocks <n> issue(s)`. The steps of this machine stay ahead, and equal ones keep the order above.
- An open issue labelled `cl:needs-human` or `cl:needs-decision` is an `owner-issue` step, with its title as the reason and its page; the newest 100 issues of each label and repository are read, the reads at once.
- For one the host blocks (merge state `BLOCKED`), the reason names each unmet rule of its base branch (unresolved review threads with their count where the rules require thread resolution, a required review missing or changes requested, a required check not green, a commit without a verified signature) from the branch's rules and the review threads: on GitHub by its rulesets and classic branch protection; a read that fails, and a rule source the login may not read, is named in the reason.
- Where the watcher would label a `cl:needs-human` pull request again at its merge gate, as it changes a sensitive path (one of the plugin's built-in paths and names, one of `sensitivePaths` below `needsHuman` never, or a path no command could quote; not from a fork or a release pull request, `merge` on), its `merge` or `needs-human` step says `comes back after removal: changes <paths>; merge or close it yourself`, with at most 3 paths and a count of the rest: removing the label does not help.
- The plugin's watcher script matches the changed files read (first 100 from `pulls.json`, all from a live read), each by its new path, without the links of the base branch the watcher follows; where none matches and the pull request changes more, the step says how many it read and that the label may come back.
- It covers the watched repositories (each with a `watch` entry, and the repositories of `watch.owners` as the watcher picks them), and the newest 100 open pull requests of each, with a warning for a repository that has more.
- Without `--refresh`, it takes a repository's open pull requests from the watcher's `pulls.json` while that entry is younger than two polls (6 minutes), and run heads from `run-heads.json`.
- `--refresh` and older or missing entries read the host live, through the installed plugin's `packages/providers/src/call.mts`: each repository's open pull requests, then the `cedarloom.json` of the repositories with a possible step and the changed files of those that may be a step (labelled `cl:needs-human`; else no draft, and from a fork, a release pull request, or in a repository where `merge` is off); its reads run at once, at most 4 provider processes at a time.
- `--json` prints `{"steps": [...]}`: each step with its `kind`, `target` (`owner/repo#number`, the key of the watcher's line for its step, as `owner/repo main push-only` or `owner/repo main red fix`, empty for this machine), `reason`, its `command` (an argv) or `page` (a URL to take it by hand; a `merge` step labelled `cl:needs-human` has its page), `sensitive`, every changed path read that brings the label back, where there is one, and `unblocks`, the open issues it unblocks, where there are any.
- `--script <file>` writes one bash script: each step runs `cedarloom todo --check <kind> [<target>]` again, skips when it is no longer open, asks y/N before it runs the command, and reports a failure without stopping the run; it leaves the `merge` steps with a command to `cedarloom merge` and prints their count; the steps to take by hand are checked again the same way and printed at its end when still open, and it exits 1 when a step failed.
- A repository or check that cannot be read prints a warning and exits 1 with the other steps.

### `cedarloom tasks [--json] [--since <time>]`

The watcher's [task records](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#task-records), from the queue or claim of an issue to the merge or close of its pull request, oldest first: per task its outcome, start and end, red and green CI rounds, review findings by severity, follow-ups, questions, tokens and [score](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#task-scores).

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the tasks that ended since then or have not ended.
- `--json` prints the records with each phase's start and end, each job's effort, the CedarLoom version that ran it, its tokens per agent, model, account and subagent mark, its failed and repeated tool calls and why it failed or was stopped, and the task's score, [phase shares](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#phase-shares), tokens apart (its main sessions', its subagents' and its cache reads) and `waits`, its hours per wait cause (`queue`, `owner`, `ci`, `limit`).
- It reads the watcher's `tasks.jsonl` and the feature `scores` of the CedarLoom config ([Features](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/index.md#features)), and nothing else.

### `cedarloom choices [--since <time>] [--json]`

The [defaults the watcher took](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#choices) in place of asking you, at `needsHuman` `elevated`, `critical` or `never`, newest first: per default its time, task (`owner/repo#n`), risk class, the level that took it, the loosest level that still asks, the choice, the reason and the link of the comment that says it.

- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the defaults taken since then.
- `--json` prints them as a JSON array.
- It reads the watcher's `choices.jsonl` and nothing else.

### `cedarloom history [--json] [--since <time>] [--repo <owner/repo>]`

What was done and what happened, newest first: per entry its time, `kind`, `actor`, repository, command, target, outcome and reason.

- `kind` `action`: a write command of this command (`config set`, `flow save`, `triggers enable`, `cap`, `queue move`, `gate`, `answer`, `ext add` and the other commands that edit the config, a queue, a task or an extension), recorded once it ended; `actor` is `cli`, or `app` when `CEDARLOOM_ACTOR=app` is set, which the app does on each command it runs. `outcome` is `ok` or `refused`, with the first line of the refusal as `reason`. A config write also has `config`: `scope`, `key` as `config set` takes it, and the values `before` and `after`; for a secret key (a name holding `token`, `secret`, `key`, `password`, `credential`, `webhook`, `topic` or `url`) or a value holding a URL with a path both are `null` and `redacted` is `true`.
- `kind` `task` and `choice`: the watcher's [task events](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#task-records) and [defaults](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#choices), `actor` `watcher`.
- `--since` (`<number>` and `m`, `h` or `d`, or a date) keeps the entries since then; `--repo` those of one repository.
- `--json` prints them as a JSON array.
- It reads `actions.jsonl`, `tasks.jsonl` and `choices.jsonl` in the watcher's state folder and nothing else. The daily cleanup deletes the actions older than `watch.logDays`.

### `cedarloom measures [--json] [--since <time>] [--by day|week | --rows] [--repo <owner/repo>]... [--owner <owner>]...`

Runs the plugin's `packages/monitor/src/kaizen.mts`, the measures script of the kaizen skill, and prints its [kaizen measures](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#kaizen-measures) of the window from `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days by default) to now: tokens per merged change, first-try rate and the others, one per line.

- `--by day` or `--by week` prints each measure per UTC day or week from Monday, one column per period by its start, the first and last cut to the window.
- `--rows` prints one row per job that ended in the window, with its task, why it failed or was stopped, tokens, tool calls, the task's outcome and score, and its rubric scores.
- `--repo` and `--owner`, each repeatable, narrow every output to those repositories.
- `--json` prints the script's JSON as it is: one object, an array of them per period, or an array of rows.
- A refusal of the script is printed and exits 1.

### `cedarloom scores [--json] [--since <time>] [--repo <owner/repo>]... [--owner <owner>]...`

Runs the plugin's `score.mts report` and prints the [rubric scores](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#rubric-scores) of `scores.jsonl` graded in the window from `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days by default) to now: a table per scorer, one row per UTC day with a graded run, with its graded and passed runs and their rate, then the failed runs, newest first, each with the judge's reason, then the judge's and kaizen's tokens of the window.

- `--json` prints the script's JSON: `window`, `tokens` (`judge` and `kaizen`, each with `input`, `output`, `cacheWrite` and `unread`), `scorers` (each `scorer` with its `days`: `day`, `graded`, `passed`) and `failed` (each `at`, `scorer`, `label`, `score`, `reason`, `repo`, `issue`, `pr` and `job`).
- It reads `scores.jsonl` and `improvements.jsonl`.
- A refusal of the script is printed and exits 1.

### `cedarloom score <owner/repo#n>... [--dry-run] [--json]` and `cedarloom score --unscored [--since <time>] [--repo <owner/repo>] [--dry-run] [--json]`

Runs the plugin's `score.mts --task` and grades the jobs of each task named, the issue or pull request (up to 50), with the [rubric scorers](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#rubric-scores): each ended Claude Code worker job of it in `tasks.jsonl`, at any age and without the sample, by each scorer not yet graded for it, appending its rows to `scores.jsonl`. `--unscored` takes in place of the list each finished task none of whose jobs has a row in `scores.jsonl`, since `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days back by default) and of `--repo` only where given.

- A task refused while `features.judge` is off for its repository is reported as refused, and the others are graded.
- `--dry-run` calls no judge and prints each task's jobs with their scorers and the estimated input tokens, the prompt's characters over 4, and their sum.
- `--json` prints the script's JSON. For one task: `task` with `jobs` (`job`, `scorers`, `tokens`) and `tokens` for a dry run, else `task` with `rows`, the rows it wrote. For several tasks or `--unscored`: `tasks`, each of those objects or `task` with `error`, the refusal, and for a dry run `tokens`, the sum.

### `cedarloom improvements [--json] [--since <time>]`

Runs the plugin's `packages/monitor/src/improve.mts report` and prints the causes the kaizen skill ranked ([Improvements](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#improvements)) in the window from `--since` (`<number>` and `m`, `h` or `d`, or a date; 7 days by default) to now, the newest row of each cause, by score: its score, the cause, the state and URL of the plan that holds it, and the rank's reason under it, then the plans counted by state.

- `--json` prints the script's JSON: `window`, `causes` (each `cause`, `surface`, `runs`, `severity`, `score`, `proposal`, `reason`, `change` and `issue`: `number`, `url` and `state` (`open` or `closed`), or `null`) and `counts` (`open` and `closed`).
- It reads `improvements.jsonl` and, with one `gh issue list`, the `cl:from-improve` plan that holds each cause's title in CedarLoom/cedarloom.
- A refusal of the script is printed and exits 1.

### `cedarloom kaizen improve <read|group|rank|file> [args...]`

Runs the plugin's `packages/monitor/src/improve.mts` backend (`read`, `group`, `rank` or `file`, or `--help`) and forwards all arguments, output and exit code directly.

- `read`, `group`, `rank` and `file` require `features.kaizen` on in the user config.

### `cedarloom lint [<path>] [--json]`

Runs the `audit` skill's `lint.mts` of `@cedarloom/skills` over the agent instruction files of the repository folder (the current folder by default), offline: the files of `include` in its `.github/token-budget.json`, else CLAUDE.md, AGENTS.md, `.claude/` rules, skills, agents and commands, plugin skills and agents and `docs/agents/`.

- Errors: an unknown or unreadable front matter key or value of a skill, agent or command, a plugin agent key Claude Code ignores or link outside `${CLAUDE_PLUGIN_ROOT}`, a dead link, anchor or `@import`, a CLAUDE.md beside an AGENTS.md it does not import, and a command in code that runs a script no `package.json` of the repository has (workspaces included; `run` of npm and pnpm, and `test`) or a package manager no lockfile or `packageManager` names, outside plugin folders, whose instructions run in other repositories, and outside lines that forbid it (never, do not, must not).
- It also reads the hooks of `.claude/settings.json` and `.claude/settings.local.json`, git-ignored too, and each plugin's `hooks/hooks.json` and manifest `hooks`: errors are a file that is no JSON, a hook event or tool matcher in another case, a matcher that is no regular expression and a `${CLAUDE_PROJECT_DIR}` or `${CLAUDE_PLUGIN_ROOT}` hook script or hooks file that does not exist; an unknown event or a matcher no built-in tool matches is a warning.
- Warnings: a skill name other than its folder or outside lowercase letters, digits and hyphens (the Agent Skills format, which Codex reads), a backticked path that does not exist, a CLAUDE.md or AGENTS.md over 200 lines, a SKILL.md over 500, and code that uses `--no-verify`, force-pushes (`--force-with-lease` passes) or pipes a download into a shell, unless its line forbids it (never, do not, must not).
- It prints one line per finding and exits 0 when clean or with warnings alone, 1 on an error and 2 on a usage error.
- `--json` prints `{ "files", "errors", "warnings", "findings" }`, each finding with its `level`, `rule`, `file`, `line` (null for the whole file) and `message`.

### `cedarloom report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--hash-projects] [--json]`

The [usage report](https://github.com/CedarLoom/cedarloom/blob/main/docs/monitor.md#usage-report): runs the plugin's `scan.mts`, which prints the table of the most used tools, skills and subagents of your sessions.

- `--json` runs its `report.mts` instead, which prints the usage data as one JSON document, `{"scan", "mishaps", "tasks", "held"}`.
- A refusal of the script is printed and exits 1.

### `cedarloom bench init`

The bench's first step, in a clone: runs the plugin's `bench.mts`, which writes your `default` suite of the clone's repository, 12 tasks `bench suggest --pick 12` picks, with the build role's candidate of each agent that runs a worker in `workerPermissionMode`.

- It prints each task's checks, the runs `bench run` plans and, while `features.bench` is off, the command that turns it on; it never turns it on.
- It refuses to replace your `default` suite ([Bench](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#bench)).

### `cedarloom bench run [<suite>] [--task <title>]... [--config <agent>:<model>[:<effort>]]... [--grade fast|standard|frontier] [--effort <level>[,<level>]...] [--mode replay|flow] [--flow <template>] [--k <n>] [--split dev|heldout|all] [--risk routine|elevated|critical] [--compare <version>] [--dry-run [--json]]`

Runs the plugin's `bench.mts` in the current repository: each task of the suite (a suite name, the repository's suite of that name, else yours; a suite file; the first of `bench.suites` without one) in the split, `dev` by default (the tasks without `split:heldout`; `heldout`: the held-out tasks; `all`: every task) and, with `--risk`, of that risk class (a task without a `risk:` tag is `routine`), in each of its configurations `k` times (`bench.k` by default), and with `--compare` also each Claude Code configuration pinned to that CedarLoom tag, branch, commit or `pull/<n>`, each run a Claude Code, Codex or Antigravity worker in a new clone at the task's commit, stopped unsolved at the suite's token cap and graded by the task's checks.

- `--task` (repeatable) runs only the named tasks: a task's title, an `owner/repo#n` one in any case, whatever its split. It refuses a name the suite lacks, and `--split` beside it.
- `--config` (repeatable) runs these configurations in place of the suite's; `--grade` runs, for each agent of the suite's configurations, the model and effort `grades` names for that grade. Give one of them. `--effort` takes one effort or a comma list (`--effort medium,high`) and runs each configuration in each listed effort its agent takes, so two models and two efforts plan four configurations; an effort no configuration takes is refused. Each configuration is checked as a worker takes it.
- `--mode replay` runs each configuration as one worker session; `--mode flow` runs each as a flow run of `--flow` (`builtin/build`; without it, the configuration's own flow, else `builtin/build`) through the watcher's flow runner, with no forge ([Bench](../docs/plugins/bench.md)). Without `--mode`, a configuration with a `flow` field runs as a flow run.
- `--dry-run` prints the planned runs and starts none; with `--json` it prints `{ "suite", "tasks", "configurations", "k", "runs", "estimate" }`, where `estimate` holds `tokens`, the median tokens of each configuration's earlier error-free, uncontaminated runs of the suite in the same repository times its planned runs, and `unestimated`, the configurations with no earlier run.
- It runs by hand whether `bench.auto` is on or off.
- Before the first run it refuses a suite with a task whose checks pass at its start or fail at its merge.
- It appends each run to `bench.jsonl` and prints a matrix of tasks by configurations, then each cell's pass@k, pass^k, tokens per solved task by agent and account, and wall time ([Bench](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#bench)).
- It starts no run once its runs have spent `bench.maxTokens`.
- It needs `features.bench`, off by default, as it spends your usage ([Config](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#keys)).

### `cedarloom bench add <owner/repo#n> [--suite <name>] [--scope user|project] [--dry-run] [--json]`

Runs the plugin's `bench.mts`, which reads the issue with `gh` and adds it to the suite (`default` unless named) as a task: its repository, its body as the prompt, the `Check:` commands of its Done when items as the checks, the base commit of the merged pull request that closes it as the start, its merge commit as the merge, its test files as the files that grade a run, and its kind, size, risk class (its `Risk` line, `routine` without one) and split as tags: one task in three, chosen by a hash of its title, `split:heldout`, the others `split:dev`.

- `user` (the default) writes your suite folder, `$XDG_CONFIG_HOME/cedarloom/bench/`; `project` writes `.cedarloom/bench/` in the current repository.
- It refuses an issue without a `Check:` command or a merged pull request, and one whose prompt lacks a string, pattern, exit code or path that its graded tests assert, naming why; the reference files are read at the merge commit in the current clone, which must hold it. It prints the checks it added ([Suites from finished tasks](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#suites-from-finished-tasks)).
- `bench add --dry-run` writes nothing and prints what it would add.
- `--json` prints `{ "file", "task", "reason" }`: the suite file, the task with its tags, checks and start commit, and the reason `bench suggest` gives it (`null` when the watcher's task records hold no merge of it).

### `cedarloom bench remove <owner/repo#n> [--suite <name>] [--scope user|project]`

Takes the issue's task out of the suite; it refuses the suite's last task.

### `cedarloom bench list [--json]`

Prints the suites of your suite folder and the current repository's, each with its tasks, their repository (`unknown` without one) and their tags.

- `bench list --json` prints an array of each suite with its `scope` (`user` or `project`), `file`, `name`, `configurations`, `tasks` and `tokenCap`, or for a suite file the bench refuses its `scope`, `file` and `error`; either way a refused file exits 1.

### `cedarloom bench screen [<suite name or file>]`

Runs the plugin's `bench.mts`, which lists the strings, patterns, exit codes and paths that the tests a task's checks run assert and its prompt does not contain ([Suites from finished tasks](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#suites-from-finished-tasks)). A reviewer's further gaps print as advisory; the verdict is stored per task and screen version.

- It exits 1 when a task has such a missing fact. A task without reference files is not screened.
- It reads the reference files at each task's merge commit in the current clone, which must hold it, and needs no `features.bench`: it spends no worker run.

### `cedarloom bench rescore [<suite>] [--missing] [--scorer checks|findings]`

Runs the plugin's `bench.mts`, which grades the suite's retained runs again with no worker run: `checks` runs each task's checks on a clone at its start with the run's retained diff applied, `findings` has the review and judge read the diff again ([Retained trials](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#retained-trials)).

- A run is graded again by a scorer where its line has no grade of it, and without `--missing` also where the task's checks, or the review, changed since the grade. A second call with nothing new changes no line of `bench.jsonl`.
- `--scorer` grades one scorer only; both without it. It prints how many runs it graded again.
- It needs `features.bench`.

### `cedarloom bench clean`

Runs the plugin's `bench.mts`, which removes the kept trials of every suite (`bench.retainTrials`, [Retained trials](../docs/plugins/bench.md#retained-trials)) last written more than 14 days ago, and prints how many.

### `cedarloom bench report [<suite>] [--since <t>] [--latest]`

Runs the plugin's `bench.mts`, which reads `bench.jsonl` (with `--latest`, each suite's newest suite run per repository alone) and prints, per risk class, each configuration's solve rate (the mean over tasks of each task's solved share) with its standard error clustered by task and a 95% interval, and for two configurations on the same tasks their paired difference with its interval, `not separable` when it holds 0 ([Bench report](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#bench-report)).

### `cedarloom bench promote [<suite>] [--json]`

Runs the plugin's `bench.mts`, which prints, per risk class of the suite's held-out runs, each configuration's solve rate with its 95% interval, tokens and minutes per solved task and its verdict against the best; the pick, the cheapest configuration as good as the best, or the `k` that would decide it; and the `cedarloom config set models.build.<risk>` and `models.review.<risk>` lines a decided pick suggests, which it never runs ([Bench promote](https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/bench.md#bench-promote)).

### `cedarloom bench suggest [--repo <owner/repo>] [--pick <n>]`

Prints the merged tasks of the current clone's repository (or of `--repo`) in the watcher's task records whose issue `bench add` would take and no suite holds, only one of titles that read alike, by kind and size, several tries and the lowest task scores first, then the newest, with each row's reason in `WHY`.

- `bench suggest --pick <n>` picks a representative set of n: kinds and sizes in proportion, each kind and each size at least once while n allows.
- It adds none.

### `cedarloom ext add <git url | catalog id> [--commit <sha>]`

Fetches one commit of an extension repository into the user-scope store (`$XDG_STATE_HOME/cedarloom/extensions/<id>`, or `extensions/<id>` of an absolute `$CEDARLOOM_STATE_DIR`) via the plugin's `ext.mts`, validates `cedarloom-extension.json` from git's object database, and records it in `extensions.json` as not approved.

- Accepts `https://`, `ssh://`, `file://` or scp-like URLs without embedded credentials, or an extension `id` from the approved catalog (`packages/extensions/src/extension-catalog.json`).
- Without `--commit`, pins the catalog entry's commit (for a catalog id) or the remote `HEAD` (for a URL); with `--commit`, requires a full 40- or 64-character hex commit id. A given commit, the catalog's included, installs only when a branch or tag of the source holds it: GitHub serves any commit of a repository's fork network by its id, and a commit only a fork holds is refused with exit 1. A commit that is no branch or tag tip has the source's branches and tags fetched once, with their whole history, into a temporary repository in the store that is removed after.
- Fetches and checks out with hooks, submodules and filters off; nothing from the extension runs at `add`.
- Follows your git config's `url.<base>.insteadOf` rewrites: an https or ssh URL may be fetched over either, a `file://` URL over file alone, and a rewrite to any other transport is refused. `extensions.json` records the URL as typed.
- Refuses an extension id already in the store, a catalog id whose manifest `id` does not match, a symbolic-link or oversized manifest, or any manifest contract error, leaving nothing behind.

### `cedarloom ext list [--json] [--catalog]`

Prints each installed extension from `extensions.json` (`id`, `version`, `commit`, approval state, catalog status, `source` and contributions), or `No extensions.` when none are installed.

- `--json` prints an array of `{ id, version, source, commit, approved, catalog, contributions, views, actions, settings }`, sorted by `id`, where `catalog` is `match`, `different-commit` or `unlisted`, each view and setting carries optional `slot`, each action carries `view` or `slot` plus optional `when`, `row`, `input`, `timeout` and `reply`, and `granted`, whether the app runs it without asking ([`ext grant`](#cedarloom-ext-grant-id-action---commit-sha)), and each setting carries `value` when stored.
- `--catalog` prints the approved catalog entries sorted by `id` (as JSON with `--json`), or `No catalog extensions.` when empty.

### `cedarloom ext approve <id> [--yes | --confirm <id>]`

Prints the installed extension's `source`, pinned `commit`, catalog status, description and every contribution, then marks that commit approved in `extensions.json` (`approved: true`, `approvedAt`, `approvedCommit`).

- For an exact catalog match (matching `id`, `repository` and `commit`), accepts one confirmation (`y`/`yes` on a TTY, `--yes`, or `--confirm <id>`).
- For anything else (unlisted, different repository URL or different commit), prints a warning, refuses `--yes`, and requires typing `<id>` back on a TTY or passing `--confirm <id>`.
- Refused by the guard in agent sessions so only the owner approves outside code.

### `cedarloom ext update <id> [--commit <sha>]`

Fetches the remote `HEAD` (or given full 40- or 64-character hex `--commit`, which a branch or tag of the source must hold, as for `ext add`) from the extension's stored `source`, validates `cedarloom-extension.json` (requiring the same `id`), swaps the store folder atomically when the commit or manifest changed, and resets `approved` to `false` (clearing `approvedAt` and `approvedCommit`) and drops the extension's grants.

- When already at that commit with the same manifest and store folder present, reports already up to date and leaves `extensions.json` unchanged.

### `cedarloom ext set <id> <key> <value>`

Validates the JSON text `<value>` against the JSON Schema of `<key>` in the installed extension's `settings` list and stores it under `$XDG_STATE_HOME/cedarloom/extensions/settings.json` (mode `0600`).

- Refuses undeclared keys, invalid JSON, values that fail the setting's schema, or settings whose schema marks them secret (`writeOnly`, `secret`, `x-secret`, or `format: "password"`), writing nothing.

### `cedarloom ext grant <id> <action> [--commit <sha>]`

Lets the app run an action of an approved extension on a click, without its confirmation, and records that in `$XDG_STATE_HOME/cedarloom/extensions/grants.json` (mode `0600`) with the approved commit. The app's confirmation has the same choice as **Do not ask again for this action**.

- The grant holds for that commit only: an `ext update` to another commit drops it, and the app asks again. With `--commit <sha>`, the grant is refused unless the extension is installed at that commit; the app passes the commit its list showed.
- Refuses an extension that is not approved, an action it does not declare, and an action with `input` or `timeout`, which the app asks before each run.
- Refused by the guard in agent sessions, as `ext approve` is, which also refuses a write to `grants.json` and `extensions.json`. `ext list` names the granted actions, and Plugins, Installed in the app lists them with Revoke. A `grants.json` that cannot be read hides no extension: `ext list` still lists them, with no action granted, and prints the file's error on standard error; `ext grant`, `ext revoke`, `ext update` and `ext remove` refuse and leave the file as it is.

### `cedarloom ext revoke <id> <action>`

Removes the grant of an action from `grants.json`, so the app asks before each run of it again; exits 1 when it has none. `ext remove` drops every grant of the extension.

### `cedarloom ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json]`

Runs a command or action declared in the approved extension's `cedarloom-extension.json` as a child process without a shell, verifies its stdout is JSON matching the entry's `output` schema, and prints the validated JSON.

- When an action declares an `input` JSON Schema, `--input <json>` is required and validated against `input` before any code runs; valid input is passed as one JSON text argument after the action's `argv`. Passing `--input` to a command or an action without `input` is refused before any code runs.
- When an action declares a `row` (the key column of its table view, or `"id"` on `accounts.row`), `--row <json>`, the row's key as a JSON string or finite number, is required, and the action gets one JSON text argument after its `argv` instead of the bare input: `{"row": <key>}`, plus `"input"` when it declares one. Passing `--row` to a command or an action without `row` is refused before any code runs.
- An action runs only with `--confirm`, the owner's confirmation of this run, or where it is granted at the approved commit (`ext grant`); otherwise it is refused before any code runs, as is an action with a grant of another commit, or one that takes an `input` or has a `timeout`, which no grant covers. A command needs neither. The guard refuses `--confirm` in agent sessions; the app passes it when its confirmation was given.
- With `--commit <sha>`, refuses an extension installed at another commit before any code runs; the app passes the commit its list showed.
- Refuses unapproved extensions, mismatched `approvedCommit`, modified or untracked store folders, tampered manifests, or symlinked executables before running any code.
- Passes only an allowlist of environment variables (`PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR`, `TZ`, plus `GIT_TERMINAL_PROMPT=0`); no GitHub, agent or provider tokens are forwarded.
- Passes the extension's validated settings from `$XDG_STATE_HOME/cedarloom/extensions/settings.json` (or `{}` when unset) as JSON on stdin.
- Runs the process in its own process group, kills the group when the command finishes, times out (30 seconds) or exceeds the stdout cap (1 MiB), or when `ext run` gets `SIGINT`, `SIGTERM` or `SIGHUP`, and refuses non-JSON or schema-failing output.
- An action that declares `timeout` (1 to 3600 seconds) runs up to it and prints JSON lines as they come: `{"progress": text}`, `{"ask": text}` and, last, `{"output": value}`, its checked output. Where it declares `reply`, each line on standard input must be JSON that passes `reply`, and is passed on to it ([Long-running actions](https://github.com/CedarLoom/cedarloom/blob/main/site/docs/extensions.mdx#long-running-actions)).
- These limits are not a sandbox: the process runs as you, with your files and your network.

### `cedarloom ext view <id> <view> [--json]`

Prints the data of a view of an approved extension as `ext run` prints its command's output, for the app to draw ([Scheduled refreshes](https://github.com/CedarLoom/cedarloom/blob/main/site/docs/extensions.mdx#scheduled-refreshes)).

- For a view with `refresh`, it prints the output the watcher's last refresh kept in `$XDG_STATE_HOME/cedarloom/extension-views/<id>/<view>.json` while that is younger than twice the interval and of the approved commit and settings that are current.
- Otherwise, and for a view without `refresh`, it runs the view's command at once with the `ext run` checks and limits, holding the store's lock, and waits up to 45 seconds for a change of the store or a refresh to finish; a view with `refresh` keeps that output.

### `cedarloom ext remove <id>`

Deletes an extension's record from `extensions.json`, its folder from `$XDG_STATE_HOME/cedarloom/extensions/` and its views' kept outputs from `$XDG_STATE_HOME/cedarloom/extension-views/`.

- Exits 1 when the id has neither a record, a folder nor kept view outputs; removes an orphan folder or kept outputs left without a record, as after a removal that failed while it deleted them.

### `cedarloom backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]`

Fetches every issue of the repository in scope through its configured issue provider (`packages/watcher/src/backlog.mts`) into `.cedarloom/backlog/inventory.json` (or `inventory.partial.json` when a fetch stops early).

- `--state` filters by `open` (default), `closed` or `all`.
- `--trusted-only` keeps titles, bodies and comments only from authors with write access.
- Stops without a retry on a rate limit and exits 1 when the fetch is incomplete.

### `cedarloom backlog apply --plan <file> [--apply]`

Previews the approved actions of a backlog plan without writing, or applies them through the repository's configured issue provider when `--apply` is given and `.cedarloom/backlog/ledger.json` sets `settings.execution` to `plan-and-apply`.

- Records each applied action in `.cedarloom/backlog/applied.json`, skips actions whose issue changed since the plan, and exits 1 on a refused ledger or any skipped, failed or remaining action.
- In a session the guard judges each approved action of the plan as the issue call it makes ([GitHub](../docs/plugins/github.md#removals-need-your-consent)): `approved` in the plan is no consent to a removal, a body edit or an owner's label.

### `cedarloom backlog propose <file> [--dry-run]`

Validates a backlog proposals file and records `proposal.created` events (`origin: "backlog"`, deterministic fingerprint) directly in `$XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl`, creating zero tracker issues.

- Skips proposals whose fingerprint is already open, filed or dismissed as `wontfix`; one dismissed as `fixed` or `wrong` is recorded again with `recurrenceOf`.
- `--dry-run` prints what would be added or skipped without writing `proposals.jsonl`.

### `cedarloom proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin <origin>] [--json]`

Lists local proposals stored in `$XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl` (open proposals by default).

- Filter by `--status`, `--repo` or `--origin` (`backlog`, `kaizen`).
- A proposal that recurs after one dismissed as `fixed` or `wrong` names that proposal's id in `recurrenceOf`.
- `--json` prints `{"proposals": [...]}`.

### `cedarloom proposals file <id> [--json]`

Files an open local proposal as an issue through its repository's configured issue provider and appends a `proposal.filed` event to `proposals.jsonl`.

- Refuses unknown, dismissed or already filed proposals and exits 1.

### `cedarloom proposals dismiss <id> [--type wontfix|fixed|wrong] [--reason <text>] [--json]`

Dismisses an open local proposal and appends a `proposal.dismissed` event with its `type` to `proposals.jsonl`.

- `--type wontfix`, the default, keeps its fingerprint suppressed across future `backlog propose`, kaizen runs. A dismissal written without a type counts as `wontfix`.
- `--type fixed` (the problem was fixed) or `--type wrong` (its analysis was wrong) lets the next proposal of the same fingerprint open again, with an id of its own and `recurrenceOf` naming the dismissed proposal's id.
- `--json` prints `{"id", "status": "dismissed", "type", ...}`.
- Refuses unknown, filed or already dismissed proposals and exits 1.

### `cedarloom proposals restore <id> [--json]`

Opens a dismissed local proposal again and appends a `proposal.undismissed` event to `proposals.jsonl`; its fingerprint is no longer suppressed.

- `--json` prints `{"id", "status": "open", ...}`, a document of the [JSON contract](#json-contract).
- Refuses unknown, open or filed proposals, and one a later proposal of the same problem replaced, and exits 1.

### `cedarloom flow list [--json]`

Lists every flow template (`*.flow.json`, [ADR 0013](../docs/decisions/0013-flow-templates-and-run-journal.md)) with its layer, file and `planHash`, then every flow chain of the builtin and user folders (`*.chain.json`, [Flow chains](../docs/workflow.md#flow-chains)) with its layer, file and the flows it runs (`chains`), or why one is invalid, and exits 1 when one is. Each `flow` command runs the plugin's `packages/flow/src/flows.mts` as a child process. Templates live in three folders:

- builtin: the plugin's `skills/workflow/assets/flows/<name>.flow.json`, id `builtin/<name>`, read-only;
- user: `$XDG_CONFIG_HOME/cedarloom/flows/<id>.flow.json` (`~/.config` when the variable is unset or not absolute), its gates no looser than the user config's `flow.gates`, and a run in a repository holds it to that repository's local and project `flow.gates` too;
- project: `.cedarloom/flows/<id>.flow.json` at the top of the current folder's git repository, checked tighten-only against the user, local and project config's `flow.gates` and, as it runs at the watcher's points, allowed no script step that is not watcher-safe. An id in both the user and the project folder is the user's: a project template never replaces one of the owner's. Runs follow all three layers: a run takes a project template from the repository's default branch (the pick, which fetches it) and from its worktree (the run), under these checks, so a project template can only add or tighten steps and never loosen a gate; a run whose worktree holds other `.cedarloom/flows` files than the default branch does not start, and a change to the template after the run started ends the run. Every command refuses a link in place of the project's `.cedarloom` or its `flows` folder; the user folder may be a link.

An invalid template, an unknown id or a failed read or write exits 1; bad arguments exit 2. `--json` prints each result as one JSON object. Control and format characters of template text are escaped in either output.

### `cedarloom flow catalog [--json]`

Lists what a template's steps can name, reading no network: each skill that resolves, by name, with the layer it resolves from (`project`, `user`, `external` or `core`, as `flow resolve` takes it), each static script with its `writeAccess` and whether it is `watcherSafe`, the model roles, each instruction file below a layer's `flows/instructions` folder with its layer (`builtin`, `user` or `project`) and SHA-256 (a file a step could not read is left out), and each variable a step's placeholders may name with its class, `safe` or `untrusted`. It looks for skills in the project's and user's skill folders, the `skills` folder of each `@cedarloom/skills` install it resolves from and the plugin's skills; a name that resolves nowhere is left out. A skill folder or `SKILL.md` that is a link, or one resolution refuses otherwise, exits 1, as a step naming it would fail.

### `cedarloom flow show <id> [--json]`

Prints the template, its file and `planHash`, and the extension checks a run in the current folder takes at the flow points: each `ext` step of the config's `flow.points`, whichever template runs. In `extensionChecks`, each has its `point`, `extension` (the id), `check`, `layer` (`user`, `local` or `project`), `attached` (`true` where `ext run` would start the check there: the extension is approved, its store folder holds the approved commit unchanged, and its check names the point) and `why` it runs nothing (`null` where it is attached).

### `cedarloom flow validate <file|-> [--scope user|project] [--json]`

Checks a template file (or stdin when `<file>` is `-`) for that folder (project by default) and prints its `planHash`; it needs no repository unless a step names an instruction file of the project's folder. Each instruction file a step names is read as a run reads it, from that folder's `instructions` folder.

### `cedarloom flow resolve <id> [--json]`

Prints the skill file each skill or merge step resolves to, and the instruction file each instruction step names, each with its layer and SHA-256; a step in a parallel branch is named `<parallel step>/<branch>/<step>`.

### `cedarloom flow preview <file|-> [--scope user|project] [--json]`

Compares the file (or stdin for `-`) with the saved template of its id in that folder: both `planHash` values and the steps added, removed and changed.

### `cedarloom flow save <file|-> --expect <planHash|none> [--scope user|project] [--json]`

Writes the file (or stdin for `-`) to that folder only while the saved template's `planHash` is the one expected (`none`: no template yet); a stale `--expect`, an invalid template or an instruction file a step cannot read exits 1 and makes no folder.

### `cedarloom flow delete <id> --expect <planHash> [--scope user|project] [--json]`

Deletes the template of `<id>` from that folder (project by default) only while its `planHash` is the one expected, and prints `{"id", "scope", "file", "deletedPlanHash"}`. A stale `--expect`, a missing template, a link in its place and a `builtin/` id exit 1; an id that is no template id, or `--expect` that is no `planHash` (`none` included), exits 2.

### `cedarloom run show <runId> [--json]`

Prints one run of the watcher's run journal, `$XDG_STATE_HOME/cedarloom/watcher/runs/<runId>/journal.jsonl`, by its run ID: a take records its claim in a run under the job's ID, and a merge held at grade high its owner gates in the journal of the flow run that holds the pull request.

- Without `--json`: its status and outcome, template, risk, task, start and end, steps, claim, verdicts, gates (each by kind, status and head) and artifact count.
- `--json` prints `{"state": ..., "events": [...], "recoveredTail": ...}`: the run's state as the journal reduces its events, with each time in UTC (`Z`), the events in order as the journal holds them, and whether a torn last line was left out. Control and format characters in either output are escaped.
- `state` also carries `headSha` (the head of the run's pull request that the watcher last saw, else `null`) and `batch` (`{ "issues": [...], "hardFiles": n }`: the other issues the run builds with its own as one [batch](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/batch.md) and the most files its diff may change, else `null`); the text output names them in a `batch:` line.
- Each verdict in `state.verdicts` carries `current`: `true` when it holds at the head of the run's pull request that the watcher last saw (`pulls.json`), given on that head's tree and merge base or carried over a clean merge of the pull request's base branch, as the merge check reads it; `false` when not; `null` for a run without a pull request, or where that head or the repository's clone cannot be read. It says where the verdict was given, not whether the merge check counts it: that also takes its reviewer's newest verdict, a value other than `void` and the gates of the pull request's risk class.
- An unknown run, a journal with only a torn line, or one it cannot read, exits 1; a run ID outside `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` exits 2.

### `cedarloom run list [--since <time>] [--json]`

Prints each open run of the watcher's run journal and, with `--since` (`<n>m`, `<n>h`, `<n>d` or a date), each run that ended since then. A run folder without a started run is left out.

- Without `--json`: a line per run with its ID, status, task and current step, and a line on stderr per run it cannot read.
- `--json` prints `{"runs": [...], "unreadable": [...]}`. Each run holds `runId`, `repo`, `tracker` (the outside tracker whose issue it is, `null` for one of `repo` itself), `issue`, `pr`, `template`, `risk`, `step` (an open run's newest running step, else `null`), `status`, `outcome`, `startedAt`, `endedAt`, `trigger` (the flow trigger that started it, else `null`), `parentRunId` (the run it follows in a chain, else `null`), `chainOf` and `next` (the [flow chain](../docs/workflow.md#flow-chains) it is a link of and the flows it still runs after it, else `null` and none), `agent` (the agent that works it, else `null`), `headSha` (the head of its pull request that the watcher last saw, else `null`), `waiting` (what an open run waits for, as `{"kind", "reason"}`: `"gate"` for an open gate of its running step, or an owner gate at that head; `"question"` for its worker's question that waits for an answer; `"hold"` for the watcher's newest line of the run that says its step's start is held, since its newest step started or ended; `null` for an ended run and while nothing holds it), `steps` (each with `step`, `status`, `startedAt` and `endedAt`), `claim`, `verdicts` and `gates`, as `run show --json` gives them in `state`, each verdict with its `current`. Each unreadable run holds `runId` and `error`. Control and format characters are escaped.
- A `--since` it cannot read exits 2.

### `cedarloom run artifact <runId> <artifactId>`

Writes the bytes of one artifact a run recorded to stdout, found by its ID in the run's journal (`run show --json` lists them in `state.artifacts`), never by a path.

- It refuses, exit 2, an invalid or unknown run ID, an ID the journal does not record, a file that is gone, a link or not a regular file, and a file whose size or SHA-256 is not the recorded one. A journal or folder it cannot read exits 1.

### `cedarloom run log <runId> [--step <id>] [--from <byte>] [--json]`

Reads the output of one worker of a flow run from a byte offset, so a reader can tail it: `output.jsonl` in the job folder of the newest worker of the run (of step `--step`, if given) under the plain session provider, which keeps one. A worker of another session provider keeps none.

- It gives whole lines only, at most 1 MiB of them (a line longer than that comes whole with the lines after it, up to 16 MiB of them; a line over 16 MiB exits 1), after `--from` (0 by default), with ANSI escapes stripped and each secret of a recognizable shape replaced by `[redacted]` ([`packages/shared/src/redact.mts`](../packages/shared/src/redact.mts)); a secret of no such shape stays, so the output is no safe place for one. A last line without its newline waits until it ends.
- Without `--json`: the text on stdout, control characters escaped, and `next <offset>` on stderr. `--json` prints `{"runId", "step", "text", "next"}`; pass `next` as the following `--from`.
- `--from` must be 0 or the `next` of an earlier read of the same worker (a step that runs again has a new worker and a new output): an offset inside a line, or past the end, exits 2, since a start inside a line could show the end of a secret whose start was cut off. A run with no worker, a worker that keeps no output file or has none yet, and an output it cannot read exit 1; an invalid run ID or flag exits 2.

### `cedarloom triggers list [--json]`

Prints merged `flow.triggers` entries across the default, user, owner, local and project layers (the most specific of user, owner and local sets the switch; the project config only narrows), sorted by name, with each trigger's layer (the last layer that mentions it, `default` for a default trigger no layer changed), `builtin` (true for the default triggers `build`, `shape`, `maintain`, `maintain-merges`, `backlog` and `backlog-merges`, [`flow.triggers`](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher/config.md#flowtriggers)), enabled state, its flow (`flow`, the id, and `flowName`, the flow's display name or `null` when the flow does not load; the text shows the name first, then the id), event support (`supported` and `unsupportedReason`), last cursor for its event from `$XDG_STATE_HOME/cedarloom/watcher/triggers.json` (null before the watcher first sees it, and after its event changes), and for a schedule trigger its next time after its cursor (`nextDue`, an ISO 8601 UTC time worked out by the clock of its `timezone`, else the machine's local time; a past one is due, and the watcher's next read starts the latest time due, unless the schedule backs off after failed runs), its `models` and `precheck` (null where it names none), and for a `merges` trigger its `count` and the merges to the default branch still to come before it fires (`mergesLeft`, its whole count before the watcher first saw it, null where the default branch was not read; else null).

### `cedarloom triggers events [--json]`

Prints the trigger event catalog: each event a flow trigger can fire on, with its category, the capability that reports it (`issues`, `repository`, `clock`, or `watcher`, the watcher's own run journals), a one-line description, whether it is a state event (`state`: it matches what holds now, also before the trigger was switched on, rather than what happens after it), its filter fields (`key`, `required`, `values`: `labels`, `branches`, `logins`, `names` or `query`, one search in the provider's syntax, and for a closed set its `options`), and whether the providers configured for the current folder report it (`supported`, `unsupportedReason`). Inside a clone it also reads the repository's label names for label fields; `--json` prints `{"repo", "providers", "events", "labels", "labelsError"}`, with `labels` null outside a clone, for an issues provider that keeps no label list, and for a failed read, whose error `labelsError` names.

### `cedarloom triggers preview <file|-> [--json]`

Dry-runs a draft trigger, a JSON object as one `flow.triggers` entry holds it, from a file or stdin for `-`, and writes nothing. It checks the draft as the config loader does and exits 2 with the errors when it fails. For a state event it prints what matches now, for another event what happened in the last 7 days, each match with its dedup `key`, time and subject (an issue, pull request, release, CI run or branch, with its number, title and link), through the provider that reports the event; for a schedule it prints the next time instead. For a `merges` trigger it prints the merges it waits for, all of its `count`, as it counts from when the watcher first sees it. `--json` prints `{"repo", "trigger", "state", "since", "matches", "nextDue", "mergesLeft"}`: `since` is null for a state event, a schedule and `merges`, `nextDue` null for any other event than a schedule, `mergesLeft` null for any other than `merges`. Outside a git repository clone, or when the provider's read fails, it exits 1.

### `cedarloom triggers enable|disable <name> [--scope user|owner|local|project] [--json]`

Writes `flow.triggers.<name>.enabled` in the selected config scope (`user` by default) through the same validated `config set` path (refusing `enable` in `project` scope; `effective` is the switch after every layer, where the most specific of the user, owner and local configs wins and a project off holds). `--json` prints `{"name", "scope", "enabled", "effective"}`.

### `cedarloom triggers remove <name> [--scope user|owner|local|project] [--json]`

Deletes `flow.triggers.<name>` from the selected config scope (`user` by default) through the same validated `config set` path, keeping the replaced file as `<file>.bak`. It refuses a name that scope's file does not set, such as a trigger another layer defines, and writes nothing then. With `--scope user` it also refuses while an owner's or repository's section in the user config, or the project config of the current folder, still changes that trigger, and with `--scope owner` while a section of one of that owner's repositories does, since the loader would refuse that entry once the definition is gone; it cannot see the project configs of other clones. `--json` prints `{"name", "scope", "removed": true}`.

### `cedarloom triggers test <name> [--json]`

Runs a deterministic dry-run check of `<name>` against current repository context, config, `supportedEvents`, `activeHours`, `maxRunsPerWindow` and, for a schedule, its backoff after failed runs, with zero side effects (`flow.points.ready.before` hooks are not executed; their count is reported in `readyChecks`). `--json` prints `{"name", "repo", "dryRun": true, "wouldRun", "reasons", "readyChecks", ...}`.

### `cedarloom triggers run <name> [--json]`

Fires `<name>` immediately: starts its flow as a flow run of no issue, on a branch of its own from the default branch in the watched clone, which the watcher's poll runs, recorded under `triggers.json.lock` (`startTriggered`) without advancing the event cursor, while enforcing `enabled`, `supportedEvents` and `readyHold`. `--json` prints `{"name", "repo", "started", "runId", "flow", "step", "cursor"}` (`runId` a `flow-` id; `step` is the configured entry step; `run.started` records `template`, `trigger` and `dedupKey`). Exits 1 if unknown, a label trigger (`build` or `shape`, which the watcher's read of labelled issues starts), disabled, outside a git repository clone, unsupported, or held by `ready.before`.

## Capability list

`capabilities.json` lists what CedarLoom itself does. The npm package ships it, and the CedarLoom Directory reads it as `@cedarloom/cli/capabilities.json` at a pinned version and labels each of its items as one that complements CedarLoom, overlaps it or may conflict with it. A change reaches the Directory once it moves to the release that carries it.

- `version`: rises when the shape of the file changes.
- `capabilities`: one entry per capability, each with:
  - `id`: a stable kebab-case name the Directory refers to.
  - `text`: one plain sentence on what the capability does.
  - `owner`: the plugin that owns it, or `@cedarloom/cli` for the `cedarloom` command.

The list names no other product. `.github/scripts/capabilities.test.mjs` checks its shape in CI.

## Files the commands write and read

Every command that changes the config (`watch`, `pause`, `resume`, `merge`, `config set`, `triggers enable|disable|remove`) writes the user config, `$XDG_CONFIG_HOME/cedarloom/cedarloom.json` (`~/.config` when the variable is unset or not absolute), except `config set` and `triggers enable|disable|remove` with `--scope project`, which write the repository's `cedarloom.json`. It checks the result with the plugin's config loader, the one the watcher uses, a project config over the user config and its local entry, and writes nothing that the loader refuses; `--scope project` and `--scope local` also write nothing while the loader refuses the config of the current folder; it writes through a temporary file, then wakes a running watcher so it reads the change on its next poll.

`todo` writes only the script file you name and the run heads below, `report` with `--json` only `report-ready.json` in the state folder; `lint`, `mishaps`, `ext list`, `ext run` and `watch list` write nothing. `ext run` reads `$XDG_STATE_HOME/cedarloom/extensions/extensions.json`, `grants.json`, optional `settings.json`, and the approved extension folder; `ext view` reads them too, and writes only `$XDG_STATE_HOME/cedarloom/extension-views/` and the store's `extensions.lock`. `ext add`, `ext approve`, `ext update`, `ext set` and `ext remove` write only under `$XDG_STATE_HOME/cedarloom/extensions/` (`extensions.json`, `settings.json`, `extensions.lock` and one folder per extension id). `list`, `logs`, `status`, `todo`, `queue`, `overview`, `model` and `attention list` read the watcher's own state files, `model choices` reads the issue and its repository's config, and `cap`, `queue add|move|remove`, `model set|clear` and `attention seen|resolve|restore` have the watcher's script write `caps.json`, `queue.json`, `overrides.json` and `attention.json` there; the command keeps none but `status-line.json`, the counts that `status` writes there and `statusline` dates when it starts a refresh, `run-heads.json` there, the head repository of each CI run the watcher, `todo` and `status` read, kept 30 days, and doctor's Directory cache and `usage-scan.json` there, the rows of the day's usage scan.
