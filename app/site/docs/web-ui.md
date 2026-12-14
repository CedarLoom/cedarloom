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

Every view but Changes, Bench and Doctor reads the output of the [`cedarloom` command](https://cedarloom.github.io/cedarloom/cli) 0.32.0 or later, with `gh`, on this machine. Without the command, these views say how to install it:

```bash
npm install --global @cedarloom/cli
```

The app imports no plugin code, and these views change no file of the project. Three kinds of buttons run commands: To top and To bottom in Queue, Add to bench on a task, and the watcher buttons in Shortcuts.

## Filter

The Filter under the navigation narrows Home (all but its attention list), Board, Queue, Tasks, Cost, Flow and Owner steps to the organizations and repositories you choose. With none chosen, they show everything.

- It offers the repositories of what the current view holds, with the count of items of each where the view counts them.
- While it is on, a note above the view says what the counts cover. Clear filter shows everything again.
- The choice stays in the address, so a link shares it. The next page you open without one starts from your last choice.
- Cost and Flow pass it to `cedarloom measures` as `--repo` or `--owner`, so their figures per period cover only those repositories. While no filter is on, Cost counts the tasks of each repository that ended in the window; with one on, and always on Flow, the repositories go without a count.
- Changes and Bench say the filter does not apply to them: a change names no repository, and a bench task names one only when it came from an issue.

## Views

The views follow the app's navigation: Work, then Setup.

### Home

See at a glance what needs you, whether the watcher is healthy and what it is working on.

![Home: the verdict and the items that need you, then the watcher's health, its work in progress and the open pull requests with their checks and merge state.](/img/screenshots/home-light.png#gh-light-mode-only)![Home: the verdict and the items that need you, then the watcher's health, its work in progress and the open pull requests with their checks and merge state.](/img/screenshots/home-dark.png#gh-dark-mode-only)

The first view when the app opens, at `/`; the old address `/overview` leads here. A verdict counts the problems and the items that wait for you, or says All clear. The attention list below it shows the problems in red first:

- The watcher is not running, or its last poll is older than `app.stalePollMinutes` (default 10).
- A task gave up (failed, refused, timed out or stalled) within the last `app.failedTaskHours` (default 24). The task's outcome counts, not each job's: once the watcher retries it, the task leaves the list.
- A check of `cedarloom doctor` failed.

Then the items that wait for you, in amber: pull requests that need you, owner steps, checks with a warning and jobs stopped at their usage cap. Both thresholds come from `cedarloom config show`; an older command without them gets the defaults. Each read shows its items as soon as it answers, and a read that fails says why. The overview and the tasks are read again every minute; the checks and owner steps, which read GitHub, when the view opens. Items the overview already shows, such as the stopped watcher or a pull request that needs you, appear once.

Below, from `cedarloom overview`: the watcher's health, its work in progress, your open and merged pull requests, held starts and the next start. It reads them again every minute.

### Board

Follow every issue from ready to merged across your repositories.

![The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges.](/img/screenshots/board-light.png#gh-light-mode-only)![The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges.](/img/screenshots/board-dark.png#gh-dark-mode-only)

From `cedarloom overview` and `queue`, read again every minute, and `cedarloom todo`, read when the view opens:

- Ready: issues in start order, each with its `cl:p` rank, its size and how many issues it unblocks. Blocked issues follow with their blockers.
- In progress: each job with its age.
- Review: each pull request with its checks, its follow-ups and why it waits on you.
- Done: the merges in the overview's period.

A line above shows the workers against their cap, the next start and the count of owner steps, which links to Owner steps.

Narrow the Board, or any view the Filter covers, to the repositories you care about.

![The Board filtered to one repository: the note above it names the repository and how many items the counts cover.](/img/screenshots/board-filtered-light.png#gh-light-mode-only)![The Board filtered to one repository: the note above it names the repository and how many items the counts cover.](/img/screenshots/board-filtered-dark.png#gh-dark-mode-only)

### Queue

Decide what the watcher starts next.

From `cedarloom queue`: what starts next from every source, in start order. To top and To bottom move an entry of your local queue with `cedarloom queue move`.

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

![Tasks: finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you.](/img/screenshots/tasks-light.png#gh-light-mode-only)![Tasks: finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you.](/img/screenshots/tasks-dark.png#gh-dark-mode-only)

From `cedarloom tasks`, read once when the view opens: finished and running tasks with score, outcome, time to merge, rounds and tokens, sorted and filtered by model and period. Charts show the score, the first-time green rate and the tokens per merged change per week.

See where one task spent its time and tokens.

![One task opened on its timeline: build, review, a fix after red CI, CI again and merge.](/img/screenshots/task-light.png#gh-light-mode-only)![One task opened on its timeline: build, review, a fix after red CI, CI again and merge.](/img/screenshots/task-dark.png#gh-dark-mode-only)

A task opens its phases with their time and tokens, and links its issue and pull request. A task of an issue has an Add to bench button, which runs `cedarloom bench add`.

### Cost

Track what each merged change costs in tokens.

![Cost: tokens per merged change per day and host over the last 7 days.](/img/screenshots/cost-light.png#gh-light-mode-only)![Cost: tokens per merged change per day and host over the last 7 days.](/img/screenshots/cost-dark.png#gh-dark-mode-only)

From `cedarloom measures`, for the last 7, 30 or 90 days, per day or week:

- A chart and a table by period: merges, first-try rate, tokens per merged change with each host's share, and failed and repeated tool calls. A period opens its jobs, most tokens first.
- Below: tokens per merged change per model (from `cedarloom tasks`), tokens per job kind, and the 20 merged changes with the most tokens.

### Flow

See how long changes take to merge and how often you step in.

![Flow: median hours from claim to merge, your touches per merged change, and pull requests and jobs per day.](/img/screenshots/flow-light.png#gh-light-mode-only)![Flow: median hours from claim to merge, your touches per merged change, and pull requests and jobs per day.](/img/screenshots/flow-dark.png#gh-dark-mode-only)

From `cedarloom measures` and `tasks`, for the last 7, 30 or 90 days:

- The median hours from claim to pull request, pull request to your first step, that step to merge, and claim to merge.
- Your touches per merged change.
- Charts per UTC day: pull requests opened against those merged, and the jobs that ended by kind (build, fix, follow-up and conflict).

### Bench

Pick the configuration that solves the most tasks for the fewest tokens.

![Bench: the top two configurations by solve rate not separable, the ones with the fewest tokens, and cost plotted against quality.](/img/screenshots/bench-light.png#gh-light-mode-only)![Bench: the top two configurations by solve rate not separable, the ones with the fewest tokens, and cost plotted against quality.](/img/screenshots/bench-dark.png#gh-dark-mode-only)

The runs `cedarloom bench run` recorded in `bench.jsonl` in CedarLoom's state folder, one suite at a time:

- Three cards name the configuration with the highest solve rate, the fewest tokens per solved task, and the fewest tokens per run. The solve rate is the mean over tasks of each task's share of solved runs, with its 95% interval clustered by task ([Miller, 2024](https://arxiv.org/abs/2411.00640)). Unless the 95% interval of the paired difference of the top two, over the tasks both ran, lies above 0, such as when it holds 0 or they share fewer than two tasks, the card names no configuration and says the two are not separable.
- A chart plots each configuration on two axes you choose from pass@k, pass^k, tokens per solved task and wall time.
- A matrix of tasks by configurations (host, model, effort, harness variant and CedarLoom version) gives each cell's solved runs, pass@k, pass^k, tokens per solved task and wall time. A table gives the totals per configuration, its solve rate and 95% interval among them.

### Owner steps

Clear the steps only you can take.

From `cedarloom todo`: each step with its command or page, and `cedarloom todo --script <file>` ready to copy. The app runs none of them.

### Health

See whether the watcher runs, how full each scope is and which checks fail.

From `cedarloom overview`, `doctor` and `measures`, each shown as soon as it answers:

- Tiles: the watcher, its last poll and the count of failed and warning checks.
- The failed checks, then those with a warning.
- Each scope's workers and open pull requests against their caps, as meters that turn amber once full. A worker without a pull request yet counts as open.
- The starts the watcher held in the last 7 days, by the class of their reason, most first.
- All checks, with the passed ones and advice folded behind a link.

The overview is read again every minute; the checks and held starts when the view opens.

### Doctor

Check that the app can read your project.

![The Doctor view: the checks Node.js and Project, each Passed, then the link to the cedarloom plugin.](/img/screenshots/doctor-light.png#gh-light-mode-only)![The Doctor view: the checks Node.js and Project, each Passed, then the link to the cedarloom plugin.](/img/screenshots/doctor-dark.png#gh-dark-mode-only)

At `/doctor`: the checks of Node.js and of the project's Git repository, then a link to the cedarloom plugin. A failed check says what to do, such as to update Node.js.

### Setup

Find what blocks CedarLoom on this machine.

From `cedarloom doctor`: the checks of the plugin, gh, the accounts, free disk, the machine config, the rulesets and the watcher.

### Config

Bring each host's config in line with CedarLoom's suggestions.

From `cedarloom config compare`: each host's config against the suggestions, each fix ready to copy. The app writes no config file.

### Agents

See which model and effort each role runs on, and when the scheduled runs start.

From `cedarloom config show`: the model, host, effort and config layer of each role, and each scheduled run with its state, time and merge count.

### Shortcuts

Wake, pause or resume the watcher without a terminal.

The usage report, the watcher's status and last log lines, `cedarloom list`, and your open pull requests labeled `needs-owner`. Its buttons run `cedarloom poll`, and `cedarloom pause` or `resume` for a repository, which change only the watcher on this machine.

## Options

| Option            | Effect                                                      |
| ----------------- | ----------------------------------------------------------- |
| `--port <n>`      | Listens on port `<n>`. `0`, the default, takes a free port. |
| `--no-open`       | Prints the URL without opening the browser.                 |
| `--json`          | Prints one JSON document instead of text.                   |
| `--help`, `-h`    | Shows the usage.                                            |
| `--version`, `-V` | Prints the version of `cedarloom-app`.                      |
