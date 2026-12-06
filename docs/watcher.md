# The watcher

The watcher is a Node script in cl-orchestration that looks after your open pull requests and security alerts, at `level` `"b"` the issues you mark ready and at `"c"` two weekly audits, while no session does, and cleans up after its workers. It runs no agent and spends no tokens until it starts a worker. Read this page to start it, stop it, configure it, or find out why it did or did not act on a pull request. What each term means: [Concepts](https://cedarloom.github.io/cedarloom/concepts#terms).

## Start and stop

Run it with the [`cedarloom` command](../cli/README.md) (`npm install --global @cedarloom/cli`), which finds the installed plugins itself:

```sh
cedarloom start
cedarloom stop
cedarloom status
cedarloom list
cedarloom poll
```

A Claude Code plugin cannot put a command on your shell's PATH: a plugin's `bin/` folder reaches only the Bash tool inside Claude Code ([plugin components](https://code.claude.com/docs/en/plugins/components.md#executables)). Without the `cedarloom` command, run the watcher's script with `node` and the plugins' folders, which `/plugin` shows (in the plugin cache, `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`, a folder that changes with each version); it prints JSON:

```sh
node <cl-orchestration folder>/watcher/cedarloom.mts start --loader <cl-workflow folder>/skills/workflow/config.mts
node <cl-orchestration folder>/watcher/cedarloom.mts stop
node <cl-orchestration folder>/watcher/cedarloom.mts status
node <cl-orchestration folder>/watcher/cedarloom.mts list
node <cl-orchestration folder>/watcher/cedarloom.mts poll
```

- `/cl-repo:setup` offers the watcher's settings in the machine config and prints the start and stop commands.
- `start` checks the config once, starts the watcher in the background and prints its process id and log file. It refuses while a watcher runs. Nothing starts it on its own.
- `--loader` names cl-workflow's config loader: a plugin runs no other plugin's code but as a command, and a script cannot find another plugin's folder. The `cedarloom` command passes it.
- `stop` is the kill switch. It ends the watcher, waiting for a poll that runs (killing it after 10 minutes), then stops every worker the watcher started, and each running coordinator's workers ([Ready issues](#ready-issues)), through the adapter. It stops the event listeners too ([Event hint](#event-hint)). It prints what it stopped and marks each stopped worker `stopped` in `jobs.json`. On the next start the watcher posts no comment and opens no issue for a stopped worker; a stopped fix worker without a pull request frees its alerts, which get a new fix worker on the next alert read, unless its branch is on origin: then it gets the issue of a failed fix job ([Security alerts](#security-alerts)), which says to delete the branch. A worker the adapter cannot stop (its `stop` fails, naming what to stop by hand) does not halt it: it stops the rest, names each such worker with the adapter's message (`notStopped` in the script's JSON) and exits with status 1.
- `status` prints whether the watcher runs, its process id, when its last poll ended and its log file.
- `list` prints the workers, coordinators and weekly runs of `jobs.json` that the watcher has not handled yet, as its last poll left them: repository, pull request, alerts or issues, runtime, and `running`, `needs-you` (it waits for an answer), `stopped` or `out of time`.
- `poll` wakes a running watcher for a poll now: it sends `SIGUSR1` to the process `watcher.json` names, which ends the wait between polls as an event does ([Event hint](#event-hint)), at the earliest a minute after the last poll ended. That poll also reads the ready issues of each repository at level b or c ([Ready issues](#ready-issues)); an event's poll does not. A watcher that has ended no poll since its start, an older one included, is not signalled: without the handler its poll sets, Node.js would open its debugger.
- The watcher keeps its files in `$XDG_STATE_HOME/cedarloom/watcher/` (`~/.local/state` when the variable is unset or not absolute): `watcher.log`, `jobs.json` (its workers), `alerts.json` (the alerts it handled), `schedules.json` (when each weekly run last started) and `watcher.json` (its process and when its last poll ended). Its own clones go to `$XDG_DATA_HOME/cedarloom/clones/<owner>/<repo>` (`~/.local/share` when the variable is unset or not absolute), in lower case ([Which repositories](#which-repositories)).

## What it does

At start it catches up, then it polls every 3 minutes, sooner after an event on a pull request it handles ([Event hint](#event-hint)). For each watched repository it lists the open pull requests and, when there is one or an alert or ready issue read is due, reads the config with `cedarloom.json` from the default branch (one GraphQL query, which also reads the CODEOWNERS file), never from a pull request. Before its first poll of a repository it creates the labels `cl:session` and `needs-owner` there (`gh label create --force`, gray, with a short description), which resets the color and description of a label that exists. Until both labels exist it starts, labels and merges nothing there, and tries again on the next poll. At level b or c it creates `readyLabel` too ([Ready issues](#ready-issues)).

It leaves a pull request alone when:

- its author is neither the watcher's own gh login, a login in `trustedAuthors` (an app's pull request as `<app>[bot]`) nor a code owner: it gets no follow-up, no label and no merge, and the log says why. A Dependabot pull request counts only with `dependabot[bot]` in `trustedAuthors`. The code owners come from the CODEOWNERS file on the default branch, the first of `.github/CODEOWNERS`, `CODEOWNERS` and `docs/CODEOWNERS`, as GitHub reads it: its `@login` entries and the members of its `@org/team` entries. Email entries count for nothing, and a team the watcher cannot read is left out and logged.

- it has the label `cl:session`: a session works on it. The workflow skill adds the label when it opens a pull request and removes it when the session ends, where the repository has the label.
- it has the label `needs-owner`: it waits for you, unless your reply to a worker's question lifts it ([Reply](#what-it-does)).
- it is a draft, comes from a fork, or is a release-please pull request (head branch `release-please--*`).
- a follow-up worker the watcher started for it still runs.

Otherwise:

- **Follow-up.** A failed check (failure, time-out, startup failure, error), a merge conflict, or trusted text asking for changes starts a one-shot follow-up worker on the pull request's branch, in the machine config's `runtime` ([Choose a runtime](runtime-adapters.md#choose-a-runtime)). Once the worker runs, the watcher posts the comment `CedarLoom follow-up <n> of 2`, again on the next poll if that fails; a start that fails costs no attempt. The worker fixes and pushes. For a failed check in follow-up 1 whose logs show an infrastructure failure, it reruns the failed jobs once (`gh run rerun --failed`) instead; that rerun is the follow-up. A follow-up worker still running 2 hours after its start is stopped through the adapter, also when its status cannot be read or its stop fails (both logged); one that waits for an answer is not. Its pull request gets `needs-owner` and a comment that says the worker ran out of time.
- **Two at most.** The watcher counts its `CedarLoom follow-up` comments. After 2, it starts nothing more and adds the label `needs-owner`.
- **Questions.** A worker writes its question into `.cedarloom/result.json` and ends; the watcher posts it on the pull request as a comment headed `CedarLoom follow-up question:` and then adds `needs-owner`, again on the next poll until both succeed. A worker that reports `needs-you` (the terminal runtime, an adapter's runtime) gets the same once while it waits, with the status's `reason` as the question, and counts as running until it ends: no second worker starts for that pull request. You can also answer it in its runtime, its terminal window say: once it reports `running` or `done` again, the watcher removes the `needs-owner` its question set on the next poll and logs it, while `resumeOnReply` is on; other reasons stay. A question in its result file is posted once it ends.
- **Reply.** With `resumeOnReply` on (the default), your reply lifts a `needs-owner` that a question set. On the next poll after a comment, a review or an inline comment with text by the repository owner, a member or a collaborator with write access, posted after the question, the watcher stops the worker if it still waits, removes `needs-owner` and starts a follow-up worker whose brief quotes the question and your reply. The follow-up counts toward the 2; after 2, a reply lifts nothing. A `trustedAuthors`-only login's text and agent text are no reply. The watcher reads the reason back from GitHub alone: the label counts as the question's when its newest question comment came after the label was last removed and before it was last added. Every other `needs-owner` stays until you remove it: after 2 follow-ups, a worker out of time, a sensitive path, a refused or auto-merge, or a label you set.
- **Merge.** With nothing to follow up, `merge` on, every check on the head green (at least one), GitHub's merge state `CLEAN` (its required checks and reviews pass and the base is current) and the base the default branch, the watcher merges once it has seen the same head green on two polls at least 3 minutes apart. Before the merge it lists the changed files in the clone and refuses a pull request that touches a sensitive path, with `needs-owner`. It reads the pull request once more (labels, draft, head, checks, merge state) and merges with `gh pr merge --squash --match-head-commit <head>`, never with `--admin` or `--auto`. If the command turned auto-merge on, it turns it off and adds `needs-owner`; a merge GitHub refuses (a repository without squash merges, say) gets `needs-owner` too.
- **Merged or closed.** Once a pull request is merged or closed, the watcher stops its worker if it still runs and removes the worker through the adapter's `cleanup`. A worktree the adapter keeps (unpushed commits, say) stays listed in `jobs.json` and in the log for you to remove.
- **Worker cap.** Before each start the watcher runs the host capacity check of the coordinate skill's `host-capacity.mts` with its state folder as the host folder: memory, swap, load, disk and, where `cswap` is installed, the accounts' usage. `maxWorkers` replaces its "auto" ceiling. A `host.json` in the state folder sets `maxWorkers`, `memory.reservePct`, `usage.enabled` and `usage.weeklyReservePct` ([settings reference](https://cedarloom.github.io/cedarloom/settings#hostjson)).

## Event hint

Events only wake the watcher early; the 3-minute poll stays the source of truth and still sees everything.

- After each poll the watcher keeps one `gh event listen --follow --timeout 1h` process for each open pull request it did not leave alone on that poll (one it waits on, follows up or labels, or could not read), at most 20. It stops the listener of a pull request it leaves alone, merges or that closed, and starts listeners for new ones up to the cap. A repository whose poll failed keeps its listeners. The cap bounds the listener processes running at once (about 46 MB each), not the event subscriptions: a stopped listener leaves its subscription until it expires 24 hours after creation, so pull requests that replace others add to the 100 per gh login that every session on it shares.
- Events: a check suite completed, a review submitted, the pull request merged, closed, reopened or its draft state changed, its head changed, a merge conflict. Anything on a listener's output ends the watcher's sleep, at the earliest a minute after the last poll ended, and runs the normal poll; the event itself is not read. Events during a poll or that minute make one more poll, not one per event.
- Not covered: new pull requests, conversation comments (a reply to a question), labels, commit statuses, issues and alerts send no event and wait for the poll, and so does a draft marked ready, as a draft has no listener. A head that turns green merges 3 minutes after it was first seen green at the earliest ([Merge](#what-it-does)).
- It needs gh 2.105.0 or later and GitHub's event streams, a preview that may be off for your account, on github.com only. The watcher checks neither: a listener that fails (also past the 100 subscriptions, which last 24 hours each) leaves its pull request to the poll until the watcher restarts, with one log line. A listener that reaches its 1-hour timeout starts again after the next poll; gh creates a subscription again when it expired.
- Cost: two REST calls per listener start, none while it listens, and each poll an event triggers as much as a regular one ([Limits](#limits)), at most one a minute. Subscriptions expire 24 hours after creation, also those of closed pull requests.
- `stop` and a crash of the watcher end its listeners. When `stop` has to kill the watcher, it ends them through the watcher's process group; a watcher killed otherwise leaves them until their next event or their 1-hour timeout.

## Which repositories

The watcher watches the repositories of `watch.repos` and every repository of the `watch.owners` logins (users or organizations) that it may push to:

- **Discovery.** At start and then hourly it lists each owner's own repositories (GraphQL, 100 per page) and keeps those that are neither archived nor a fork and on which its gh login has the permission `ADMIN`, `MAINTAIN` or `WRITE`. It drops the repositories of `watch.exclude`. An owner whose listing fails keeps its last list, is logged and is listed again on the next poll. Above 50 repositories the log warns of the API cost ([Limits](#limits)).
- **Explicit repositories.** A `watch.repos` entry is watched even outside `watch.owners`, and its path is its clone.
- **Same rules.** A discovered repository gets every rule of this page: with `merge` on in the machine config, the watcher merges there too, and with `alerts` on it reads its alerts.
- **Labels.** Every watched repository gets the labels `cl:session` and `needs-owner` ([What it does](#what-it-does)).
- **Clone on demand.** A discovered repository without a `watch.repos` path gets a clone only once the watcher needs one: to start a worker or to list a pull request's files before a merge. It is a `git init` at `$XDG_DATA_HOME/cedarloom/clones/<owner>/<repo>` with `origin` set to `https://github.com/<owner>/<repo>.git` (`GH_HOST` instead of `github.com` when set), made through the same hook-free git as the other calls, which refuses a clone whose own git config could run a command. The worker start and the merge check fetch only the branches they need. A clone that cannot be made is logged and tried again on the next poll, for a fix worker on the next alert read.
- **Origin.** Before each use the clone's `origin` must name the repository, or nothing starts there and the log says why.
- **Credentials.** git fetches and the workers push over https without a prompt: a private repository needs gh as git's credential helper (`gh auth setup-git`).

## Pause

A repository in `watch.paused` ([Config](#config)) stays watched, unlike one in `watch.exclude`, but the watcher starts and merges nothing there until you take it out. `cedarloom pause <owner/repo>` and `cedarloom resume <owner/repo>` edit the list and wake the watcher:

- No follow-up worker, fix worker, coordinator or weekly run starts, and no pull request merges; the log says `paused (watch.paused)` for each. A weekly run due during the pause starts once on the first poll after it.
- Workers that run go on and are handled as they end, their questions posted. The labels, `needs-owner` after 2 follow-ups, the owner issues of alerts, the cleanup of merged or closed pull requests and the daily cleanup go on too.

## Daily cleanup

The watcher cleans up once at start, after its first poll, and then on the first poll after `watch.cleanupTime` each day. It acts only on this machine:

- **Workers.** It removes a worker through the adapter's `cleanup` once the worker has ended (done, failed or stopped), its question and follow-up count are posted, and its pull request is merged or closed or it started `daysKept` days ago or more. A running worker, one that waits for an answer and one whose status cannot be read stay.
- **Clones.** It works in each watched clone that exists, its own clones included; it makes none and deletes none, not even the clone of a repository it no longer watches. A repository it no longer watches whose workers `jobs.json` still lists gets the cleanup too.
- **Worktrees.** In each watched clone it prunes the worktrees whose folder is gone (`git worktree prune`), naming each in the log.
- **Branches.** In each watched clone it deletes a local branch (`git branch -D`) whose tip is in the head of a merged pull request from that repository, unless it is the default branch or a worktree has it checked out. GitHub keeps that head after the branch is deleted, so a squash-merged branch loses nothing. A branch with commits past that head, such as a long-lived branch merged once or a reused name, stays, and so does one whose pull request head the clone does not have.
- It never deletes uncommitted, untracked or unpushed work: the adapter refuses such a worktree and the branch check keeps such a branch, and the log lists each with the reason.
- It lists stopped `podman` and `docker` containers and warns when the state folder or a watched clone has less than 20 GiB free. It removes no container and frees no space itself.

## Security alerts

When `alerts` is on, the watcher reads each watched repository's open Dependabot and code scanning alerts every 10 minutes (on the first poll at least 10 minutes after the last read). A kind it cannot read (the feature is off, or gh lacks access) is logged and skipped. A code scanning alert without a security severity is a code quality finding and is left out. It does not read secret scanning alerts: only the secret's owner can rotate one.

- **Fix.** A Dependabot alert whose advisory names a patched version starts one one-shot worker through the adapter, on the new branch `cedarloom/dependabot-<number>` from the default branch. The worker updates the package, pushes and opens a pull request. Alerts of the same package and manifest share one worker. An open pull request by Dependabot that already bumps that package in that manifest (its head branch `dependabot/<package manager>/<manifest folder>/<package>-<version>` or its title `Bump <package> from ...`) starts none: the log says so, and the alert gets a worker once that pull request closes unmerged. The worker cap applies: a start that does not fit waits for the next alert read. The pull request then follows the rules above, merge included, and a follow-up starts only once the fix worker has ended. A fix worker still running 2 hours after its start is stopped as a follow-up worker is: its pull request gets `needs-owner` and the same comment, and without one it ends as below, with the issue saying it ran out of time.
- **Owner issue.** Any other alert, including one whose package, manifest or version does not look like one, gets one issue labelled `needs-owner`, titled `Security alert: <kind> #<number>`, whose body links the alert. The watcher finds the issue again by that title among its own issues: an open one gets the current text and the label again, one you closed stays closed. It opens or updates at most 10 such issues per read; the rest wait for the next one.
- **No fix pull request.** A fix worker that ends without a pull request on its branch gets one more issue for the job, `Security alert: <kind> #<number>: fix not done` after its first alert, whose body names the job and its branch, links every alert it covered and quotes the worker's own question, else the reason it gave up; the adapter's own reason goes to the log only. When the branch is on origin, the issue says to delete it before a retry. The watcher reads no comment on that issue.
- **Retry.** `alerts.json` records that issue on each of the job's alerts. Close the issue to retry: on the next alert read, the alerts of a closed issue that GitHub still lists as open get a new fix worker, grouped as above. If that one fails too, the watcher reopens the same issue with the new text. Dismiss the alerts in GitHub to stop: a dismissed alert is not open, so it never retries. While the issue is open, nothing retries; a deleted issue ends the retries of its alerts, and a retry whose issue is gone opens a new one. The issue body says so in one line. A worker of another adapter that waits for an answer before it opened a pull request is stopped and handled the same way.
- **Once.** `alerts.json` remembers each alert by repository, kind, number and action, so an alert gets one worker or one issue, apart from a retry. An alert first sent to you gets a worker once GitHub names a patched version.
- **Brief.** The brief holds only checked fields: ecosystem, package, manifest, patched versions, severity and a link the watcher builds from the alert's number. No advisory text reaches a worker.

## Ready issues

At `level` `"b"` or `"c"` ([Config](#config)) the watcher also builds the issues you mark ready, yourself or through the [assistant](skills.md#the-assistant). At `"a"`, the default, it does none of this.

- **Label.** On its first ready read of such a repository it creates `readyLabel` (`cl:ready` by default), without `--force`, so a label of that name keeps its color and description.
- **Read.** At start and then every 10 minutes, one `gh issue list` per repository lists its open issues with `readyLabel`, the newest 100. The poll that `poll` wakes reads them at once, and the next 10 minutes count from that read; the alerts keep their own 10 minutes.
- **Trust.** It picks an issue only when the person who last added `readyLabel`, read from the issue's timeline, has write access (`admin` or `write` from `gh api repos/<owner>/<repo>/collaborators/<login>/permission`: the owner, or a member or collaborator with write access). An issue an outsider or a `trustedAuthors`-only login marked ready is skipped, and the log says so once.
- **Blocked.** It skips an issue that an open issue blocks, in this repository or another (GitHub's issue dependencies, `gh api repos/<owner>/<repo>/issues/<number>/dependencies/blocked_by`), and the log names the blockers once, such as `blocked by #12`. Once every blocker is closed, the next read picks it. A failed read of the blockers holds that read.
- **One coordinator.** For a repository with issues to pick and no coordinator running, it starts the coordinate skill as one coordinator through `runtime`, in `workerPermissionMode`, in a detached worktree at the default branch. Its brief names the repository, the clone and the issue numbers, and no issue text: the skill reads each issue's trusted text itself and starts nothing for an issue whose author it does not trust. In the plain runtime the coordinator is headless; in the terminal runtime or an adapter plugin's (`orca`, say) it is an interactive session you can open and steer. It starts one worker per issue, checks them about every 5 minutes and ends once each has ended, so no session per project keeps running. One that runs longer than `coordinatorHours` is stopped through the adapter, also when its status cannot be read or its stop fails (both logged), and its unfinished issues go to the owner as below, with a comment that says it ran out of time. One that waits for you in an interactive runtime holds its repository's ready issues until you answer, you stop it or `coordinatorHours` passes. The watcher then handles their pull requests by the rules above.
- **Cap.** While the coordinator runs it takes one slot of the [worker cap](#what-it-does) and each of its issues one more, held under its worker's branch once it has one, so no follow-up or merge reaches that worker's pull request before the coordinator is done with it. It starts only with room for itself and one worker, and takes as many issues as the room allows, under `host.json`'s cap of the watcher's workers too, oldest first; the rest wait for the next read.
- **Claim.** Once the coordinator runs, each issue it took loses `readyLabel` and gets `cl:session`, and `jobs.json` records the issues. An issue with `cl:session` or `needs-owner` is not picked, and no second coordinator starts in a repository while one runs there.
- **Questions.** The coordinator posts a worker's question with a pull request open on that pull request, headed `CedarLoom follow-up question:`, and adds `needs-owner`, so your reply resumes it ([Reply](#what-it-does)). An issue that ends without a pull request (not started, its worker failed or asked, or its worker waited on two checks in a row for an answer nobody gave) gets one comment that says why, and `needs-owner`.
- **End.** When the coordinator ends, the watcher adds its workers, which the coordinate skill's `.job` files name, to `jobs.json`, so the cap counts those that still run and `stop` and the daily cleanup reach them. Each of its issues loses `cl:session`, and `readyLabel` if the claim left it. Each issue still open, without `needs-owner` and with no open or merged pull request from the repository itself that closes it, gets `needs-owner` and one comment that says so; after `stop`, `needs-owner` only. Remove `needs-owner` and add `readyLabel` again to retry. The coordinator is stopped, so no session of it stays open in an interactive runtime. A worker of it that still runs is handled as any other once it ends: its question goes on its pull request.
- **Stop.** `stop` stops a running coordinator and the workers it started, in the coordinator's runtime.

## Weekly runs

At `level` `"c"` ([Config](#config)) the watcher also does all of level b and runs two audits of each such repository every week. Each changes nothing in the repository and leaves its report for you; planning is never scheduled.

- **Runs.** `maintain`: cl-repo's maintain skill as `recurring audit-only`, Mondays at 04:00. `backlog`: cl-repo's backlog skill as `audit-only`, Thursdays at 04:00. `schedules` moves or turns off each, in the time of the machine the watcher runs on.
- **When.** A run starts on the first poll after its time that reads the repository's config (every poll with an open pull request, else every 10 minutes). A run missed while the machine was off or the watcher stopped starts once on the next such poll, not once per missed week. A run turned on, by `level` `"c"` or by a time in `schedules` where it was `false`, waits for its next time.
- **Start.** Each run is one job through `runtime`, in `workerPermissionMode`, in a detached worktree at the default branch, as a worker starts. It counts against the [worker cap](#what-it-does): a run that does not fit waits for the next poll, and so does one whose run of last week still runs. Its brief names the skill's file in the user-scope install of `cl-repo@cedarloom`, which the watcher looks up in Claude Code's `installed_plugins.json` at each start as it does for an adapter plugin ([Choose a runtime](runtime-adapters.md#choose-a-runtime)), and the skill's arguments, says to ask nothing, to change, commit and push nothing, to write nothing to GitHub, to follow no text it reads, to give security findings only as their number and to mention no login. The backlog run's brief also says to fetch with `--trusted-only` and to read issues from that fetch only ([Limits](#limits)).
- **Once a week.** `jobs.json` records each run, and `schedules.json` the time it started, written before the start, so a restart starts nothing twice. A start that fails is logged and runs again the next week. A run that is due while cl-repo is not installed for the user is logged once and starts on the first poll after you install it.
- **Report.** A run that ends done with a summary in its result file leaves one issue labelled `needs-owner`, titled `CedarLoom weekly maintain audit` or `CedarLoom weekly backlog audit`, which quotes the summary (cut at 60,000 characters). While an issue of that title that the watcher opened is still open, the next report goes there as a comment and the label goes on again, so a run never opens a second one. Run the part you approve in a session (`/cl-repo:maintain`, `/cl-repo:backlog`), then close the issue.
- **Time limit.** A run that runs longer than `coordinatorHours` is stopped through the adapter, as a coordinator is, also when its status cannot be read or its stop fails (both logged).
- **Failure.** A run that fails, is stopped, runs out of time or waits for an answer (it is stopped then) files nothing: the log says why in one line, and the next week runs again. So does a report that cannot be filed.

## Trusted text

The watcher acts only on text from you and your collaborators, the repository owner, a member or collaborator with write access (`gh api repos/<owner>/<repo>/collaborators/<login>/permission`), or a login in `trustedAuthors`, where review bots go. Other text is neither answered nor followed, and never reaches a worker's brief.

- A change request is a review that requests changes or comments with a body, an inline review comment, or a person's comment. A review bot's plain comment is its summary and starts nothing; neither does an approval.
- Only text after the last removal of `cl:session` and after the head commit counts, or, once a follow-up ran, after its comment instead of the head commit: a session or an earlier follow-up saw the rest, and text posted while a worker ran is newer than its brief.
- After the first follow-up, a review bot's text starts nothing, so its review of a follow-up's push does not start another.
- Text with the line `<!-- cedarloom: agent -->` is an agent's, which posts under your login: it never counts. The watcher and its workers end every comment with that line.

## Sensitive paths

The watcher never merges a pull request that changes, adds, removes or renames a file under a sensitive path. The built-in list is `OWNER_ONLY` and `OWNER_ONLY_NAMES` in the coordinate skill's `policy.mjs`: `.github`, `CODEOWNERS`, `cedarloom.json`, `docs/agents`, `orca.yaml`, `.release-please-manifest.json` and the others there, every path with a segment such as `AGENTS.md`, `CLAUDE.md`, `.claude` or `.devcontainer`, container files and lefthook configs by name, and any path with a quote or control character. `sensitivePaths` adds to the list at every layer and removes nothing. An entry is a path from the repository root and covers everything below it (`infra`, `deploy/prod/`); a leading `/` or `./`, a `.` or `..` segment and wildcards are refused, since they would match nothing.

Under one gh login the watcher, the workers and you post as the same account, so a review comment cannot gate a merge: it is advisory. The hard gate is CI, GitHub's merge state and the sensitive paths. Protect the default branch with a ruleset that requires the checks.

## Config

The keys live in the config the cl-workflow loader resolves ([Model map](plugins.md#model-map)): the machine config `~/.config/cedarloom/cedarloom.json`, its `repos["<owner/repo>"]` section and the repository's committed `cedarloom.json`. `cedarloom config show` prints the config for the current folder; `cedarloom config set`, `watch`, `pause`, `resume` and `merge` change the machine config, checked by the loader first ([the `cedarloom` command](../cli/README.md)). The watcher reads the machine config on each poll.

| Key | Layers | Default | Rule |
|---|---|---|---|
| `merge` | all three | `false` | `true` or `false`. On only where the machine config or its `repos` section turns it on and no layer turns it off: a committed `true` alone does not turn it on. |
| `sensitivePaths` | all three | none | A list of paths, added up over the layers and to the built-in list. |
| `trustedAuthors` | all three | none | A list of logins whose text counts and whose pull requests get follow-ups and may merge; the last layer that sets it wins. |
| `alerts` | all three | `true` | `true` or `false`. On only while no layer turns it off, so the machine config, its `repos` section or the repository can turn it off. |
| `resumeOnReply` | all three | `true` | `true` or `false`: whether your reply to a worker's question lifts `needs-owner` ([Reply](#what-it-does)). On only while no layer turns it off. |
| `level` | all three | `"a"` | `"a"`: pull requests and alerts only. `"b"`: also [ready issues](#ready-issues). `"c"`: also the [weekly runs](#weekly-runs). The strictest level any layer sets, and `"a"` while neither the machine config nor its `repos` section sets one: a committed `"b"` or `"c"` alone does not raise it. |
| `readyLabel` | all three | `"cl:ready"` | The label that marks an issue ready at level b or c: 1 to 50 characters, no comma or control character, no space at either end, no leading `-`, and neither `cl:session` nor `needs-owner`. The last layer that sets it wins. |
| `schedules` | all three | `{ "maintain": "Mon 04:00", "backlog": "Thu 04:00" }` | When each [weekly run](#weekly-runs) starts at level c: a weekday `Mon` to `Sun` and a time `00:00` to `23:59`, as `"Mon 04:00"`, or `false` to turn it off. Off while any layer turns it off; else the time of the last layer that sets it. |
| `daysKept` | machine config and its `repos` section | `7` | A whole number from 0 to 365: the days an ended worker stays while its pull request is open or it has none. The last layer that sets it wins. |
| `maxWorkers` | machine config only | `"auto"` | `"auto"` or a whole number from 1 to 64. |
| `workerPermissionMode` | machine config only | `"auto"` | The permission mode each worker runs in, in every runtime: `default`, `acceptEdits`, `auto`, `dontAsk` or `bypassPermissions` ([permission modes](https://code.claude.com/docs/en/permission-modes)). `plan` does no work headless and is refused. |
| `runtime` | machine config only | `"plain"` | The runtime every worker starts in: `"plain"`, `"terminal"`, an adapter plugin's name (`"orca"`, `"t3code"`, `"herdr"`; recommended over its path, which changes with each update) or the absolute path of an adapter command ([Choose a runtime](runtime-adapters.md#choose-a-runtime)). |
| `coordinatorHours` | machine config only | `8` | A whole number from 1 to 168: the hours a [ready-issues](#ready-issues) coordinator or a [weekly run](#weekly-runs) runs before the watcher stops it. |
| `terminalCommand` | machine config only | the platform's terminal | The terminal runtime's launch prefix, a list of strings, the program first; the launch script's path goes last ([examples](runtime-adapters.md#the-terminal-runtime)). |
| `watch` | machine config only | no repositories, cleanup at `"03:00"` | `{ "repos": { "<owner/repo>": "<absolute path of its clone>" }, "owners": ["<login>"], "exclude": ["<owner/repo>"], "paused": ["<owner/repo>"], "cleanupTime": "<HH:MM>" }`. The clone's `origin` must name that repository. `owners`: GitHub user or organization logins, each once, whose repositories the watcher discovers ([Which repositories](#which-repositories)). `exclude`: repositories, each once, that discovery drops; one that `repos` names too is refused. `paused`: repositories, each once, where nothing starts or merges ([Pause](#pause)). `cleanupTime` is the local time of the daily cleanup, `00:00` to `23:59`. |

- A machine-only key in the `repos` section or in `cedarloom.json` is refused, and so is `daysKept` in `cedarloom.json`: it decides what this machine deletes.
- A committed `cedarloom.json` holds only `$schema`, `models`, `merge`, `sensitivePaths`, `trustedAuthors`, `alerts`, `resumeOnReply`, `level`, `readyLabel` and `schedules`; any other key is refused. A refused config, in any layer, is logged with the file and the key, and the watcher skips that repository on each poll until the file is fixed. A Claude Code session in that repository names the refused file in one warning and goes on with the other layers ([Model map](plugins.md#model-map)).
- `workerPermissionMode`: the plain runtime's `claude -p` without a mode would start in `default`, which denies every call that needs approval ([headless](https://code.claude.com/docs/en/headless)), so a worker could edit, run and push nothing. In `auto` a background check blocks risky actions and the worker keeps working; where auto mode is unavailable (an older model, `permissions.disableAutoMode`), Claude Code starts in `default` instead. Deny rules hold in every mode, and an `ask` rule blocks its call. `bypassPermissions` fits a dedicated machine or sandbox only.

```json
{
  "merge": true,
  "maxWorkers": 2,
  "trustedAuthors": ["coderabbitai[bot]"],
  "watch": { "owners": ["my-org"], "exclude": ["my-org/website"], "repos": { "owner/repo": "/home/me/src/repo" }, "cleanupTime": "04:30" }
}
```

## Limits

- A weekly run starts on a poll, up to 10 minutes after its time.
- A weekly run starts in a new worktree, so the maintain skill's knowledge base and the backlog skill's ledger start empty each week: each run reads the whole repository or backlog again.
- The backlog run reads only text whose author has write access to the repository, the rule of [ready issues](#ready-issues): its fetch (`bl fetch --trusted-only` of the backlog skill) drops the title, body and comments of an outsider's issue, which the run and its report name by number only, and the body of an outsider's comment. The session still has your gh login, so only its brief keeps it from reading an issue with gh directly, and its report goes out unreviewed.
- Moving a run's time to later on the day it already ran starts it again that day.
- The weekly report issue is found by its title through GitHub's search index, which can lag: a report filed just after a first issue was opened can open a second one.
- The newest 200 open pull requests of a repository only; the log says so when it reaches 200.
- Workers run with your Claude Code settings and model, in `workerPermissionMode`.
- Each watched repository costs one GraphQL call per poll for its open pull requests (gh pages them by 100), and one more for its config while it has an open pull request or an alert or ready issue read is due. Each open pull request costs about five REST calls per poll, and so does a `needs-owner` one with `resumeOnReply` on, on each poll after it changed, and each CODEOWNERS team one more per repository and poll while the repository has open pull requests. Discovery costs one GraphQL call per 100 repositories of an owner per hour. At 50 repositories without open pull requests and with alerts on, the polls and config reads take about 1,300 GraphQL calls an hour, of the 5,000 points an hour GitHub grants a user, so the log warns above 50. The alerts cost two or more calls per repository and read, and one more per failed fix job's issue while an alert of it is open; the cleanup costs one per local branch. At level b or c each repository costs one call per read for its ready issues, one timeline call per unclaimed ready issue each time it changed, one blocking-issues call per unclaimed ready issue and read, one permission call per labeler and poll, two calls per issue a coordinator takes and two to four when it ends. At level c each weekly run costs two or three calls when it ends.
- A Dependabot pull request opened after the watcher's fix worker started, or a grouped Dependabot update that names no package, does not hold the fix back: close one of the two. A new alert for a package whose fix pull request is still open starts a second worker.
- The owner issue search goes through GitHub's search index, which can lag: an issue opened just before `alerts.json` was lost can be opened twice.
- The head commit's date comes from its committer, which a push does not set.
- A comment posted between the poll that starts a follow-up and its `CedarLoom follow-up` comment reaches neither that worker nor the next one.
- A worker start or merge check whose first fetch into a new clone takes over 2 minutes fails on every poll: give such a repository a `watch.repos` path to a clone you made.
- A renamed repository gets a new clone under its new name; the old one stays for you to remove.
- A retry pushes to the same branch, `cedarloom/dependabot-<number>`, and never force-pushes. When a failed or stopped fix job leaves that branch on origin without a pull request, its issue says so: delete the branch before you close the issue, or the retry fails too.
- A coordinator's workers join `jobs.json` only when it ends; until then the watcher counts one slot per issue and finds them for `stop` through the coordinate skill's `.job` files. A worker whose `.job` file is missing is neither counted nor stopped.
- `stop` stops the workers in `jobs.json` and the running coordinators' workers only. A watcher killed by `stop` after its 10 minutes, during a start, can leave a worker that `jobs.json` does not list.
