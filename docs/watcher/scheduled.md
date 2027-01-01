# Watcher: scheduled work

This page states the work the [watcher](index.md) does on a clock rather than per pull request: the scheduled audits, the triage run, Kaizen's own runs, the security alert reads, the daily cleanup and the machine checks before each poll. The other watcher pages: [the overview](index.md), [start order and limits](start-order.md), [follow-ups and merges](follow-ups.md), [config](config.md).

## Maintain and backlog runs

The default [triggers](config.md#flowtriggers) `maintain` and `backlog` start the audits, which change nothing in the repository and leave one [plan issue](../plugins/questions.md#plan-issues) for you; planning is never scheduled. Each is off until the user, owner or local config switches it on.

- **Triggers.** `maintain` starts the flow `builtin/maintain`, the maintain skill as `recurring audit-only`, Mondays at 04:00; `backlog` starts `builtin/backlog`, the backlog skill as `autonomous`, Thursdays at 04:00; both by the watcher machine's clock unless their `timezone` names a zone. `maintain-merges` and `backlog-merges` start the same flows after 25 merges to the default branch, bots' merges left out. A layer sets their `enabled`, `flow`, `at` or `count`, `activeHours`, `timezone`, `maxRunsPerWindow`, `models`, the candidates the run's build step runs on, and in the user config `precheck`, a command that can skip a run with no session; after failed runs in a row the schedules back off ([`flow.triggers`](config.md#flowtriggers)); a project config only switches one off, names a later or rarer `at`, raises `count` or narrows `activeHours`.
- **Runs.** Each start is a flow run of no issue, as a `schedule` or `merges` trigger's ([`flow.triggers`](config.md#flowtriggers)): after the repository's ready issues, one at a time per repository with the other `schedule` and `merges` triggers, and only with the usage room a background trigger needs ([`flow.triggers`](config.md#flowtriggers)); a time missed while the watcher was off starts once. Its steps then take their turn as a flow run's ([Start order](start-order.md#start-order)).
- **No change, no run.** A due time starts nothing when nothing changed since the last run the trigger or its `-merges` twin started: for `maintain` no merge to the default branch, bots' merges left out; for `backlog` no such merge and no issue or pull request changed but the watcher's own backlog and maintain plans. The time passes, and the log says why. A `-merges` twin counts its merges from that last run too, so neither starts the same audit right after the other. A manual `cedarloom triggers run` counts for neither.
- **Backlog.** The `backlog` run fetches with `--trusted-only` and reads issues from that fetch only ([Limits](#limits)). Its result's `drafts` hold one proposal per decision card or cluster, at most 10.
- **Plan.** Neither run writes to the tracker. When one ends done, the watcher files its result's `drafts`, a maintain run's findings or a backlog run's proposals, as one plan issue, `Plan: maintain <date>` labelled `cl:from-maintain` or `Plan: backlog <date>` labelled `cl:from-backlog`, each also `cl:needs-human`, or adds them to that kind's open plan, and logs which items it filed. Nothing is built from it until you accept items. A draft that fails the plan's checks is left out, named in the log. Security findings stay out of the plan: the summary gives only their count. A run of any other flow that ends `proposals-only` files its `drafts` the same way, in a plan of its own titled by the flow's id.

## Triage run

A triage run gives each open ticket without a risk or a priority label the missing one, so a ready ticket builds at once and its place in the [start order](start-order.md#start-order) is known. It suggests only: it asks nothing, changes no text, starts no work, and never replaces a label.

- **Start.** Two default [triggers](config.md#flowtriggers) start the flow `builtin/triage`, both off until the user, owner or local config switches them on: `triage` every day at 05:00, and `triage-opened` when a ticket opens, on the watcher's next read of the repository's issues. A run takes every ticket that lacks a label, so a ticket that opens while one runs starts no second. By hand: `cedarloom triage [<owner/repo>]`, with `--dry-run` to set nothing. In the app: **Run triage** in the Triage view, which asks first and shows the run and its result; an app that only reads shows the last triage alone.
- **Which tickets.** A script lists the open tickets of the repository, and of each [outside tracker](start-order.md#outside-trackers) whose issues build in it; plan issues and questions to you are left out. Where none lacks a label, no model runs.
- **The call.** One call on the `triage` role, without tools, judges up to 20 tickets, by the same prompt and answer check as the [triage step](start-order.md#triage-and-refine) of a ready ticket. The watcher runs one round a poll until no ticket is left, and asks once more for a ticket whose answer was unusable; after that it has no triage until the next run.
- **Priority.** `cl:p1`, `cl:p2` or `cl:p3` says what the ticket brings your users and your work, not how hard or risky it is; unsure, `cl:p2`. A priority changes the start order alone, never the model, the effort or the checks.
- **Tickets of others.** A ticket whose author's text does not count ([trusted text](follow-ups.md#trusted-text)) is judged in a call of its own and gets at least `cl:risk:high` and at most `cl:p2`.
- **Too thin.** A ticket a worker would have to guess at gets no label and is listed with what is missing. It is judged again once it changes.
- **Result.** `cedarloom triage --last` prints the last triage: the labels it set with their reasons, the tickets too thin, and those without a usable answer. It is kept in `triage.json` in the watcher's state folder.

## Kaizen by itself

Kaizen's paid work, [scoring finished tasks](../monitor.md#rubric-scores) and [finding the causes of failures](../monitor.md#improvements), starts with a click or a command. With `kaizen.auto` in the user config the watcher also starts it, within the rules set there. `cedarloom config set kaizen.auto '{"tokensPerWeek":1000000}'` or the switch on the Kaizen page of the app turns it on, and `cedarloom config set kaizen.auto null` off.

- **Off**, the default: nothing paid runs by itself. The app's Inbox names once a week how many tasks and failures wait, if any do.
- **Limit.** `tokensPerWeek`, a number of your choice, is what Kaizen may spend by itself in any 7 days; what you start yourself does not count. Each piece of work starts only while its estimated tokens fit in what is left; a smaller one behind it may still go. The run then prints `stopped at the limit`, and the Kaizen page says so.
- **What it does.** `actions`: `score` grades the finished tasks of the last 7 days no one scored, where `features.judge` is on for their repository; `causes` finds the causes of each project's new failures and keeps [local proposals](../cli/proposals.md), where `features.kaizen` is on. Each task and each project is taken at most once in 7 days, also after a failed try; work a stop cut off counts its estimated tokens and is taken again. It never files an issue: filing stays your click or command.
- **Where and when.** `repos` names the repositories it works on, all by default. `hours`, as `HH:MM-HH:MM` in this machine's time, is when it runs; at its end a running one stops.
- **Gives way.** A run starts at most once an hour, on a poll where no start waits for the host limit: the [worker cap](start-order.md#worker-cap), the usage limit, a machine incident or no candidate that can run. No [ready issue](start-order.md#ready-issues) of a watched repository in the [work mode](config.md#work-mode) `active` may wait for it either. None starts while the host's [`maxTokensPerWeek`](start-order.md#limits-per-scope) is reached. It works only on the models with room under their usage lines, and a task whose jobs need several judges waits until each has room, and it stops once such a start waits.
- **Process.** A run is a process group of its own, one at a time, with its output and exit status in `kaizen-auto.log` in the watcher's state folder; `kaizen-auto.json` there keeps when the last one started and the running one. Its wrapper, `packages/watcher/src/timed-run.mts`, stops the group at the end of `hours` with `SIGTERM`, and with `SIGKILL` once the script ends or a minute later. `cedarloom stop` and switching `kaizen.auto` off stop a running one the same way. What each piece of work cost is kept in `kaizen-auto.jsonl` in CedarLoom's state folder, which [`cedarloom kaizen auto`](../cli/kaizen.md) sums up.

## Security alerts

When `alerts.enabled` is on, the watcher reads each watched repository's open Dependabot, code scanning and secret scanning alerts every 10 minutes (on the first poll at least 10 minutes after the last read). A kind it cannot read (the feature is off, or gh lacks access: secret scanning alerts need an admin of the repository) is logged and skipped. A code scanning alert without a security severity is a code quality finding and is left out. It reads secret scanning alerts with `hide_secret=true`, so GitHub's answer holds no secret, and takes only their number.

- **Fix.** While the default trigger `alerts` is on (off by default, [`flow.triggers`](config.md#flowtriggers)) and within its `activeHours`, a Dependabot alert whose advisory names a patched version starts one [flow run](index.md#flow-runs) on the new branch `cedarloom/dependabot-<number>` from the default branch: of the trigger's `flow`, else of the template `flow.select` or `flow.default` picks for the repository, at the critical class, as a security fix. The default, `builtin/implement`, reviews nothing; `builtin/implement-review` adds its security review. Its build step's brief carries the task, built from the alert's checked fields alone: update the package to the lowest release at or above every patched version, and change nothing else. Its steps and gates run as the template sets them; its pull request closes no issue, and the owner gate of its merge opens in the run's journal, where `cedarloom gate` and the app's inbox resolve it. Alerts of the same package and manifest share one run. The log line of the start names why Dependabot brings no fix.
  - **Dependabot first.** A fix starts only when Dependabot brings none:
    - its security updates are off or paused in the repository, or the host has no such tool;
    - it reports an error for the alert;
    - its pull request fails a check its base branch requires (any check, where the base requires none by name) on its newest commit, or closed unmerged while the alert is open; where it has several open ones, each fails;
    - it opened no pull request within `waitHours` of the alert, a key of the trigger `alerts`: whole hours from 0 to 168, by default 2, in the user, owner and local configs.
  - Until then the fix waits, with a log line. An open Dependabot pull request that fails nothing starts none: GitHub names it for the alert, or its head branch (`dependabot/<package manager>/<manifest folder>/<package>-<version>`) or its title (`Bump <package> from ...`) does. It is followed as any other pull request. After it merged, GitHub has an hour to close the alert.
  - A state the watcher cannot read is a gap, which the log names, and never counts as no fix. An unread setting of the security updates counts as on, so the wait applies: GitHub shows it to an admin of the repository alone. While what Dependabot did for the alerts cannot be read, no fix starts, also beside a pull request of it that fails. While the time an alert opened cannot be read, its `waitHours` does not end, unless it is 0.
  - The worker cap applies: a start that does not fit waits for the next alert read, and a run holds its slot until its pull request opens, between its steps too. `cedarloom cancel` stops a run by its pull request, or a retry by its owner issue. A first try has neither before its pull request opens: `cedarloom stop` stops it with every other worker, and its run ends failed, which opens the issue below. The pull request then follows the rules of [Follow-ups and merges](follow-ups.md), merge included, and a follow-up starts only once the run's build worker has ended. A worker of the run still running past its `minutes` cap of [active time](start-order.md#active-time) is stopped as a follow-up worker is, and its step fails.
  - A fix run holds its alerts while it is open, and once ended until its end is settled. While such a run's start cannot be read, no alert fix starts in its repository, and the log names the run.
  - An alert stays with its fix while `alerts.json` names an owner issue for it, or a holder still there: a flow run of the journal, or a job of `jobs.json` that runs or has a pull request. One whose holder is gone without either gets a new fix. While a flow run journal cannot be read, no alert fix starts.
- **Owner issue.** Any other alert, and with the trigger `alerts` off each fixable alert no Dependabot pull request covers, including one whose package, manifest or version does not look like one, goes to you in an issue labelled `cl:needs-human`.
  - **One per package.** The Dependabot alerts of one package, ecosystem and manifest share one issue, titled `Security alert: <package> (<ecosystem>) in <manifest>`, whose body links each alert. The severity and patched version are on the alert's page, not in the issue, as they can change. A secret scanning alert, or one whose package, manifest or scanning tool does not look like one, gets its own, titled `Security alert: <kind> #<number>`, as does a package whose title would pass 200 characters, by its first alert. On a public repository the issue shows the package to everyone.
  - **One per scanning tool.** The code scanning alerts of one tool, such as CodeQL or OpenSSF Scorecard, share one issue per repository, titled `Security alert: <tool> (code scanning)`. It names only the tool, links each alert up to 300, fewer where the links are long, and says how many more there are. Fix an alert in the code, or dismiss it with a reason.
  - **Adding.** A new alert joins the open issue of its package or scanning tool. Where you closed that issue, it stays closed and a new one links the new alert and the earlier ones still open. An alert whose patched version came or went keeps its issue.
  - **Closing.** An alert that GitHub no longer lists as open, fixed or dismissed, leaves its issue, and the watcher closes the issue with the last one. It closes nothing for a kind of alerts it could not read. While a fix run works on an alert, the alert stays in its issue; the issue of a failed fix takes it over, and keeps it while that issue is open and links it, also where the patched version goes away. While the watcher cannot read that issue, it changes nothing for the alert, and the log names it. An alert that opens again is a new one.
  - **Several open issues.** Where alerts of one package each have an open issue in `alerts.json`, each keeps it until its alert is gone, and a new alert joins the oldest. The alerts of one scanning tool move to its oldest open issue, with those of its closed ones, and the watcher closes its other open issues.
  - **Secrets.** A secret scanning alert always gets this issue and never a worker: only you can rotate the secret, and the issue says so without naming it.
  - **Finding it again.** Without an entry in `alerts.json`, the watcher finds the issue by its title among its own issues: an open one gets the current text and the label again, one you closed that links every alert stays closed, except as Reopen says. It opens, updates, closes or reopens at most 10 such issues per read; the rest wait for the next one, and the log names each alert that waits for its first issue.
- **Reopen.** A high or critical alert, or a secret scanning alert (it has no severity), that GitHub still lists as open 7 days after you closed its owner issue reopens that issue with one comment that links the alert. Each reopen needs a new close, so an issue, and with it its package or scanning tool, reopens at most once per 7 days. Where the alerts of one package or tool have several closed issues, one reopens and takes in the others' alerts; where one is open, it takes them in and none reopens. The closing times come from one search of the watcher's closed `Security alert` issues per read, made only while such an alert has an owner issue. Fix the alert, or close it in GitHub, to stop. A failed fix run's issue never reopens this way: closing it retries the fix.
- **Failed workflow issue.** No push runs a scheduled or deploy workflow, so its failure never turns the default branch red. Every 10 minutes, with `alerts.enabled` on or off and in every mode of a watched repository, the watcher reads the newest 100 completed GitHub Actions runs on each watched default branch. For each workflow it takes the newest run of a `schedule`, `workflow_dispatch`, `repository_dispatch` or `deployment` event, while the workflow is active. A release run's branch is its tag, so that read never lists one.
  - A failed run (failure, time-out, startup failure) gets one issue labelled `cl:needs-human`, titled `Workflow failed: <workflow file>`. Its body links the run and quotes the last 60 lines, at most 4,000 characters, of up to 5 failed steps, each by job and step, cut and left out as in a [follow-up's brief](follow-ups.md#follow-ups). On GitLab it links the run alone, as a project can keep its job logs from people who read its issues. A newer failed run writes the issue again and reopens it once closed; an issue that already quotes the run stays as it is, also one you closed. A passing run closes the issue with a comment that links the run. A cancelled or skipped run changes nothing.
- **No fix pull request.** A fix run that ends without a pull request on its branch gets one more issue for the job, `Security alert: <kind> #<number>: fix not done` after its first alert, whose body names the run and its branch and links every alert it covered. It says how the run ended and that `cedarloom run show <run>` says why; the provider's own reason goes to the log only. When the branch is on origin, the issue says to delete it before a retry. A fix you cancel (`cedarloom cancel`) before its branch is on origin gets no such issue: its alerts get a new fix on the next alert read, a retry keeping the issue it retries. The watcher reads no comment on that issue.
- **Retry.** `alerts.json` records that issue on each of the job's alerts. Close the issue to retry: on the next alert read, the alerts of a closed issue that GitHub still lists as open get a new fix, grouped as above, or with the trigger off a place in the owner issue of their package. If that one fails too, the watcher reopens the same issue with the new text. Dismiss the alerts in GitHub to stop: a dismissed alert is not open, so it never retries. While the issue is open, nothing retries; a deleted issue ends the retries of its alerts, and a retry whose issue is gone opens a new one. The issue body says so in one line. A worker of another provider that waits for an answer before it opened a pull request is stopped and handled the same way.
- **Once.** `alerts.json` remembers each alert by repository, kind, number and action, so an alert gets one fix run or a place in one issue, apart from a retry, until GitHub no longer lists it as open. An alert first sent to you gets a fix run once GitHub names a patched version, while the trigger `alerts` is on. A fixable alert sent to you while it was off stays with you when you turn it back on.
- **Brief.** The brief holds only checked fields: ecosystem, package, manifest, patched versions, severity and a link the watcher builds from the alert's number. No advisory text reaches a worker.

## Daily cleanup

The watcher cleans up once at start, after its first poll started its work, then on the first poll after `watch.cleanupTime` each day, and on the next poll after `cedarloom clean` asks for it. While the home folder has 20 GiB free or less, the floor under which no worker starts, it also cleans up on the next poll, at most once an hour; that run reads only the newest 100 merged pull requests of a repository and leaves out the mishaps and the health notices. Each run ends its log with one line: the disk space it freed, what is free now and what its leftovers still use by kind ([Disk use](#disk-use)). A job, clone, branch or folder it keeps for the same reason as the run before gets no new line. `cedarloom clean --dry-run` lists what it would do with each job folder and changes nothing ([CLI](../cli/clean.md)).

Only the watcher of the installed service, whose service file ([Start and stop](index.md#start-and-stop)) names its [state folder](../architecture.md#state), cleans outside that folder. Any other, such as one on a state folder of its own or one that `start` runs in the background because no service manager can, removes only what belongs to its state folder: its workers with their containers, job folders, records and the worktrees git should forget there. It leaves out the session scratch folders, the shared dev container images and volumes, the images of workspace folders elsewhere, and the agent worktrees and branches of clones elsewhere, and says so once in its log.

The cleanup acts only on this machine:

- **Workers.** It removes a worker through its session provider's `cleanup` once the worker has ended (done, failed or stopped), its question and follow-up count are posted, and its pull request is merged or closed, or it has no pull request and started `daysKept` days ago or more. The ended worker of an open pull request stays until that is merged or closed. A running worker, one that waits for an answer and one whose status cannot be read stay.
  - The provider keeps a worktree with an unfinished git operation, uncommitted or untracked files or commits that no origin branch holds. A built-in provider's worker of a merged or closed pull request that holds such work goes `daysKept` days after the merge or close: the provider first saves its work to [a salvage folder](#salvage) and checks it. This step reads only the user and local config, where `daysKept` lives, so it runs also when the repository's `cedarloom.json` is refused; the clone steps below need that config and are skipped for such a repository, with the error in the log.
- **Unlisted job folders.** It hands each job folder of the plain and terminal providers that no `jobs.json` record names (a record removed by hand, a reset `jobs.json`) to the provider's `cleanup` once the folder and the files directly in it last changed `daysKept` days ago or more, by the user config's `daysKept`, and at least an hour ago. The provider refuses a running worker. It keeps a worktree with uncommitted, untracked or unpushed work until nothing in it and no commit or staged change there changed for `daysKept` days either and no process works in it; then it saves that work to `salvage/<job>` in the [state folder](../architecture.md#state), checks the copy and removes the worktree, as for a closed pull request. A folder without a worktree goes, and one whose worktree its caller made goes without it. One without a readable `job.json` stays, and the log names each folder kept with the reason. The dependency folders of a worktree that stays go at the first cleanup after its worker's end, by the rules under Dependency folders below, unless its caller made it or a listed or running job, or one of another provider, uses the same worktree.
- **Unused folders.** It lists each folder in CedarLoom's [state folder](../architecture.md#state) that no part of the installed version uses, such as one of a feature that is gone, with its size. The folder of the [mishap log](../plugins/rules.md#mishap-log) is in use, by `monitor.folder` too. Only the cleanup that `cedarloom clean` asks for takes an unused one away, once nothing in it changed for `daysKept` days, and at least an hour, and no process holds a file in it.
  - The worktree that a job folder in it made goes first, by the rule of an unlisted job folder. One whose worker runs, that another job uses, that changed in that time or that the provider keeps, and any other git repository in the folder, keep the folder as it is.
  - The rest moves whole to `salvage/unused-<name>`, since the cleanup cannot tell what it is, and goes from there after `watch.logDays`. A link in the state folder and a single file there stay.
- **Clones.** It works in each watched clone that exists, its own clones included; it makes none and deletes none, not even the clone of a repository it no longer watches. A repository it no longer watches whose workers `jobs.json` still lists gets the cleanup too.
- **Worktrees.** In each watched clone it makes git forget each worktree of CedarLoom's own, in its [state folder](../architecture.md#state) or in `<clone>.worktrees`, whose folder is gone, naming each in the log. Any other worktree whose folder is missing stays known to git, and so does its branch, as its disk may only be unmounted: `git worktree prune` drops those.
- **Agent worktrees.** In each watched clone it removes a worktree under `<clone>/.claude/worktrees/`, where Claude Code keeps its agent worktrees, when its real path is inside that folder and holds only printable ASCII without a backslash, it has no changed or untracked file, no ignored file (such as a local `.env`) outside an ignored dependency folder (`node_modules`, `.venv`, `dist`, `build` or `.turbo`) that holds no `.git`, no tracked file marked assume-unchanged or skip-worktree (git status hides their edits) and no unfinished rebase, merge, cherry-pick, revert or bisect, no process has its working folder inside it, and its HEAD is in the head of a merged pull request of its branch or, detached, in an origin branch.
  - After the process check it reads the worktree's HEAD, files and operations again and keeps it if any changed; only a change made in the moment between that read and the removal is lost. Its branch then goes through the branch step below. Worktrees elsewhere (Orca's, the providers' job worktrees) stay. The log names each removed worktree and each kept one with the reason.
- **Branches.** In each watched clone it deletes a local branch (`git branch -D`) whose tip is in the head of a merged pull request from that repository, unless it is the default branch or a worktree has it checked out. GitHub keeps that head after the branch is deleted, so a squash-merged branch loses nothing. A branch with commits past that head, such as a long-lived branch merged once or a reused name, stays, and so does one whose pull request head the clone does not have. The cleanup reads a repository's merged pull requests once, the newest 5000, for its agent worktrees and branches: one merged before them stays, and a failed read deletes no branch and no agent worktree on one.
- **Compile cache.** Once the plugin version differs from the last cleanup's, it empties `compile-cache` in the [state folder](../architecture.md#state), the compiled code of the hooks and the watcher, whose files name no version; it follows no link, and their next start fills it again.
- **Dependency folders.** In each ended worker it keeps, whose end it has dealt with, it removes the `node_modules`, `.venv`, `dist`, `build` and `.turbo` folders that git ignores whole, at the first cleanup after its end, unless a process holds a file or working folder in it. A folder reached through a symbolic link, one that holds a `.git` and one with a tracked file stay. It acts only where the provider's status names the top of a linked worktree, or of a sandboxed job's own clone, never in your own clone.
- **Session scratch folders.** It removes a Claude Code session's scratch folder, `<temp>/claude-<uid>/<project>/<session>/`, once nothing in it changed for 3 days, no process holds a file or working folder in it, no open session names it in `~/.claude*/sessions/` and its transcript `~/.claude*/projects/*/<session>.jsonl` did not change for 3 days. A folder without a transcript there (Claude Code deleted it, or the session uses another config folder) waits 30 days, Claude Code's default transcript retention. `<temp>` is `CLAUDE_CODE_TMPDIR` of the watcher's environment, else `/tmp` on macOS and the system temp folder on Linux; `CLAUDE_CONFIG_DIR` of the watcher's environment counts with the `~/.claude*` folders, and so does each [session profile](../providers/accounts.md#session-profile-folders) in the folders an accounts provider names or named before. A session whose transcript lies in its profile alone waits 3 days, not 30. No scratch folder goes, and the log says why, while Claude's accounts provider has not named its folders yet, or while their list, one of them or the record of an open session cannot be read. Only folders named by a session ID go, never through a symbolic link.
  - **Antigravity.** It empties the scratch folder of an Antigravity CLI conversation, `~/.gemini/antigravity-cli/brain/<session>/scratch/`, by the same rule: the conversation's other files count as its transcript, and it is open while a process holds a file that names the session. The conversation itself always stays. A fork gets no copy of the source conversation's scratch files, so they go with the source's days. Nothing tells its project's folder, so the next rule does not reach it, the one for clones of a local folder does. Codex, OpenCode and Copilot CLI name no scratch folder of a session's own.
  - **Project folder gone.** While a session folder stays although its project's folder is gone, it loses early what a tool or a remote gives back, unless a process holds a file in it, an open session names it or its transcript changed in that time: each `node_modules` and `.venv` in which nothing changed for 12 hours, and each clone in which no file changed for a day. Everything else in it, a `dist` or `build` folder too, waits as above.
  - **Clones of a local folder.** A clone whose every remote is a folder on this machine, as a review makes them, goes by the same rule while the project's folder is there too, when the session's transcript is known. The remotes of the repository in that folder count in its place, so work that only that folder holds, a branch of it that was never pushed too, keeps the clone. So does a folder that is gone, that git cannot read or that is itself a clone of a local folder.
  - A dependency folder that holds a `.git` or a file git tracks stays, and so does one in a clone git cannot read or beside which a process works.
  - A clone goes only with its own `.git` folder, no changed or untracked file, no ignored file (such as a local `.env`) outside an ignored `node_modules` or `.venv`, no tracked file marked assume-unchanged or skip-worktree, no unfinished operation, no git hook of its own, nothing in `.git` that git itself does not write (such as Git LFS files), no other repository or linked worktree and no process working in it. No other clone in the scratch folders may borrow its objects (`git clone --shared`), and a folder there that cannot be read, which could hold one, keeps every clone. Every commit and annotated tag of its branches, tags, stashes, reflogs, `ORIG_HEAD` and `FETCH_HEAD` must be on a remote on another machine, reached over HTTPS or SSH. The clone's own remote-tracking branches prove nothing, so the cleanup asks the remote: it lists its refs and fetches its branches into a temporary repository, never into the clone. Without an answer the clone stays. It is read again right before its removal; its git settings (`.git/config`, `.git/info/exclude`) go with it. The log names each clone it checked and kept with the reason. After 5 minutes a cleanup checks no further clone of that agent.
  - A project's folder counts as gone when no path on this machine gives the session folder's `<project>` name. A name of 200 characters or more, one on a volume that may not be mounted (`/Volumes`, `/mnt`, `/media`) and one that a folder it cannot read could hold do not count.
- Each reads the open files from an `lsof` run of its own; without `lsof`, or when it fails, it keeps everything and the log says so. The log names each removed folder with its disk use; hard links and clones can make that more than the space freed.
- It deletes uncommitted, untracked or unpushed work only through a salvage, except in a session scratch folder, which goes whole after its 3 or 30 days with all it holds: the provider and the agent worktree check refuse such a worktree and the branch check keeps such a branch, and the log lists each with the reason.
- **Worker containers.** It handles each `podman` and `docker` container whose `devcontainer.local_folder` or `com.docker.compose.project.working_dir` label is in the state folder of a built-in session provider (`<state>/cedarloom/session/<provider>/`): a job folder, a slot in `slots/` or a folder inside one, and right after each container it removes the images built for it, the way a provider's `cleanup` removes a job's containers ([Session providers](../providers/session.md#command)).
  - It finds a container's job by the worktree each job folder's `job.json` names. A container in the worktree of a plain job whose worker no longer runs, or in a plain slot that no job holds, goes at any age, a running one stopped first: this catches the containers of jobs that ended while the watcher was down. Its Compose images go only for a job it found. Any other container goes once it is stopped, its folder is gone and it was created and last stopped more than a day ago.
  - It runs no `prune`. A container of a plain job whose worker runs or whose `job.json` it cannot read stays, as does one in a plain slot while a `job.json` is unread, and so does a running one, one in the worktree of another provider's job (the job's own `cleanup` removes it, and a waiting worker keeps its container), one whose folder still exists, one stopped less than a day ago or at an unknown time, one of another folder (a worktree beside the clone too) and an image a container uses.
  - Then, on each engine whose images it read and on `containerEngine`, it removes every [shared dev container image](../providers/session.md#shared-dev-container-image) and the package cache volume `<shared image repository>-packages` of each repository whose clone it does not cover (one it no longer watches and no `jobs.json` record names), named from its clone as a worker's worktree names them, so a path that is a linked worktree names its clone, unless a container uses them; a clone that exists but cannot be read stops this step; of a repository it covers, the provider's rules hold. It removes no volume of another name, and none with `--force`.
  - Then it removes each image the dev container CLI built (`vsc-<folder>-<hash>`) for a workspace folder that is gone, once the image is 2 days old and no container uses it or an image built on it. The hash is that of the folder's path, so only a folder that lay beside a worktree of a watched clone or in `~/orca/workspaces/<repository>/` is recognized; any other image stays, such as a Compose one, whose name holds no path, and one of a folder on a volume that may not be mounted. On macOS the Podman machine then gives its free blocks back (`fstrim`).
  - The log line starts each list with its count (running containers stopped, containers removed, images removed, volumes removed), for a leak trend, and names each kept container with the reason.
- It lists the stopped `podman` and `docker` containers left and warns when the state folder or a watched clone has less than 20 GiB free.
- **Run journals.** It removes the folder of each [run](index.md#start-and-stop) that ended `daysKept` days ago or more, by the user config's `daysKept`, after folding its summaries into `tasks.jsonl`, `scores.jsonl` and `proposals.jsonl` once more and its `merge.before` verdicts into `point-runs.jsonl`, which holds each for twice the user config's `kaizen.unusedFenceDays`, as a [removal proposal](../monitor.md#kaizen-measures) needs a run from before those days too; also a take's released run, and a job's run whose end was never written, once `jobs.json` no longer names their job, `daysKept` days after the release or the start. A run with an active claim stays, and so do an ended run whose job `jobs.json` still names, as that of an open pull request, a [flow run](index.md#flow-runs) whose pull request, or another one of its branch, is open and an unreadable one, which the log names.
- **Log.** It deletes the log parts, task records, `sessions.jsonl` lines, action logs, recorded actions, choices, lines of `kaizen-auto.jsonl`, salvage folders and unused [inventories](../monitor.md#inventory) older than `watch.logDays` ([Log](index.md#log)).
- **Mishaps.** While `monitor.scripts` is on in the user config, it runs `mishap.mts detect` last, which records failed worker ends, CI jobs red on many pull requests and unclassed held starts in the [mishap log](../plugins/rules.md#mishap-log); the log names each cause it recorded, among them one per warned or failed [health check](../monitor.md#health-notices). With `monitor.issues` on it then files one issue per fixable health check.

### Salvage

A built-in provider's `cleanup <job> --salvage <folder>` saves the work of a job's worktree to `<state>/cedarloom/salvage/<job>/` before it removes the worktree with `--force`:

- `commits.bundle`: the commits from origin's default branch (`origin/HEAD`) to HEAD, merge commits included, when HEAD is not in that branch. `git bundle verify` checks it.
- `refs.bundle`: the same for each other branch and tag of a sandboxed job's own clone whose commit is not in that branch, checked the same way. A tag on a file, or a tag's own message on a commit that `origin` has, is not saved.
- `changes.diff`: every changed and untracked file against HEAD, binary ones too, made in an index of its own, so the worktree's index stays as it is. Applied to HEAD in another index, it must give back the same tree, byte for byte, or nothing is saved.
- `README.txt`: the job, its clone and branch, its HEAD and the commands that restore the work in a checkout of the repository.
- `state.txt`: the HEAD and tree it saved.

It saves nothing, and the worktree stays, while a git operation is unfinished, while the worktree holds a nested repository or submodule, a file marked assume-unchanged or skip-worktree, a changed file that a git filter rewrites on add, or when `origin/HEAD` is not set (`git remote set-head origin --auto` sets it). It never writes over a salvage folder that exists: one (`<job>/` or a `<job>-<n>/`) that holds the same HEAD and tree is the salvage of an earlier cleanup whose removal did not follow, and the worktree goes; otherwise the work goes to the first free `<job>-<n>/`. A file the worktree changes during the salvage keeps the worktree, with the salvage folder. Ignored files are not saved.

### Disk use

At the end of each cleanup but one for low disk, the watcher measures what CedarLoom leaves on this machine, beside its polls, and writes it to `disk.json` in its state folder; until then the file holds what this cleanup kept, with the sizes of the one before. [`cedarloom status`](../cli/status.md) prints it, and [`cedarloom doctor`](../cli/doctor.md) warns once the cleanup kept more than 10 GiB of it or a folder needs you, which the app shows in its attention list. The kinds:

- **Job folders**: the session providers' job folders and slots, and each job's worktree elsewhere.
- **Scratch**: the agents' [session scratch folders](#daily-cleanup), those of open sessions too.
- **Images and volumes**: the dev container images and package cache volumes of CedarLoom on `podman` and `docker`, as `system df -v` tells it.
- **Logs**: every other folder and file in the state folder that CedarLoom uses.
- **Salvage**: the [salvage](#salvage) folders.
- **Unused folders**: those of the state folder that no part of CedarLoom uses.

With them it names each job folder, scratch clone and unused folder that the cleanup kept, its size and why, and whether it waits for you, as no later cleanup removes it on its own: a job whose work a salvage refuses, or an unused folder until `cedarloom clean`. The sizes come from `du`; a kind it cannot read says so.

## Machine checks

With `containerEngine` set in the user config, the watcher runs its machine checks on that engine before each poll. Without it, it checks nothing, and an engine this machine has installed but its workers do not use holds no start. No other engine is checked. With `"docker"` it checks that `docker info` exits 0 within 30 seconds (**Docker answers**). With `"podman"`:

- **Podman answers.** `podman info` exits 0 within 30 seconds. A `podman` on no folder of PATH fails this check, and so, outside Linux, where Podman runs in a VM, does a `podman machine list` that fails or times out.
- **Podman VM disk.** On the first running Podman machine, its root file system is under 80 % full, read with `podman machine ssh <machine> 'df --output=pcent /'`. A disk it cannot read fails the check too.

A failed check opens a machine incident; the first poll on which no check fails ends it, also one that no longer reads the failed check, as once no Podman machine runs. The log notes each failed check on every poll.

- **Notifications.** An incident sends one notification at its start and one at its recovery. Each names the check, the measured value and the command to look further, and no hostname or path. It goes to the log and to each [notify provider](../decisions/0009-providers-by-capability.md): a desktop notification, `osascript` on macOS, `notify-send` on Linux where it is installed. With `notify.ntfy` in the user config, the watcher also posts it to the ntfy topic [whose URL it names](#addresses-for-notices), one HTTP POST per notification that follows no redirect, with the notice's link, where it has one, as the `Click` header, so a tap opens the issue or pull request ([ntfy publish](https://docs.ntfy.sh/publish/)). ntfy.sh needs no account: the topic name is the secret, so pick a long random one and subscribe to it in the ntfy app. A self-hosted ntfy server works the same way.
  - **Chat.** With `notify.chat` in the user config, the watcher also posts it to each [Slack, Discord, Teams or Google Chat](#notices-in-a-chat) there; one that fails is logged and stops no other.
  - **Command.** With `notify.command` in the user config, the watcher also runs that program, by its absolute path and with no shell, and writes each notification on its stdin as one JSON line, the [notice](#the-notice). One command reaches many services through a [relay](#relay-to-mail-and-more). A command that exits non-zero or runs past 30 seconds (then killed) is logged once per notification, by its exit or signal alone, and the poll goes on.
  - **Extensions.** With `notify.providers` in the user config, the watcher also sends each notification to those notify providers of approved extensions ([Config](config.md#keys)); one that fails is logged and the poll goes on.
- **Restart.** When Podman does not answer, the watcher runs `podman machine start` once per incident, and the poll goes on without waiting for it. It never prunes and removes nothing.
- **Held starts.** While an incident is open, the watcher starts no worker or weekly run, and the log says `held: machine incident`. Merges, labels, comments and reruns go on.
- An incident lives in the watcher's memory: a restarted watcher checks again on its first poll.

### Heartbeat

A machine incident is reported by the machine itself, so a crashed watcher, a sleeping laptop or a dead machine reports nothing. With `notify.heartbeat` in the user config, an outside service notices that silence:

- After each finished poll, the watcher sends one HTTP GET to the URL [it names](#addresses-for-notices), which follows no redirect. While a machine incident is open, it sends it to `<url>/fail` instead, so the service shows the failure too ([signaling failures](https://healthchecks.io/docs/signaling_failures/)). A poll that fails sends nothing.
- A failed ping, also one whose URL cannot be read, is logged as `heartbeat not sent` and the poll goes on. The log never names the URL.
- Example with [healthchecks.io](https://healthchecks.io/), whose free plan monitors 20 checks: add a check with a period of 3 minutes, the watcher's poll interval, and a grace time of your choice, such as 15 minutes for a few missed polls. Save its ping URL, `https://hc-ping.com/<uuid>`, in a file that `notify.heartbeat` names, and pick how the service alerts you. The URL is the secret: anyone who has it can ping the check.
- The watcher keeps the last ping's time and whether it was sent in `heartbeat.json` in its state folder; why a ping failed is in `watcher.log` only. `cedarloom doctor` shows them in its heartbeat row, a failed ping as a failure, and notes a missing `notify.heartbeat`.
- Route the service's alerts where you look: healthchecks.io sends them to an ntfy topic or a Slack channel through an integration of the check ([Slack integration](https://healthchecks.io/integrations/add_slack/)), so a dead watcher reaches the same place as its notices.

### Addresses for notices

The URLs of `notify.ntfy`, `notify.heartbeat` and each chat of `notify.chat` are secrets: whoever knows one can post or read there. The user config names each by a file or a command and never holds it, and the loader refuses a URL in its place with an error that does not show it:

```json
{
  "notify": {
    "ntfy": { "file": "/Users/me/.local/share/cedarloom-secrets/ntfy-topic" },
    "heartbeat": { "command": ["/usr/bin/security", "find-generic-password", "-s", "cedarloom-heartbeat", "-w"] }
  }
}
```

The watcher reads them as a sandboxed worker's credentials, with the same [rules for files and commands](../providers/sandbox.md#the-keys) and 10 seconds for a command: a file only you can read (`chmod 600`), in no folder a worker reads or writes, so not in your CedarLoom config folder. It reads the URL again for each notice and ping. One it cannot read, or that is no `https` URL with a path, sends nothing (only a chat's may have a query), and the log says why. To see it at once, run `cedarloom notify test`.

## The notice

A notice goes out only: answers are given on the ticket, or in a [chat you connected](chat.md) ([0026](../decisions/0026-answers-from-a-chat.md)). A command and an extension's notify provider get each notice as one JSON object:

| Field | Holds |
|---|---|
| `title` | `CedarLoom` |
| `body` | the text every place shows |
| `kind` | `needs-human`, `owner merge`, `red default branch`, `step failed` or `run failed` for an [owner step](#owner-steps), else `machine incident`, `machine recovery`, `watcher ends` (it keeps ending), `polls fail` (three in a row failed), `token rights` (the host refused the watcher's token a [right](../providers/index.md#gitea-and-forgejo)), `agent held` (its workers ended without a result, or it refused their work), `guard failure`, `new action kind` or `test` |
| `repo`, `number` | the issue or pull request, for an owner step; no `number` for a failed run of neither |
| `url` | its link; absent for an issue of an [outside tracker](start-order.md#outside-trackers) |

`cedarloom notify test` sends one notice of kind `test` to every place that is set up (the desktop notifier where installed, `notify.ntfy`, each chat of `notify.chat`, `notify.command`, each of `notify.providers` and a connected chat), prints `<place>: sent` or `<place>: not sent: <why>` for each, and exits 1 when one failed or none is set up.

### Notices in a chat

Slack, Discord, Teams and Google Chat take a notice as a web request to an address they give you, an incoming webhook. CedarLoom sends there itself: no server, public address or other tool is needed.

1. Create the webhook in the chat that shall get the notices, and copy its URL:

   | `service` | Where |
   |---|---|
   | `slack` | an app of your workspace with [Incoming Webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) on |
   | `discord` | the channel's settings, Integrations, [Webhooks](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) |
   | `teams` | the channel's [Workflows](https://support.microsoft.com/en-us/office/create-incoming-webhooks-with-workflows-for-microsoft-teams-8ae491c7-0394-4861-ba59-055e33f75498), a template that posts when a webhook request is received |
   | `google-chat` | the space's Apps and integrations, [Webhooks](https://developers.google.com/workspace/chat/quickstart/webhooks) |

2. Save each URL where only you can read it ([Addresses for notices](#addresses-for-notices)), and name it in your user config, as many chats as you like:

   ```json
   {
     "notify": {
       "chat": [
         { "service": "slack", "file": "/Users/me/.local/share/cedarloom-secrets/slack-webhook" },
         { "service": "google-chat", "command": ["/usr/bin/security", "find-generic-password", "-s", "cedarloom-google-chat", "-w"] }
       ]
     }
   }
   ```

3. Run `cedarloom notify test`. It lists each chat by its service and its place in the list, as `slack (notify.chat[0]): sent`. For Teams, `sent` means that the workflow took the request: look in the channel too.

A chat gets the notice's `body`, in Teams with a button for its `url`, and nothing else of the ticket. No notice pings a channel or a person, whatever its text holds. A failed send is logged with the service and the reason, never the URL; one the service refuses as too many at once (HTTP 429) goes out once more after 2 seconds.

### Relay to mail and more

[Apprise](https://github.com/caronc/apprise) reaches email, Matrix, Telegram and many more services from one command. Install it in a folder of its own, say `~/relay` (`python3 -m venv ~/relay/venv && ~/relay/venv/bin/pip install apprise`), and save as `~/relay/relay.py`:

```python
import json, sys, apprise

notice = json.load(sys.stdin)
config = apprise.AppriseConfig()
config.add(sys.argv[1])
relay = apprise.Apprise()
relay.add(config)
sys.exit(0 if relay.notify(title=notice['title'], body=notice['body'], body_format=apprise.NotifyFormat.TEXT) else 1)
```

In `~/relay/apprise.txt`, one URL per place, with your own secrets ([URL formats](https://github.com/caronc/apprise#supported-notifications)); keep the file readable by you alone (`chmod 600`):

```text
tgram://<bot token>/<chat id>
matrixs://<user>:<password>@<homeserver>/<room>
mailtos://<user>:<password>@<domain>?to=<address>
```

Then set `notify.command` in your user config, with absolute paths, and check it with `cedarloom notify test`:

```json
{ "notify": { "command": ["/home/you/relay/venv/bin/python", "/home/you/relay/relay.py", "/home/you/relay/apprise.txt"] } }
```

## Start work from an alert

None of these needs a server of yours; each runs through the watcher's own reads.

1. **Your alerting tool files an issue.** Use its GitHub integration to file an issue with a label such as `alert`, and add a trigger of your own on `issue.labeled` with that label ([`flow.triggers`](config.md#flowtriggers)). The integration's login must be in `trustedAuthors`, as a trigger starts nothing on [untrusted text](follow-ups.md#trusted-text).
2. **A scheduled check in GitHub Actions fails.** A workflow with a `schedule` trigger probes your service, and a trigger of your own on `workflow.completed`, with `filter.workflows` that workflow and `filter.conclusions` `failure`, starts a flow run. Without one, a failed run still gets an [issue for you](#security-alerts).
3. **GitHub reports a security alert.** Switch the default trigger `alerts` on: a Dependabot alert with a patched version starts a fix run ([Security alerts](#security-alerts)).

## Owner steps

The watcher sends one notice, after the poll, through the same notifications as a machine incident (the log, the desktop, `notify.ntfy`, `notify.chat`, `notify.command` and `notify.providers`) when it takes an owner step:

- **needs-human**: it labels a pull request or issue `cl:needs-human`, an owner issue of a failed workflow or a security alert too.
- **owner merge**: it holds a green pull request for your merge, as its files are on the [sensitive paths](follow-ups.md#sensitive-paths), it weakens tests or [the merge itself waits for you](follow-ups.md#merges-that-wait).
- **red default branch**: it holds a fix of a red default branch for your merge.
- **step failed**: its step on a pull request fails with an error, other than one the next poll handles: a default branch that moved during the poll, an outage at the merge, or a host's calls paused after a rate limit. [`cedarloom todo`](../cli/todo.md) lists the step until a poll gets through it.
- **run failed**: a flow run, of an issue, a pull request, a trigger or a red default branch, ends failed or escalated without asking you, as at an [`autonomy.level`](config.md#levels-and-actions) that decides it. It adds no label, and the log warns of it. A run that asks labels `cl:needs-human` instead.

A notice holds the step's kind, `owner/repo#n` and its GitHub link (a failed run of no issue or pull request its run id instead) ([The notice](#the-notice)), and no other repository text. Each step notifies once per pull request or issue until it is settled: the issue or pull request is closed or loses `cl:needs-human`, or the pull request of a failed step closes or merges, and the next step of that kind notifies again. The sent steps of a repository the watcher no longer watches are forgotten without a call. A gate notifies once each time it opens, and a failed run once. `notices.json` in the state folder remembers what was sent for 90 days at most. It holds the notice until it is sent, so one that a stop of the watcher cut off goes out after the first poll of the next start. The notice of a new unclassified kind in the [action log](../monitor.md#action-log) also holds up to three command shapes: its subcommand words and option names, with no value or operand.

A poll that fails as a whole gets a notice too, once, at the third in a row: a state file or the user config that cannot be read, or no repository read, as after the sign-in to the host expired or without a network. A state file that is not valid JSON is named with the step it needs: repair it or move it away. `cedarloom status` shows the reason from the first failed poll on, and the watcher polls on, so it goes on by itself once the cause is gone. A pause of the GitHub calls for the rate limit counts as no failure.

### cl:needs-human in Slack

Slack needs no CedarLoom code to show owner steps: the GitHub app for Slack posts a repository's issues and pull requests to a channel, and its label filter keeps only those with `cl:needs-human` ([customize notifications](https://docs.github.com/en/integrations/how-tos/slack/customize-notifications)). In the channel:

```text
/github subscribe owner/repo issues pulls
/github subscribe owner/repo +label:cl:needs-human
```

The app keeps one required label filter per repository; subscribing with another label replaces it.


## Limits

- The limit of `kaizen.auto` rests on estimates before each piece of work, so the last one can pass it a little; work whose tokens were not read counts with its estimate.
- Kaizen's own runs do not count toward the worker cap.
- A maintain or backlog run starts on a poll, up to 10 minutes after its time.
- A maintain or backlog run starts in a new worktree, so the maintain skill's knowledge base and the backlog skill's ledger start empty each time: each run reads the whole repository or backlog again.
- A maintain plan item stays dropped only while a later run gives the finding the same key, which the run writes as `<category>:<path or package>`: a key written another way brings the finding back as a new item.
- The backlog run reads only text that counts by its author and every account that edited it ([Trusted text](follow-ups.md#trusted-text)): its fetch (`bl fetch --trusted-only` of the backlog skill) drops the title, body and comments of any other issue, which the run and its report name by number only, and the body of any other comment. The session still has your gh login, so only its brief keeps it from reading an issue with gh directly or writing to the tracker, and its plan goes out unreviewed. A proposal is skipped while an open plan holds one for the same issues, which its key names, or a closed plan dropped one, so dropping an item rejects it; one over a different set of issues is proposed again.
- A run that started about a day late or more (23 hours across a daylight saving change) skips its next time: a run starts only at a time at least its period less a day after its last start.
- A Dependabot pull request opened after the watcher's fix started, or a grouped Dependabot update that names no package and that GitHub does not name for the alert, does not hold the fix back: close one of the two. A new alert for a package whose fix pull request is still open starts a second fix.
- The owner issue search goes through GitHub's search index, which can lag: an issue opened just before `alerts.json` was lost can be opened twice. An open issue titled by one Dependabot alert's number is not found again by its package once `alerts.json` is lost.
- If you edit an alert's link out of the open issue of a failed fix, the alert counts as new, and a new fix can start while that issue is open.
- An owner issue you delete, rather than close, takes its alerts with it: they get no other issue until a new alert of the package comes. Close it or dismiss the alerts instead.
- A retry pushes to the same branch, `cedarloom/dependabot-<number>`, and never force-pushes. When a failed or stopped fix run leaves that branch on origin without a pull request, its issue says so: delete the branch before you close the issue, or the retry fails too.
