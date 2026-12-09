# Web UI

`cedarloom-app` shows the project in the current folder in your browser: its checks and its runs, the recorded changes of its files, each of which can be undone. Start it with `npx @cedarloom/app`, or install it for the short name with `npm i -g @cedarloom/app` (see the [install steps](getting-started.md#install)).

```bash
cd my-project
cedarloom-app
```

- The server listens on `127.0.0.1` and runs until you interrupt it with Ctrl+C.
- It prints its URL with a one-time token and opens it in your default browser. Open that link: the token in it is what lets your browser in.
- The UI reaches only this local server.

## Views

The views show the project. The Runs view also undoes a run: it shows the undo's plan first, which changes nothing, and applies it on your click. The UI follows the light or dark theme of your system.

| View   | Shows                                                                       |
| ------ | --------------------------------------------------------------------------- |
| Doctor | The checks of Node.js and the project, then a link to the cedarloom plugin. |
| Runs   | The recorded runs, the steps and diffs of each and the plan of its undo.    |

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
