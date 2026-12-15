# The watcher

The watcher is a Node script in the CedarLoom plugin that looks after your open pull requests and security alerts while no session does. Where you switch them on, it also builds the issues you mark ready and runs scheduled audits, and it cleans up after its workers. It runs no agent and spends no tokens until it starts a worker. This page explains how it works and how to start and stop it; the quick tour is [Lifecycle](https://cedarloom.github.io/cedarloom/lifecycle), each term is in [Concepts](https://cedarloom.github.io/cedarloom/concepts#terms).

The reference pages state every rule, default and failure case:

- [Start order and limits](start-order.md): the order of each poll's starts, the worker cap, the limits per scope, your queue, ready issues, and the usage limit, stall and usage cap of a worker.
- [Follow-ups and merges](follow-ups.md): which pull requests it handles, follow-ups, review threads, questions, review requests, the merge, a red default branch, trusted text and sensitive paths.
- [Scheduled work](scheduled.md): scheduled runs, leftover runs, security alerts, the daily cleanup and the machine checks.
- [Config](config.md): every watcher key, which repositories it watches, pause, and its GitHub API cost.

## How it works

The watcher polls every 3 minutes, sooner after a change on a pull request it handles ([Change probe](#change-probe)), without GitHub calls while the account's GitHub budget runs short ([Limits](config.md#limits)). Each poll reads every watched repository ([Which repositories](config.md#which-repositories)), then starts work in one order across them ([Start order](start-order.md#start-order)):

1. A red default branch gets a fix worker ([Red default branch](follow-ups.md#red-default-branch)).
2. A security alert gets a fix worker or an issue for you ([Security alerts](scheduled.md#security-alerts)).
3. An open pull request with a failed check, a merge conflict or a trusted request for changes gets a follow-up worker on its branch ([Follow-ups](follow-ups.md#follow-ups)).
4. An issue you mark ready gets a build worker, where `readyIssues` is on ([Ready issues](start-order.md#ready-issues)).
5. An audit that `schedules` switches on runs at its time ([Scheduled runs](scheduled.md#scheduled-runs)).
6. Once nothing else waits, usage room that the next 7-day reset would discard goes to a bench run or a scoring batch, where `features.bench` or `features.judge` is on ([Leftover runs](scheduled.md#leftover-runs)).

Each start needs room under the [worker cap](start-order.md#worker-cap) and the [limits per scope](start-order.md#limits-per-scope) that apply to it: only a build worker needs room under `maxOpenPullRequests`. A green pull request merges where `merge` is on ([Merge](follow-ups.md#merge)). A decision that is yours gets the label `needs-owner`, and the watcher waits for you. Once a day it removes ended workers and merged branches ([Daily cleanup](scheduled.md#daily-cleanup)).

## Start and stop

Run it with the [`cedarloom` command](../../cli/README.md) (`npm install --global @cedarloom/cli`), which finds the installed plugin itself:

```sh
cedarloom start
cedarloom stop
cedarloom status
cedarloom resources
cedarloom list
cedarloom overview
cedarloom poll
```

It runs the plugin's watcher script, [`cedarloom.mts`](../../plugins/cedarloom/watcher/cedarloom.mts), whose commands below print JSON.

- With Claude Code on PATH, `cedarloom setup` adds the repository's `watch` entry with its path; `cedarloom config set` sets the watcher's other settings in the user config. Without Claude Code, it sets up no watcher.
- `start` checks the config once and starts the watcher's supervisor at the [log level](#log) of `watch.logLevel`, or at `debug` with `--debug` (`cedarloom start --debug`), under your service manager, which starts the supervisor again after a crash or a `SIGKILL` and after a reboot. It refuses while a watcher or its supervisor runs. The supervisor runs `supervise` in the foreground with the absolute Node.js path and plugin folder `start` ran with, with the watcher as its child; `cedarloom update` restarts through `start`, which writes the service again.
  - On macOS it writes the launchd agent `cedarloom.watcher` to `~/Library/LaunchAgents/cedarloom.watcher.plist` and loads it with `launchctl bootstrap gui/<uid>`, and prints the file and the log file. launchd starts it at your login.
  - On Linux, for a user with lingering (`loginctl enable-linger`), it writes the systemd user unit `cedarloom-watcher.service` to the watcher's state folder, links and enables it with `systemctl --user enable <file>`, starts it with `systemctl --user restart`, and prints the file and the log file. The user manager then starts it at boot. Without lingering the user manager ends at your last logout, and the watcher and its workers with it, so `start` runs the supervisor in the background as below, with a note that names `loginctl enable-linger`.
  - The service file is its owner's only and names the variables `PATH`, `LANG`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_TMPDIR`, `CODEX_HOME`, `GH_HOST`, `GH_CONFIG_DIR`, `ORCA_CLI_COMMAND`, the proxy variables (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY`, each also in lower case) and `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `SSL_CERT_DIR` as `start` saw them. No other variable of the starting session reaches the watcher and its workers: no token (`GH_TOKEN`, `ANTHROPIC_API_KEY`), no model provider setting (`CLAUDE_CODE_USE_BEDROCK`, `AWS_*`) and no `SSH_AUTH_SOCK`. Log in to `gh` and to each agent with its own login, which keeps the token in the keyring or the agent's config.
  - The service restarts only a supervisor that ends with a failure: one that ends after a `stop`, an `end`, a `SIGTERM` or its give-up exits 0 and stays down until the next login (systemd: boot). Stopping the service leaves the watcher and the workers running (launchd `AbandonProcessGroup`, systemd `KillMode=process`). A supervisor that finds a watcher its killed predecessor left running sends it `SIGTERM`, logs `supervisor: the watcher <pid> of an ended supervisor runs; ...`, and starts its own watcher once that one has ended its poll.
  - Where no service manager answers (`launchctl print gui/<uid>` and `systemctl --user show-environment` both fail, as in a container or an ssh session on a Mac nobody is logged in to at the screen), or systemd's user lacks lingering, `start` starts the supervisor in the background in a session of its own, without the starting session's `ORCA_PROVIDER_TREE`, the tag by which Orca signals each process of an agent session it closes, so closing the terminal or agent session that started it does not end it. It prints the supervisor's process id, the log file and a note that a reboot or a killed supervisor leaves the watcher down until `cedarloom start`.
- The supervisor starts the watcher again after an end that no `stop` or `end` asked for: a crash, an outside signal or a `SIGKILL`. It logs one line per such end, `watcher ended: <exit code or signal> after <how long it ran>, <n> workers alive, restart in <wait>`. The wait starts at 10 seconds and doubles with each restart within the hour, to 160 seconds at the fifth. After 5 restarts within an hour it gives up: it logs one line that says to find the cause in the end lines and then run `cedarloom start`, and `status` prints that line as the last end.
- `stop` is the kill switch. It ends the watcher through its supervisor, which restarts nothing after it:
  - It waits for a poll that runs (killing it after 10 minutes), and unloads and removes the launchd agent or systemd unit `start` wrote (after the wait, before a kill).
  - Then it stops every unhandled worker the watcher started through its session provider, skipping already-handled jobs, and a running [leftover run](scheduled.md#leftover-runs).
  - It prints what it stopped, marks each worker it ended `stopped` in `jobs.json` and marks unhandled workers that had already ended `ended` so their results stay for the next start while `list` no longer reports them as running.
  - On the next start the watcher posts no comment and opens no issue for a stopped worker. A stopped fix worker without a pull request frees its alerts, which get a new fix worker on the next alert read, unless its branch is on origin: then it gets the issue of a failed fix job ([Security alerts](scheduled.md#security-alerts)), which says to delete the branch. A stopped red fix worker without a pull request gets its owner issue updated to say so, and its commit gets no second one ([Red default branch](follow-ups.md#red-default-branch)).
  - A worker the provider cannot stop (its `stop` fails, naming what to stop by hand) does not halt it: it stops the rest, names each such worker with the provider's message (`notStopped` in the script's JSON) and exits with status 1.
  - A service manager that fails to unload the service does not halt it either: `service` in the JSON names the failure, and it exits with status 1.
- `end` ends the watcher and its supervisor alone and unloads and removes the service as `stop` does, waiting up to 10 minutes for a poll that runs and never killing the watcher, since a poll killed while it starts a worker leaves that worker out of `jobs.json`. Its workers, scheduled runs and a [leftover run](scheduled.md#leftover-runs) keep running, and the next `start` picks each up from `jobs.json` or `leftover.json`, ending it as it would have. A watcher still in its poll at the limit gets `"watcher": "ending"` and exit 1: it ends after that poll. `cedarloom update` uses it to restart the watcher with a new plugin version.
- Before an update to a release with a breaking change (`feat!` or `fix!` in its changelog), run `cedarloom stop`: the watcher does not read the state folders of an older version.
- `status` prints whether the watcher or its supervisor runs, the supervisor's process id, when its last poll ended (until its first, the last of the watcher before it) and its log file. When it does not run but ran before, `status` also prints the end line of its last run, the supervisor's line when it gave up, or `not logged` after a `SIGKILL` of both or a power loss. It also prints when the running watcher started (`started`) and its running supervisor's process id and start (`supervisor`), from `watcher.json`, and `runs`: each run of the last 7 days in the log, from its `started` line to its first end line, the watcher's own or the supervisor's, with its `start`, `end` and the end's `cause`. Its `resources` are those of `resources` below, `null` when they cannot be read, with why on stderr.
- `resources` prints what CedarLoom uses on this machine now ([Resources](#resources)).
- When the watcher process ends, it logs one line `ended: <cause> after <how long it ran>, <n> workers alive`; the cause is the signal (`SIGTERM`, `SIGINT` or `SIGHUP`), the uncaught exception or unhandled rejection, or the exit code. When the supervisor ends, it logs `supervisor ended: <signal or exit code> after <how long it ran>, <n> workers alive`. The workers alive are those of `jobs.json` the watcher has not handled, stopped or left waiting after a usage limit, a `plain` worker only while its process runs.
- `list` prints the workers and scheduled runs of `jobs.json` that the watcher has not handled yet, as its last poll left them:
  - repository, pull request (`followUp` for a follow-up worker), alerts, `red` (the red default branch commit a fix worker fixes), issue (of a build worker, the owner issue a fix worker retries, or a red fix worker's owner issue), session provider and start time;
  - `running`, `needs-you` (it waits for an answer), `ended`, `stopped`, `waited out` (the [wait limit](start-order.md#wait-limit) set it aside), `out of time`, `stalled` or `capped`;
  - and its `metrics`: for each [usage metric](start-order.md#stall-and-usage-cap) switched on, `used`, as the last poll that found it running read it (`null`: not read yet), and `cap`, the cap in force or the one a stopped job passed (`null`: none); `active` and `waits`, its run's [active time](start-order.md#active-time) and its waits per cause up to now, in minutes; `lastProgress`, when a poll last saw [progress](start-order.md#stall-and-usage-cap) (`null`: none yet); and its `branch` and `worktree` (the absolute path its provider reported at its start or in a later status, `null` while none has).
- `cap <owner/repo#n> <tokens|x2|unlimited>` sets your usage cap of a task ([Your cap of a task](start-order.md#stall-and-usage-cap)) and prints its `metrics` as `list` names them, and `needsOwner` on a pull request whose worker the watcher stopped past its cap: `removed`, `kept: ...`, `not removed: ...` while the watcher still ends that job, or `not removed: ...` with exit 1 when a GitHub call failed, the cap set.
- `logs [--since <time>] [--level <level>] [-n <lines>]` prints the log's lines as JSON, for `cedarloom logs --json`: `file`, `bytes`, `level` (the log level of the last `start`, from `watcher.json`; `null` before one) and `lines`, each with its `time`, `level`, `ref` (the `owner/repo#n` or repository its key names, else `null`), `text` and, for a held start, `reason`, its [reason class](../monitor.md#held-starts). It takes the lines since `--since`, as `cedarloom tasks --since` takes it, of `--level` and the levels before it (`debug`, all, by default), the last `-n` of them (all by default).
- `sensitive <json>` prints, for `cedarloom todo`, the paths among `files` that send a pull request to you at the [merge](follow-ups.md#merge) gate by `sensitivePaths` and `ownerAsk`, from `{"files": [...], "sensitivePaths": [...], "ownerAsk": "<level>"}`. It reads no links of the base branch and calls no GitHub.
- `clones <json>` prints, for `cedarloom watch list --json`, `{"<owner/repo>": {"clone": "<folder>", "cloned": <true or false>}}` for each repository of the JSON list: the folder the watcher works in there (its watch entry's `path`, case aside, else its own clone) and whether it would work there, as the clone on demand of [Which repositories](config.md#which-repositories) reads it. It reads the user config's watch entries, makes no clone and calls no GitHub; an error for one repository gives `false` for it alone.
- `clean --dry-run` prints, for `cedarloom clean --dry-run`, `{"rows": [...]}`: one row per job folder the [daily cleanup](scheduled.md#daily-cleanup) covers, each with its `job`, `repo` and `pr` (`null` for a folder no `jobs.json` record lists), `age` in days (since its start, or since its last change for an unlisted folder), `bytes` (its worktree's disk use, the job folder's for an unlisted one; `null` when not read), `verdict` (`remove`, `salvage`, `prune dependencies` or `keep`) and `reason`. A built-in provider answers through its `cleanup --dry-run`; it removes, ends and writes nothing, and a provider of your own is not asked. `clean` asks the running watcher for the cleanup at its next poll and wakes it, and exits 2 while no watcher runs.
- `cedarloom overview`, which the script has no command for, prints in one view what `status`, `list`, `notes.json` and `owner.json` say, with the open and recently merged pull requests of your gh login in the watched repositories ([the `cedarloom` command](../../cli/README.md)).
- `poll` wakes a running watcher for a poll now: it sends `SIGUSR1` to the watcher process `watcher.json` names, which ends the wait between polls as a change does ([Change probe](#change-probe)), at the earliest a minute after the last poll ended; during a wait for the GitHub budget that poll reads nothing from GitHub ([Limits](config.md#limits)). That poll also reads the ready issues of each repository where `readyIssues` is on ([Ready issues](start-order.md#ready-issues)); a change's poll does not. A watcher is not signalled until `watcher.json` names its own process, which it writes once its handler is set after each start or restart, nor while no poll has ever ended: without the handler, Node.js would open its debugger.
- The watcher keeps its files in `$XDG_STATE_HOME/cedarloom/watcher/` (`~/.local/state` when the variable is unset or not absolute):
  - `watcher.log`;
  - `jobs.json` (its workers);
  - `alerts.json` (the alerts it handled);
  - `schedules.json` (per scheduled run its last start, or its latest time while it waits for its first start or is off, the time its last start or skip used up and the default branch's head it counts merges from);
  - `queue.json` (your [queue](start-order.md#queue));
  - `caps.json` (your [usage cap](start-order.md#stall-and-usage-cap) per task);
  - `order.json` (the last poll's [start order](start-order.md#start-order));
  - `limits.json` (each agent at its [usage limit](start-order.md#usage-limit) and its reset);
  - `leftover.json`, `leftover.log` and `leftover-suite.json` (the [leftover runs](scheduled.md#leftover-runs));
  - `ready.json` (per repository, the ready and queued issues its last [ready read](start-order.md#ready-issues) found, without those a build worker took, with their priority label, Size line and open blockers);
  - `ready-comments.json` (per repository, a hash of the body each issue that failed the [ready check](start-order.md#ready-issues) got its comment on);
  - `tasks.jsonl` (the events of each task, from its queue or claim to its pull request's merge or close: [Task records](../monitor.md#task-records));
  - `choices.jsonl` (each default it took in place of asking you: [Choices](../monitor.md#choices));
  - `notes.json` (the newest line the running watcher logged of each key since it started, at any level, and whether it holds a start or a red default branch's merges or leaves a step to you, as a failed push-only run, written at its start and after each poll);
  - `owner.json` (why it labelled each pull request `needs-owner`: the line it logged and, for a worker it stopped past its usage cap, that cap's metric; the watcher's removal of the label drops it);
  - `pulls.json` (per watched repository its poll time and resolved config, and per open pull request `owner/repo#n` its `gh pr list` fields with `updatedAt`, written after each poll; `cedarloom todo` reads it while younger than two polls);
  - `run-heads.json` (the head repository of each GitHub Actions run by run id, kept 30 days, shared with `cedarloom todo`);
  - `clean-now` (the request of `cedarloom clean`, which the next poll deletes as it reads it);
  - `watcher.json` (its process and its supervisor's with their start times, the log level `start` gave them, when its last poll ended or, until its first, the last of the watcher before it, and its end line).
- The watcher's own clones go to `$XDG_DATA_HOME/cedarloom/clones/<owner>/<repo>` (`~/.local/share` when the variable is unset or not absolute), in lower case ([Which repositories](config.md#which-repositories)). The work a cleanup salvaged goes to `$XDG_STATE_HOME/cedarloom/salvage/`, one folder per job ([Salvage](scheduled.md#salvage)).

## Resources

`resources`, `cedarloom resources` and `status` read one process table (`ps -A -o pid=,ppid=,rss=,%cpu=,command=`, on macOS and Linux), with no model step, and sort each process into one component: the first in this order that claims it keeps it, with all its descendants not claimed before.

1. `workers`: per job of `jobs.json` the watcher has not handled, each process whose command names the job's id or its worktree, as a `plain` worker's runner names its job folder, with all its descendants: the agent, its tests, builds and language servers. A row per job with a process: `job`, `repo`, `number` (its pull request, else its issue), `agent`, `model` and `started`.
2. `watcher`: the supervisor and the run process that `watcher.json` names while they run, each alone, then `children`: their other descendants, such as `gh` and `git`.
3. `app`: the app server, a process that runs `cedarloom-app` or a script of `@cedarloom/app`.
4. `sandbox`: the sandbox runtime, Podman's machine VM (`vfkit`, `krunkit`, `qemu-system-*` with `podman` in its command) and its `gvproxy`, and on Linux each `conmon` with its container's processes. `vmBytes`: the VM's configured memory from its `--memory` or `-m`, else `null`. `shared`: while it runs, whether a running container of `podman ps` is not a job's (its `devcontainer.local_folder` or `com.docker.compose.project.working_dir` label names no job's worktree); `null` while it does not run or without `podman` on `PATH`.
5. `other`: any other CedarLoom process: a script of the plugin's own folder, such as a monitor scan or a scheduled run, or the `cedarloom` command.

The process that reads leaves itself out. Each component has `rssBytes` (resident memory), `cpuPercent` (as `ps` prints it: on macOS a decaying average, on Linux the share since the process started) and `processes`, and its `children`. `total` sums the components. `machine` gives the context: `totalBytes`, `usedBytes` (total less available memory, as the [worker cap](start-order.md#worker-cap) reads it), `compressedBytes` (macOS' compressor, `null` on Linux), `pressure` (macOS' level: `normal`, `warn` or `critical`; `null` on Linux), `load` (1 minute) and `cores`. The JSON is `{ at, machine, total, components }`.

## Log

The watcher and its supervisor write `watcher.log`, one line each: `<time> <level> <text>`, where the level is `error`, `warn`, `info` or `debug`. `watch.logLevel` in the user config ([Keys](config.md#keys)) sets which lines it holds, `info` by default: a level holds its own lines and those of the levels before it, and `off` holds none. `start` reads it once, and `cedarloom start --debug` runs that watcher at `debug` whatever the config says. A line without a level, from an older watcher, reads as `info`.

- `error`: the watcher's `started` line, the end lines of the watcher and the supervisor, the supervisor's restart and give-up lines, and work that failed and waits for the next poll or cleanup (`poll failed`, a file not written). Every level but `off` holds them.
- `warn`: something not read, sent, stopped or removed, a GitHub rate limit, a failed change probe, low disk, and config keys the plugin does not know.
- `info`: what the watcher starts, ends, merges, labels, holds and cleans up.
- `debug`: a held start logged again with a new text but the same [reason class](../monitor.md#held-starts), and one `poll done` line per poll. The held starts a log counts at `info` and at `debug` are the same; at `warn`, `error` and `off` the log holds none, and none of the lines the [mishap detector](../plugins/rules.md#mishap-log) `ci-job-red-on-three-pull-requests` reads. `cedarloom overview` takes the current text of a held issue or pull request from `order.json`, as the log may hold an older one; at `off` it reads the log's lines of the last run that logged.

A `watcher.log` over 10 MB moves at the end of a poll to a part beside it, `watcher.log.<time of the move>`, and starts empty. Every reader of the log (`status`, `cedarloom logs --json`, `/kaizen`, the report and the mishap detectors) reads the parts in time order before it, from the newest part moved before the time it reads from (`status` from the last 7 days, or the running watcher's start when that is earlier); `cedarloom logs` prints the current file's last lines. The daily cleanup deletes what is older than `watch.logDays` (90 days by default): each part moved before then, each line of `sessions.jsonl` written before then, every event of a task in `tasks.jsonl` whose newest event is older, and each [salvage folder](scheduled.md#salvage) last changed before then. A `sessions.jsonl` line without a time stays.

`worker.log` in a `plain` worker's job folder holds the worker CLI's stderr and, after each run of the CLI, a line `<time> worker ended: <exit code or signal>`, whatever the log level ([The plain provider](../providers/session.md#the-plain-provider)).

## Change probe

A change only wakes the watcher early; the 3-minute poll stays the source of truth and still sees everything.

- After each poll the watcher reads, in its own process, the open pull requests it did not leave alone on that poll (one it waits on, follows up or labels, or could not read): one GraphQL query per repository for all of them. It reads them again a minute after the poll ended and each minute after, until the next poll. A repository whose poll failed keeps the pull requests it had. No other process runs for it.
- Change: the head, state (merged, closed, reopened), draft state, merge conflict, review count, the time GitHub last updated the pull request, or the count of check runs and statuses in any state. A change ends the watcher's sleep, at the earliest a minute after the last poll ended, and runs the normal poll; what changed is not read.
- Not covered: new pull requests, issues and alerts wait for the poll, and so does a draft marked ready when the watcher leaves drafts alone. A green head merges 3 minutes after the watcher first saw that head at the earliest ([Merge](follow-ups.md#merge)).
- A repository whose read fails makes one log line and is not read for a minute, while the others still are; each failure in a row doubles its wait, up to an hour, and a read that succeeds resets it. While a GitHub rate limit or a short budget holds every GitHub call, the probe reads nothing and counts no failure ([Limits](config.md#limits)).
- Cost: one GraphQL query per repository with such pull requests after each poll and about once a minute between polls, and each poll a change triggers as much as a regular one, at most one a minute.

## Limits

- `stop` stops the workers in `jobs.json` only. A watcher killed by `stop` after its 10 minutes, during a start, can leave a worker that `jobs.json` does not list.
