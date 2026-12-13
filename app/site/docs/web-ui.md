# Web UI

`cedarloom-app` shows the project in the current folder in your browser: its checks and its runs, the recorded changes of its files, each of which can be undone. With the [`cedarloom` command](https://github.com/CedarLoom/cedarloom/tree/main/cli) installed, it also shows what CedarLoom's watcher does. Start it with `npx @cedarloom/app`, or install it for the short name with `npm i -g @cedarloom/app` (see the [install steps](getting-started.md#install)).

```bash
cd my-project
cedarloom-app
```

- The server listens on `127.0.0.1` and runs until you interrupt it with Ctrl+C.
- It prints its URL with a one-time token and opens it in your default browser. Open that link: the token in it is what lets your browser in.
- The UI reaches only this local server.

## Views

Doctor and Runs show the project. The Runs view also undoes a run: it shows the undo's plan first, which changes nothing, and applies it on your click. The UI follows the light or dark theme of your system.

Config, Agents, Overview, Board, Queue, Owner steps, Setup, Shortcuts, Tasks and Flow read the output of the `cedarloom` command (0.30.0 or later; Flow needs 0.31.0), which the app runs on this machine. Without the command they say how to install it: `npm install --global @cedarloom/cli`. They change no file of the project; only the buttons of Queue and Shortcuts run commands that change the watcher's queue or state.

| View        | Shows                                                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Doctor      | The checks of Node.js and the project, then a link to the cedarloom plugin.                                                                                                                         |
| Runs        | The recorded runs, the steps and diffs of each and the plan of its undo.                                                                                                                            |
| Config      | `cedarloom config compare`: each host's config against CedarLoom's suggestions, each fix ready to copy.                                                                                             |
| Agents      | `cedarloom config show`: the model, host, effort and config layer of each role, and each scheduled run with its state, time and merge count.                                                        |
| Overview    | `cedarloom overview`: the watcher's health, its work in progress, your open and merged pull requests, held and next starts; it asks again every minute.                                             |
| Board       | `cedarloom overview`, `queue` and `todo`: Ready, In progress, Review and Done across the watched repositories, with rank, size, blockers, the worker slots and the next start.                      |
| Queue       | `cedarloom queue`: what starts next from every source, in start order. To top and To bottom move an entry of your local queue with `cedarloom queue move`.                                          |
| Owner steps | `cedarloom todo`: the steps only you can take, each with its command or page. The app runs none of them.                                                                                            |
| Setup       | `cedarloom doctor`: the checks of the plugin, gh, the accounts, free disk, the machine config, the rulesets and the watcher.                                                                        |
| Shortcuts   | The usage report, the watcher's status and last log lines, `cedarloom list` and your pull requests labeled `needs-owner`; its buttons run `cedarloom poll`, `pause` and `resume`.                   |
| Tasks       | `cedarloom tasks`: finished and running tasks with score, outcome, time to merge, rounds and tokens, by model and period; each task's phases; weekly trends.                                        |
| Flow        | `cedarloom measures` and `tasks`, for the last 7, 30 or 90 days: median hours from claim to merge and your touches per merged change; pull requests opened against merged and jobs by kind per day. |

The Filter under the navigation narrows Overview, Board, Queue, Tasks, Cost, Flow and Owner steps to the organizations and repositories you choose; with none chosen, they show everything. It offers what the current view holds, with the items of each, and shows a value alone as text. A note above the view says what its counts cover while a filter is on, and Clear filter shows everything again. The choice stays in the address, so a link shares it, and the next page you open without one starts from your last choice. Cost and Flow pass it to `cedarloom measures` as `--repo` or `--owner`, so their per-period figures cover only those repositories. Runs and Bench say that the filter does not apply to them: a run of this project names no repository, and a bench task names one only when it was added from an issue.

The screenshots show invented sample data and follow the theme of this site.

![The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges.](/img/screenshots/board-light.png#gh-light-mode-only)![The Board: ready issues in start order, two workers in progress, pull requests in review (one waits on a question for you) and the day's merges.](/img/screenshots/board-dark.png#gh-dark-mode-only)

![The Board filtered to one repository: the note above it names the repository and how many items the counts cover.](/img/screenshots/board-filtered-light.png#gh-light-mode-only)![The Board filtered to one repository: the note above it names the repository and how many items the counts cover.](/img/screenshots/board-filtered-dark.png#gh-dark-mode-only)

![The Overview: the watcher's health, its work in progress and the open pull requests with their checks and merge state.](/img/screenshots/overview-light.png#gh-light-mode-only)![The Overview: the watcher's health, its work in progress and the open pull requests with their checks and merge state.](/img/screenshots/overview-dark.png#gh-dark-mode-only)

![Tasks: finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you.](/img/screenshots/tasks-light.png#gh-light-mode-only)![Tasks: finished and running tasks with outcome, score, time to merge, rounds and tokens; one failed, one closed, one waiting for you.](/img/screenshots/tasks-dark.png#gh-dark-mode-only)

![One task opened on its timeline: build, review, a fix after red CI, CI again and merge.](/img/screenshots/task-light.png#gh-light-mode-only)![One task opened on its timeline: build, review, a fix after red CI, CI again and merge.](/img/screenshots/task-dark.png#gh-dark-mode-only)

![Cost: tokens per merged change per day and host over the last 7 days.](/img/screenshots/cost-light.png#gh-light-mode-only)![Cost: tokens per merged change per day and host over the last 7 days.](/img/screenshots/cost-dark.png#gh-dark-mode-only)

![Flow: median hours from claim to merge, your touches per merged change, and pull requests and jobs per day.](/img/screenshots/flow-light.png#gh-light-mode-only)![Flow: median hours from claim to merge, your touches per merged change, and pull requests and jobs per day.](/img/screenshots/flow-dark.png#gh-dark-mode-only)

![Bench: the configurations with the highest pass rate and the fewest tokens, plotted cost against quality.](/img/screenshots/bench-light.png#gh-light-mode-only)![Bench: the configurations with the highest pass rate and the fewest tokens, plotted cost against quality.](/img/screenshots/bench-dark.png#gh-dark-mode-only)

![Runs: the recorded runs of the project, one undone and one failed.](/img/screenshots/runs-light.png#gh-light-mode-only)![Runs: the recorded runs of the project, one undone and one failed.](/img/screenshots/runs-dark.png#gh-dark-mode-only)

![One run: its steps and the diff of each changed file, above the plan of its undo.](/img/screenshots/run-light.png#gh-light-mode-only)![One run: its steps and the diff of each changed file, above the plan of its undo.](/img/screenshots/run-dark.png#gh-dark-mode-only)

## Options

| Option            | Effect                                                      |
| ----------------- | ----------------------------------------------------------- |
| `--port <n>`      | Listens on port `<n>`. `0`, the default, takes a free port. |
| `--no-open`       | Prints the URL without opening the browser.                 |
| `--json`          | Prints one JSON document instead of text.                   |
| `--help`, `-h`    | Shows the usage.                                            |
| `--version`, `-V` | Prints the version of `cedarloom-app`.                      |
