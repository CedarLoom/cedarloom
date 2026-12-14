# Web UI

`cedarloom-app` shows CedarLoom in your browser. It starts in any folder; started in a project's folder, a Git repository, it also shows that project's changes ([install steps](getting-started.md#install)):

```bash
cd my-project
npx @cedarloom/app
```

- The server listens on `127.0.0.1` and runs until you press Ctrl+C.
- It prints its URL with a one-time token and opens it in your default browser. The token in the link lets your browser in.
- The UI reaches only this local server. It follows the light or dark theme of your system.

## The cedarloom command

Every view but Changes and Bench reads the output of the [`cedarloom` command](https://cedarloom.github.io/cedarloom/cli) 0.32.0 or later, with `gh`, on this machine; Bench reads only whether its feature is on, from `cedarloom` 0.37.0 or later, the usage and watcher runs of Home and Health need 0.38.0 or later, and Add to bench needs the `bench list --json` and `bench add --dry-run --json` of a release after 0.38.0. Without the command, these views say how to install it, and Health shows only the app's own checks:

```bash
npm install --global @cedarloom/cli
```

The reads that take seconds, most of them crawling GitHub (`config compare`, `todo`, `status`, `watch list`, `overview` and `doctor`), answer at once from the app's memory once they have been read, with how old that answer is, and the app starts each read again at most once a minute.

The app imports no plugin code, and these views change files only through four kinds of buttons, which run commands: To top and To bottom in Queue, Add to bench on a task, which writes a suite file in your suite folder or the project's `.cedarloom/bench`, the watcher buttons in Shortcuts, and Enable where a view's feature is off, which changes your user config.

## Filter

The Filter under the navigation narrows Home (all but its attention list), Board, Queue, Changes, Tasks, Cost, Usage report, Flow, Bench, Owner steps, the Mishaps tab of Kaizen and the Logs tab of Health to the organizations and repositories you choose. With none chosen, they show everything.

- It offers the repositories the watcher polls and their organizations on every view, as soon as the app opens, and any other the current view holds. Once the view's items arrive, each shows how many it has, where the view counts them.
- While it is on, a note above the view says what the counts cover. Clear filter shows everything again.
- The choice stays in the address, so a link shares it. The next page you open without one starts from your last choice.
- Cost and Flow pass it to `cedarloom measures` as `--repo` or `--owner`, so their figures per period cover only those repositories. While no filter is on, Cost counts the tasks of each repository that ended in the window; with one on, and always on Flow, the repositories go without a count.
- A change belongs to the GitHub repository of the project folder's `origin`. A bench run belongs to the repository it ran in, as `cedarloom bench run` records it, else to that of its task when the task is an issue `owner/repo#n`.
- An item without a repository counts under Unknown repository while no filter is on, and is hidden while one is; the note then says how many it hides.
- On Kaizen the filter shows on the Mishaps tab only: a pass rate counts the runs of every repository, and a ranked cause names none. On the Mishaps tab, a Seen line that names no repository counts only while no filter is on.
- Usage report leaves its held starts and mishaps whole, since they name no repository.

## Reads

- A read that fails says why, with Try again, which reads again in place.
- An answer from the app's memory stays when the read after it fails, with a note that says why and no Try again, since the app starts that read again at most once a minute. Until a first answer arrives, a failed read stands for that minute, so Try again within it shows the same failure.
- When a read of Home, Board, Owner steps, Health or Shortcuts runs longer than two seconds, a line beside its loader says what it reads, such as pull requests from GitHub.
- The views that read again every minute wait while their browser tab is hidden, and read at once when it shows again after a minute or more.

## Views

The views follow the app's navigation: Work, Monitor, then Setup.

A chart has its legend above it and a tooltip with each series' value under the pointer. Tab to a chart, then use the arrow keys, Home and End to step through its periods or points; Escape closes the tooltip.

### Home

See at a glance what needs you, whether the watcher is healthy and what it is working on.

![Home: the verdict and the items that need you, then the watcher's health, its work in progress and the open pull requests with their checks and merge state.](/img/screenshots/home-light.png#gh-light-mode-only)![Home: the verdict and the items that need you, then the watcher's health, its work in progress and the open pull requests with their checks and merge state.](/img/screenshots/home-dark.png#gh-dark-mode-only)

The first view when the app opens, at `/`; the old address `/overview` leads here. A verdict counts the problems and the items that wait for you, or says All clear. The attention list below it shows the problems in red first:

- The watcher is not running, or its last poll is older than `app.stalePollMinutes` (default 10).
- A task gave up (failed, refused, timed out or stalled) within the last `app.failedTaskHours` (default 24). The task's outcome counts, not each job's: once the watcher retries it, the task leaves the list.
- A check of `cedarloom doctor` failed.

Then the items that wait for you, in amber: pull requests that need you, owner steps, checks with a warning, jobs stopped at their usage cap, jobs the watcher set aside after a long wait, an account within `app.usageNearPoints` (default 5) points of a usage line or past it, from `cedarloom usage`, and the watcher's restarts in the last 24 hours, from `cedarloom status`. The thresholds come from `cedarloom config show`; an older command without them gets the defaults. Each read shows its items as soon as it answers, and a read that fails says why. The overview, the tasks, the usage and the status are read again every minute; the checks and owner steps, which read GitHub, when the view opens. Items the overview already shows, such as the stopped watcher or a pull request that needs you, appear once.

Below, from `cedarloom overview`: the watcher's health with since when it runs, from `cedarloom status`, its work in progress with the jobs set aside, from `cedarloom list`, your open and merged pull requests, held starts and the next start. It reads them again every minute.

Latest warnings and errors shows the newest four warning and error lines of the watcher's log in the last 24 hours, as the Logs tab of Health shows them, with a link to it.

### Board

Follow every issue from ready to merged across your repositories.

![The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges.](/img/screenshots/board-light.png#gh-light-mode-only)![The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges.](/img/screenshots/board-dark.png#gh-dark-mode-only)

From `cedarloom overview` and `queue`, read again every minute, and `cedarloom todo`, read when the view opens:

- Ready: issues in start order, each with its `cl:p` rank, its size and how many issues it unblocks. Blocked issues follow with their blockers.
- In progress: each job with its age, and each job the watcher set aside, from `cedarloom list`.
- Review: each pull request with its checks, its follow-ups and why it waits on you.
- Done: the merges in the overview's period.

A line above shows the workers against their cap, the next start and the count of owner steps, which links to Owner steps.

Narrow the Board, or any view the Filter covers, to the repositories you care about.

![The Board filtered to one repository: the note above it names the repository and how many items the counts cover.](/img/screenshots/board-filtered-light.png#gh-light-mode-only)![The Board filtered to one repository: the note above it names the repository and how many items the counts cover.](/img/screenshots/board-filtered-dark.png#gh-dark-mode-only)

### Queue

Decide what the watcher starts next.

From `cedarloom queue`: what starts next from every source, in start order. To top and To bottom move an entry of your local queue with `cedarloom queue move`; both are off while the local queue holds one entry.

### Changes

Find a recorded change to the project and undo it.

![Changes: the recorded changes of the project, one undone and one failed.](/img/screenshots/changes-light.png#gh-light-mode-only)![Changes: the recorded changes of the project, one undone and one failed.](/img/screenshots/changes-dark.png#gh-dark-mode-only)

A change is a recorded edit CedarLoom made to files in the project, below `.claude/` or `.cedarloom/workflows/`. Changes lists them newest first; a change's id opens it. Started outside a Git repository, the app has no project, and Changes says to start it in the project's folder.

Read what a change did before you undo it.

![One change: its steps and the diff of each file it wrote, above the plan of its undo.](/img/screenshots/change-light.png#gh-light-mode-only)![One change: its steps and the diff of each file it wrote, above the plan of its undo.](/img/screenshots/change-dark.png#gh-dark-mode-only)

- Under Changes, each step shows the diff from the text it found to the text it wrote, and a created or removed file in full.
- The text of a `.credentials.json` never shows.
- Undo shows its plan first, which changes nothing, and applies it on your click.
- A change interrupted before its end stops every undo plan until it is settled. Settle puts its files in order, shows what it found and plans the undo again; while another CedarLoom process holds the store, it refuses.

### Tasks

Compare how the watcher's tasks went, by model and period.

![Tasks: tiles with the count, median score, first-time green rate and median tokens per merged change, the weekly trends, then finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you.](/img/screenshots/tasks-light.png#gh-light-mode-only)![Tasks: tiles with the count, median score, first-time green rate and median tokens per merged change, the weekly trends, then finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you.](/img/screenshots/tasks-dark.png#gh-dark-mode-only)

From `cedarloom tasks`, read once when the view opens. Four tiles open the view: the shown tasks with how many merged and failed, their median score, their first-time green rate and their median tokens per merged change. Charts below them show the score, the first-time green rate and the tokens per merged change per week. Then the finished and running tasks with score, outcome, time to merge, rounds and tokens, sorted and filtered by model and period.

See where one task spent its time and tokens.

![One task opened on its timeline: build, review, a fix after red CI, CI again and merge.](/img/screenshots/task-light.png#gh-light-mode-only)![One task opened on its timeline: build, review, a fix after red CI, CI again and merge.](/img/screenshots/task-dark.png#gh-dark-mode-only)

A task opens its phases with their time and tokens, and links its issue and pull request. Its Scores tab sets each phase's time beside its typical time, the median over the finished tasks of the same repository that spent time in it, and marks a phase that took over twice as long. The time waiting for you shows apart, as your time, not the agents'. Under the phases, a merged task names the phases whose time cost its score points: the score's time part counts from the claim to the merge less the waits for you and for CI, an overlap once, by `waits` of `cedarloom tasks --json` (cedarloom 0.39.0 and later), and the first hour costs nothing. A task of an issue has an Add to bench button, which opens a form before it adds anything. You pick the suite, one that `cedarloom bench list --json` lists or a new name, with `default` first, and its scope: `user`, your suite folder for every repository on this machine, or `project`, `.cedarloom/bench` of the repository the app runs in. Picking a listed suite picks the scope that holds it, the project's when both do, as `cedarloom bench run` takes the project's first. A suite goes by its file's name, which `--suite` takes. The form then shows why the task is a candidate, from `cedarloom bench add --dry-run --json`: the suite file it would go into, its kind and size, its tries and score as `cedarloom bench suggest` ranks it, and the checks that grade a run. A task the suite holds already, or one of another repository, shows the refusal instead. Add runs `cedarloom bench add <owner/repo#n> --suite <name> --scope <scope>` and shows what it printed.

### Cost

Track what each merged change costs in tokens.

![Cost: tiles with the tokens, merged changes, tokens per merged change and first-try rate of the last 7 days, then tokens per merged change per day and host.](/img/screenshots/cost-light.png#gh-light-mode-only)![Cost: tiles with the tokens, merged changes, tokens per merged change and first-try rate of the last 7 days, then tokens per merged change per day and host.](/img/screenshots/cost-dark.png#gh-dark-mode-only)

From `cedarloom measures`, for the last 7, 30 or 90 days, per day or week (the 90 days start per week):

- Four tiles for the window: its tokens, its merged changes, the tokens per merged change and the first-try rate. While a job's tokens are unread, both token tiles show none.
- A chart and a table by period, newest first: merges, first-try rate, tokens per merged change with each host's share, and failed and repeated tool calls. Periods without a merge or a job fold behind Show empty periods. A period opens its jobs under its row, most tokens first.
- Below: tokens per merged change per model (from `cedarloom tasks`), tokens per job kind, and the 20 merged changes with the most tokens.

### Usage report

See what your agents did across Claude Code, Codex and Antigravity: sessions, tool calls, tokens and mishaps.

From `cedarloom report --json` (cedarloom 0.37.1 or later), for the last 7, 30 or 90 days:

- Tiles: sessions, tool calls and their error rate, tokens (input, output and cache writes), merged tasks and the mean task score.
- Tokens per day by model, and the repositories by tokens with their sessions.
- The most used tools, skills and subagents, ten of each kind, with their host and errors.
- The ten lowest scored tasks, each linked to its pull request or issue.
- The held starts by reason, and the ten mishap causes seen most in the window.

The report reads every session transcript of the window and GitHub, so its first read takes a minute or more; the view then answers at once with that read while a fresh one runs. Shortcuts links here.

### Flow

See how long changes take to merge and how often you step in.

![Flow: median hours from claim to merge, your touches per merged change, where the time went by cause, and pull requests and jobs per day.](/img/screenshots/flow-light.png#gh-light-mode-only)![Flow: median hours from claim to merge, your touches per merged change, where the time went by cause, and pull requests and jobs per day.](/img/screenshots/flow-dark.png#gh-dark-mode-only)

From `cedarloom measures` and `tasks`, for the last 7, 30 or 90 days:

- The median hours from claim to pull request, pull request to your first step, that step to merge, and claim to merge.
- Your touches per merged change.
- Where task time went, from `waits` of `cedarloom tasks`: a segmented bar of hours by cause (active, queue, owner, CI and usage limit) with a sentence of the totals, hours per UTC day (per week over 90 days) by cause, and the five tasks with the longest waits. An older `cedarloom` without `waits` renders the view without this section.
- Charts per UTC day, per week over 90 days, from the window's first day with activity: pull requests opened against those merged, and the jobs that ended by kind (build, fix, follow-up and conflict).
- The days with activity, newest first.

### Bench

Pick the configuration that solves the most tasks for the fewest tokens.

![Bench: the top two configurations by solve rate not separable, the ones with the fewest tokens, and cost plotted against quality.](/img/screenshots/bench-light.png#gh-light-mode-only)![Bench: the top two configurations by solve rate not separable, the ones with the fewest tokens, and cost plotted against quality.](/img/screenshots/bench-dark.png#gh-dark-mode-only)

The runs `cedarloom bench run` recorded in `bench.jsonl` in CedarLoom's state folder, one suite at a time:

- Three cards name the configuration with the highest solve rate, the fewest tokens per solved task, and the fewest tokens per run. The solve rate is the mean over tasks of each task's share of solved runs, with its 95% interval clustered by task ([Miller, 2024](https://arxiv.org/abs/2411.00640)). Unless the 95% interval of the paired difference of the top two, over the tasks both ran, lies above 0, such as when it holds 0 or they share fewer than two tasks, the card names no configuration and says the two are not separable.
- A chart plots each configuration on two axes you choose from pass@k, pass^k, tokens per solved task and wall time.
- A matrix of tasks by configurations (host, model, effort, harness variant and CedarLoom version) gives each cell's solved runs, pass@k, pass^k, tokens per solved task and wall time. A table gives the totals per configuration, its solve rate and 95% interval among them.

While `features.bench` is off, a notice says so, what the bench does, that its runs spend this machine's usage and which config turns it off: CedarLoom's default, or your user or local config. Enable lets you pick the scope: `user`, your user config for every repository on this machine; `local`, the entry of the repository the app runs in within your user config; or `project`, that repository's `cedarloom.json`. A scope the key may not use is disabled with its reason: a project config may not set `features.bench`, as its runs spend this machine's usage; a config under the one that sets it would be overridden; and `local` needs the app to run in a repository with an origin. Enable shows the change and makes it once you confirm: `cedarloom config set --scope <scope> features.bench true`, whose loader checks the result before it writes, then `cedarloom poll`. A refused change shows the reason `cedarloom` gave.

### Owner steps

Clear the steps only you can take.

From `cedarloom todo`: each step with its command or page, and `cedarloom todo --script <file>` ready to copy. The app runs none of them.

### Health

See whether the watcher runs, where it hits its limits and which checks fail.

![Health: the watcher, its last poll and the checks that pass, then each scope's workers and open pull requests against their caps and the held starts by reason.](/img/screenshots/health-light.png#gh-light-mode-only)![Health: the watcher, its last poll and the checks that pass, then each scope's workers and open pull requests against their caps and the held starts by reason.](/img/screenshots/health-dark.png#gh-dark-mode-only)

At `/health`, where the old addresses `/doctor` and `/setup` lead, each read shown as soon as it answers: tiles for the watcher, its last poll and how many checks pass, with the count of failed and warning checks, then the failed checks and those with a warning. The checks are the app's own, of Node.js and of the project's Git repository, and those of `cedarloom doctor`: the plugin, gh, the accounts, free disk, the machine config, the rulesets and the watcher. A failed check says what to do, such as to update Node.js.

From `cedarloom overview`, read again every minute: each scope's workers and open pull requests against their caps, as meters that turn amber once full. A worker without a pull request yet counts as open.

From `cedarloom status`, read again every minute: the watcher's time down and restarts in the last 7 days, and a band of the week with its running and down stretches and a mark at each restart. A run whose log holds no end counts as running until the next one starts.

From `cedarloom usage`, read again every minute: each host's accounts with their 5-hour and 7-day use as meters, with a tick at the usage line and when the window resets, amber within `app.usageNearPoints` points of the line; then a line chart of each account's 5-hour use over the last 24 hours. `cedarloom usage` gives only the watcher's last reading, so the chart holds the readings the app took while Home or Health was open, and each line breaks where it took none for half an hour.

From `cedarloom measures`: the starts the watcher held in the last 7 days, by the class of their reason, most first.

Then every check, with the passed ones and the advice folded, and a link to the cedarloom plugin.

The Logs tab, at `/health?tab=logs`, where `/logs` leads, shows the watcher's log lines from `cedarloom logs --json` (`cedarloom` 0.38.0 or later), read again every minute: by default the warnings and errors of the last 24 hours. Pick the levels and the window (the last hour, 6 or 24 hours or 7 days), and search the lines' text and repository. A chart counts the lines per UTC hour by level; below it, the lines newest first, each repeat of a line folded into one row with how many times it came. A line of the watcher itself, of no repository, stays under any filter. A window of more than 5,000 lines shows its newest 5,000 and says so.

### Kaizen

See how well the watcher's jobs follow CedarLoom's rubrics and which causes of failure recur.

At `/kaizen`, from `cedarloom` 0.38.0 or later, in two tabs; only the open tab reads.

Scores, the first tab, where `/scores` leads, for the last 7, 30 or 90 days:

- From `cedarloom scores`: each rubric scorer's pass rate per UTC day as a line, broken on a day without a graded run, and its graded and passed runs of the window; then the failed runs, newest first, each with its task on GitHub (or a local session), the judge's label, score and reason.
- From `cedarloom improvements`: the causes the kaizen skill ranked by runs times severity, with the count of those that yield a proposal and of their issues open and closed, then each cause with its surface, runs, score, issue and why it yields a proposal or not.

Mishaps, at `/kaizen?tab=mishaps`, where `/mishaps` leads, from `cedarloom mishaps`, counting the Seen lines of the filter's repositories, each named as the watcher names it:

- Tiles of the Seen lines of the last 7 and 14 days, today included.
- Each cause with a Seen line, most in the last 14 days first: its kind, its status with the date it was set, its Seen lines of the last 7 and 14 days and of all time, and a line of its Seen lines per day of the last 14. An accepted or done cause adds its Seen lines per week in the 28 days to its status date and, once they are over, in the 28 days after it, as `cedarloom mishaps --json` rates them. The first 20 causes show, then Show all.

### Config

Bring each host's config in line with CedarLoom's suggestions.

From `cedarloom config compare`: each host's config against the suggestions, each fix ready to copy. The app writes no config file.

### Agents

See which model and effort each role runs on, and when the scheduled runs start.

From `cedarloom config show`: the model, host, effort and config layer of each role (`default`, `user`, `local` or `project`), and each scheduled run with its state, time and merge count.

### Shortcuts

Wake, pause or resume the watcher without a terminal.

A link to Usage report, the watcher's status, its last log lines and `cedarloom list`, each loaded on its own, the repositories of `cedarloom watch list`, each Paused or Active, and your open pull requests labeled `needs-owner`. Its buttons run `cedarloom poll`, and for each repository the one that changes its state, `cedarloom pause` or `resume`, and both while the read of the repositories failed, so their state may be out of date; these change only the watcher on this machine.

## Options

| Option            | Effect                                                      |
| ----------------- | ----------------------------------------------------------- |
| `--port <n>`      | Listens on port `<n>`. `0`, the default, takes a free port. |
| `--no-open`       | Prints the URL without opening the browser.                 |
| `--json`          | Prints one JSON document instead of text.                   |
| `--help`, `-h`    | Shows the usage.                                            |
| `--version`, `-V` | Prints the version of `cedarloom-app`.                      |
