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
| Tasks       | `cedarloom tasks`: finished and running tasks with score, outcome, time to merge, rounds and tokens, by repository, model and period; each task's phases; weekly trends.                            |
| Flow        | `cedarloom measures` and `tasks`, for the last 7, 30 or 90 days: median hours from claim to merge and your touches per merged change; pull requests opened against merged and jobs by kind per day. |

![The Doctor view: the checks Node.js and Project, each Passed, then the link to the cedarloom plugin.](/img/web-ui-doctor-light.png#gh-light-mode-only)![The Doctor view: the checks Node.js and Project, each Passed, then the link to the cedarloom plugin.](/img/web-ui-doctor-dark.png#gh-dark-mode-only)

![The Runs view: a table of three runs with run id, action, subject, status and start time; the newest is the undo of the workflow.edit run.](/img/web-ui-runs-light.png#gh-light-mode-only)![The Runs view: a table of three runs with run id, action, subject, status and start time; the newest is the undo of the workflow.edit run.](/img/web-ui-runs-dark.png#gh-dark-mode-only)

![One run, opened from its id in the Runs view: its status Done, its three steps, each a Replace of a file with status Done, and the start of its changes.](/img/web-ui-run-light.png#gh-light-mode-only)![One run, opened from its id in the Runs view: its status Done, its three steps, each a Replace of a file with status Done, and the start of its changes.](/img/web-ui-run-dark.png#gh-dark-mode-only)

## Options

| Option            | Effect                                                      |
| ----------------- | ----------------------------------------------------------- |
| `--port <n>`      | Listens on port `<n>`. `0`, the default, takes a free port. |
| `--no-open`       | Prints the URL without opening the browser.                 |
| `--json`          | Prints one JSON document instead of text.                   |
| `--help`, `-h`    | Shows the usage.                                            |
| `--version`, `-V` | Prints the version of `cedarloom-app`.                      |
