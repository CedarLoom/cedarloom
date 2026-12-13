# The watcher

The watcher is a Node script in the CedarLoom plugin that looks after your open pull requests and security alerts while no session does. Where you switch them on, it also builds the issues you mark ready and runs scheduled audits, and it cleans up after its workers. It runs no agent and spends no tokens until it starts a worker. This page explains how it works and how to start and stop it; the quick tour is [Lifecycle](https://cedarloom.github.io/cedarloom/lifecycle), each term is in [Concepts](https://cedarloom.github.io/cedarloom/concepts#terms).

The reference pages state every rule, default and failure case:

- [Start order and limits](watcher-start-order.md): the order of each poll's starts, the worker cap, the limits per scope, your queue, ready issues, and the usage limit, stall and usage cap of a worker.
- [Follow-ups and merges](watcher-follow-ups.md): which pull requests it handles, follow-ups, review threads, questions, review requests, the merge, a red default branch, trusted text and sensitive paths.
- [Scheduled work](watcher-scheduled.md): scheduled runs, leftover runs, security alerts, the daily cleanup and the machine checks.
- [Config](watcher-config.md): every watcher key, which repositories it watches, pause, and its GitHub API cost.

## How it works

The watcher polls every 3 minutes, sooner after an event on a pull request it handles ([Event hint](#event-hint)). Each poll reads every watched repository ([Which repositories](watcher-config.md#which-repositories)), then starts work in one order across them ([Start order](watcher-start-order.md#start-order)):

1. A red default branch gets a fix worker ([Red default branch](watcher-follow-ups.md#red-default-branch)).
2. A security alert gets a fix worker or an issue for you ([Security alerts](watcher-scheduled.md#security-alerts)).
3. An open pull request with a failed check, a merge conflict or a trusted request for changes gets a follow-up worker on its branch ([Follow-ups](watcher-follow-ups.md#follow-ups)).
4. An issue you mark ready gets a build worker, where `readyIssues` is on ([Ready issues](watcher-start-order.md#ready-issues)).
5. An audit that `schedules` switches on runs at its time ([Scheduled runs](watcher-scheduled.md#scheduled-runs)).
6. Once nothing else waits, usage room that the next 7-day reset would discard goes to a bench run or a scoring batch, where `features.bench` or `features.judge` is on ([Leftover runs](watcher-scheduled.md#leftover-runs)).

Each start needs room under the [worker cap](watcher-start-order.md#worker-cap) and the [limits per scope](watcher-start-order.md#limits-per-scope) that apply to it: only a build worker needs room under `maxOpenPullRequests`. A green pull request merges where `merge` is on ([Merge](watcher-follow-ups.md#merge)). A decision that is yours gets the label `needs-owner`, and the watcher waits for you. Once a day it removes ended workers and merged branches ([Daily cleanup](watcher-scheduled.md#daily-cleanup)).

## Start and stop

Run it with the [`cedarloom` command](../cli/README.md) (`npm install --global @cedarloom/cli`), which finds the installed plugin itself:

```sh
cedarloom start
cedarloom stop
cedarloom status
cedarloom list
cedarloom overview
cedarloom poll
```

A Claude Code plugin cannot put a command on your shell's PATH: a plugin's `bin/` folder reaches only the Bash tool inside Claude Code ([plugin components](https://code.claude.com/docs/en/plugins/components.md#executables)). Without the `cedarloom` command, run the watcher's script with `node` and the plugin's folder, the `installPath` of the user-scope entry of `cedarloom@cedarloom` in Claude Code's `installed_plugins.json` (in the plugin cache, `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`, a folder that changes with each version); it prints JSON:

```sh
node <plugin folder>/watcher/cedarloom.mts start [--debug]
node <plugin folder>/watcher/cedarloom.mts stop
node <plugin folder>/watcher/cedarloom.mts end
node <plugin folder>/watcher/cedarloom.mts status
node <plugin folder>/watcher/cedarloom.mts list
node <plugin folder>/watcher/cedarloom.mts poll
```

- With Claude Code selected, `/cedarloom:setup` adds the repository's `watch` entry with its path, and `/cedarloom:setup config` offers the watcher's other settings in the user config. Both then print the start and stop commands. Without Claude Code, neither sets up the watcher.
- `start` checks the config once, starts the watcher's supervisor in the background at the [log level](#log) of `watch.logLevel`, or at `debug` with `--debug` (`cedarloom start --debug`), and prints the supervisor's process id and the log file. The supervisor runs in a session of its own with the watcher as its child, so closing the terminal or agent session that started it does not end it. It refuses while a watcher or its supervisor runs. Nothing starts it on its own.
- The supervisor starts the watcher again after an end that no `stop` or `end` asked for: a crash, an outside signal or a `SIGKILL`. It logs one line per such end, `watcher ended: <exit code or signal> after <how long it ran>, <n> workers alive, restart in <wait>`. The wait starts at 10 seconds and doubles with each restart within the hour, to 160 seconds at the fifth. After 5 restarts within an hour it gives up: it logs one line that says to find the cause in the end lines and then run `cedarloom start`, and `status` prints that line as the last end. A killed supervisor is not restarted.
- `stop` is the kill switch. It ends the watcher through its supervisor, which restarts nothing after it, waiting for a poll that runs (killing it after 10 minutes), then stops every unhandled worker the watcher started through the adapter, skipping already-handled jobs, and a running [leftover run](watcher-scheduled.md#leftover-runs). It stops the event listeners too ([Event hint](#event-hint)). It prints what it stopped, marks each worker it ended `stopped` in `jobs.json` and marks unhandled workers that had already ended `ended` so their results stay for the next start while `list` no longer reports them as running. On the next start the watcher posts no comment and opens no issue for a stopped worker; a stopped fix worker without a pull request frees its alerts, which get a new fix worker on the next alert read, unless its branch is on origin: then it gets the issue of a failed fix job ([Security alerts](watcher-scheduled.md#security-alerts)), which says to delete the branch. A stopped red fix worker without a pull request gets its owner issue updated to say so, and its commit gets no second one ([Red default branch](watcher-follow-ups.md#red-default-branch)). A worker the adapter cannot stop (its `stop` fails, naming what to stop by hand) does not halt it: it stops the rest, names each such worker with the adapter's message (`notStopped` in the script's JSON) and exits with status 1.
- `end` ends the watcher and its supervisor alone, waiting up to 10 minutes for a poll that runs and never killing it, since a poll killed while it starts a worker leaves that worker out of `jobs.json`. Its workers, scheduled runs and a [leftover run](watcher-scheduled.md#leftover-runs) keep running, and the next `start` picks each up from `jobs.json` or `leftover.json`, ending it as it would have. A watcher still in its poll at the limit gets `"watcher": "ending"` and exit 1: it ends after that poll. `cedarloom update` uses it to restart the watcher with a new plugin version.
- `status` prints whether the watcher or its supervisor runs, the supervisor's process id, when its last poll ended (until its first, the last of the watcher before it) and its log file. When it does not run but ran before, `status` also prints the end line of its last run, the supervisor's line when it gave up, or `not logged` after a `SIGKILL` of both or a power loss.
- When the watcher process ends, it logs one line `ended: <cause> after <how long it ran>, <n> workers alive`; the cause is the signal (`SIGTERM`, `SIGINT` or `SIGHUP`), the uncaught exception or unhandled rejection, or the exit code. When the supervisor ends, it logs `supervisor ended: <signal or exit code> after <how long it ran>, <n> workers alive`. The workers alive are those of `jobs.json` the watcher has not handled, stopped or left waiting after a usage limit, a `plain` worker only while its process runs.
- `list` prints the workers and scheduled runs of `jobs.json` that the watcher has not handled yet, as its last poll left them: repository, pull request (`followUp` for a follow-up worker), alerts, `red` (the red default branch commit a fix worker fixes), issue (of a build worker, the owner issue a fix worker retries, or a red fix worker's owner issue), runtime, start time, `running`, `needs-you` (it waits for an answer), `ended`, `stopped`, `out of time`, `stalled` or `capped`, and its `metrics`: for each [usage metric](watcher-start-order.md#stall-and-usage-cap) switched on, `used`, as the last poll that found it running read it (`null`: not read yet), and `cap`, the cap in force or the one a stopped job passed (`null`: none); `active` and `waits`, its run's [active time](watcher-start-order.md#active-time) and its waits per cause up to now, in minutes.
- `cap <owner/repo#n> <tokens|x2|unlimited>` sets your usage cap of a task ([Your cap of a task](watcher-start-order.md#stall-and-usage-cap)) and prints its `metrics` as `list` names them, and `needsOwner` on a pull request whose worker the watcher stopped past its cap: `removed`, `kept: ...`, `not removed: ...` while the watcher still ends that job, or `not removed: ...` with exit 1 when a GitHub call failed, the cap set.
- `cedarloom overview`, which the script has no command for, prints in one view what `status`, `list` and the log say, with the open and recently merged pull requests of your gh login in the watched repositories ([the `cedarloom` command](../cli/README.md)).
- `poll` wakes a running watcher for a poll now: it sends `SIGUSR1` to the watcher process `watcher.json` names, which ends the wait between polls as an event does ([Event hint](#event-hint)), at the earliest a minute after the last poll ended. That poll also reads the ready issues of each repository where `readyIssues` is on ([Ready issues](watcher-start-order.md#ready-issues)); an event's poll does not. A watcher is not signalled until `watcher.json` names its own process, which it writes once its handler is set after each start or restart, nor while no poll has ever ended: without the handler, Node.js would open its debugger.
- The watcher keeps its files in `$XDG_STATE_HOME/cedarloom/watcher/` (`~/.local/state` when the variable is unset or not absolute): `watcher.log`, `jobs.json` (its workers), `alerts.json` (the alerts it handled), `schedules.json` (per scheduled run its last start, or its latest time while it waits for its first start or is off, the time its last start or skip used up and the default branch's head it counts merges from), `queue.json` (your [queue](watcher-start-order.md#queue)), `caps.json` (your [usage cap](watcher-start-order.md#stall-and-usage-cap) per task), `order.json` (the last poll's [start order](watcher-start-order.md#start-order)), `limits.json` (each host at its [usage limit](watcher-start-order.md#usage-limit) and its reset), `leftover.json`, `leftover.log` and `leftover-suite.json` (the [leftover runs](watcher-scheduled.md#leftover-runs)), `ready.json` (per repository, the ready and queued issues its last [ready read](watcher-start-order.md#ready-issues) found, without those a build worker took, with their priority label, Size line and open blockers), `ready-comments.json` (per repository, a hash of the body each issue that failed the [ready check](watcher-start-order.md#ready-issues) got its comment on), `tasks.jsonl` (the events of each task, from its queue or claim to its pull request's merge or close: [Task records](monitor.md#task-records)) and `watcher.json` (its process and its supervisor's, when its last poll ended or, until its first, the last of the watcher before it, and its end line). Its own clones go to `$XDG_DATA_HOME/cedarloom/clones/<owner>/<repo>` (`~/.local/share` when the variable is unset or not absolute), in lower case ([Which repositories](watcher-config.md#which-repositories)).

## Log

The watcher and its supervisor write `watcher.log`, one line each: `<time> <level> <text>`, where the level is `error`, `warn`, `info` or `debug`. `watch.logLevel` in the user config ([Keys](watcher-config.md#keys)) sets which lines it holds, `info` by default: a level holds its own lines and those of the levels before it, and `off` holds none. `start` reads it once, and `cedarloom start --debug` runs that watcher at `debug` whatever the config says.

- `error`: the watcher's `started` line, the end lines of the watcher and the supervisor, the supervisor's restart and give-up lines, and work that failed and waits for the next poll or cleanup (`poll failed`, a file not written). Every level but `off` holds them.
- `warn`: something not read, sent, stopped or removed, a GitHub rate limit, a failed event listener, low disk, and config keys the plugin does not know.
- `info`: what the watcher starts, ends, merges, labels, holds and cleans up.
- `debug`: a held start logged again with a new text but the same [reason class](monitor.md#held-starts), and one `poll done` line per poll. The held starts a log counts at `info` and at `debug` are the same; at `warn`, `error` and `off` the log holds none, and none of the lines the [mishap detector](plugins.md#mishap-log) `ci-job-red-on-three-pull-requests` reads. `cedarloom overview` takes the current text of a held issue or pull request from `order.json`, as the log may hold an older one; at `off` it reads the log's lines of the last run that logged.

`worker.log` in a `plain` worker's job folder holds the worker CLI's stderr and, after each run of the CLI, a line `<time> worker ended: <exit code or signal>`, whatever the log level ([The plain adapter](runtime-adapters.md#the-plain-adapter)).

## Event hint

Events only wake the watcher early; the 3-minute poll stays the source of truth and still sees everything.

- After each poll the watcher keeps one `gh event listen --follow --timeout 1h` process for each open pull request it did not leave alone on that poll (one it waits on, follows up or labels, or could not read), at most 20. It stops the listener of a pull request it leaves alone, merges or that closed, and starts listeners for new ones up to the cap. A repository whose poll failed keeps its listeners. The cap bounds the listener processes running at once (about 46 MB each). When it stops a listener because its pull request is no longer handled, the watcher deletes that pull request's event subscription with exactly its five event types (`gh event subscription delete`), and no other one, so the 100 subscriptions per gh login that every session on it shares keep room. Another watcher on the same gh login that listens on that pull request shares the subscription and may get no events from it until its listener restarts; its poll still runs. A failed delete makes one log line, and the subscription expires 24 hours after creation.
- Events: a check suite completed, a review submitted, the pull request merged, closed, reopened or its draft state changed, its head changed, a merge conflict. Anything on a listener's output ends the watcher's sleep, at the earliest a minute after the last poll ended, and runs the normal poll; the event itself is not read. Events during a poll or that minute make one more poll, not one per event.
- Not covered: new pull requests, conversation comments (a reply to a question), labels, commit statuses, issues and alerts send no event and wait for the poll, and so does a draft marked ready, as a draft has no listener. A head that turns green merges 3 minutes after it was first seen green at the earliest ([Merge](watcher-follow-ups.md#merge)).
- It needs gh 2.105.0 or later and GitHub's event streams, a preview that may be off for your account, on github.com only. The watcher checks neither: a listener that fails (also past the 100 subscriptions, which last 24 hours each) leaves its pull request to the poll until the watcher restarts, with one log line. A listener that reaches its 1-hour timeout starts again after the next poll; gh creates a subscription again when it expired.
- Cost: two REST calls per listener start, none while it listens, two per stopped listener (list and delete), and each poll an event triggers as much as a regular one ([Limits](watcher-config.md#limits)), at most one a minute.
- `stop`, `end` and a crash of the watcher end its listeners and leave their subscriptions to expire. When `stop` has to kill the watcher, it ends them through the process group of the supervisor, which holds the watcher; a watcher killed otherwise leaves them until their next event or their 1-hour timeout.

## Limits

- `stop` stops the workers in `jobs.json` only. A watcher killed by `stop` after its 10 minutes, during a start, can leave a worker that `jobs.json` does not list.
