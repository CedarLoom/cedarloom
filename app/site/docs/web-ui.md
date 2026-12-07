# Web UI

`cedarloom-app` shows the project in the current folder in your browser: its checks, its runs (the recorded changes of its workflow files, each of which can be undone) and its workflows (the steps Claude Code takes for a task with the [cl-workflow plugin](https://cedarloom.github.io/cedarloom/)). Start it with `npx @cedarloom/app`, or install it for the short name with `npm i -g @cedarloom/app` (see the [install steps](getting-started.md#install)).

```bash
cd my-project
cedarloom-app
```

- The server listens on `127.0.0.1` and runs until you interrupt it with Ctrl+C.
- It prints its URL with a one-time token and opens it in your default browser. Open that link: the token in it is what lets your browser in.
- The UI reaches only this local server.

## Views

The views show the project. The Runs view also undoes a run: it shows the undo's plan first, which changes nothing, and applies it on your click. Other changes, such as a new workflow, go through the `cedarloom` command line (see its [README](https://github.com/CedarLoom/cedarloom/tree/main/cli)). The UI follows the light or dark theme of your system.

| View      | Shows                                                                           |
| --------- | ------------------------------------------------------------------------------- |
| Doctor    | The checks of Node.js, the project, the plugin and the definitions.             |
| Runs      | The recorded runs, the steps and diffs of each and the plan of its undo.        |
| Workflows | The shipped and project workflow definitions, with the findings of their check. |

![The Doctor view: the checks Node.js, Project, Plugin, Workflow definitions and Generated files, each Passed, then the cl-workflow plugin in use and its folder.](/img/web-ui-doctor-light.png#gh-light-mode-only)![The Doctor view: the checks Node.js, Project, Plugin, Workflow definitions and Generated files, each Passed, then the cl-workflow plugin in use and its folder.](/img/web-ui-doctor-dark.png#gh-dark-mode-only)

![The Runs view: a table of three runs with run id, action, subject, status and start time; the newest is the undo of the workflow.edit run.](/img/web-ui-runs-light.png#gh-light-mode-only)![The Runs view: a table of three runs with run id, action, subject, status and start time; the newest is the undo of the workflow.edit run.](/img/web-ui-runs-dark.png#gh-dark-mode-only)

![One run, opened from its id in the Runs view: its status Done and its three steps, each a Replace of a file with status Done.](/img/web-ui-run-light.png#gh-light-mode-only)![One run, opened from its id in the Runs view: its status Done and its three steps, each a Replace of a file with status Done.](/img/web-ui-run-dark.png#gh-dark-mode-only)

![The Workflows view: a table of the definitions with name, source and description, the plugin's dev, full and research and the project's careful, then the findings.](/img/web-ui-workflows-light.png#gh-light-mode-only)![The Workflows view: a table of the definitions with name, source and description, the plugin's dev, full and research and the project's careful, then the findings.](/img/web-ui-workflows-dark.png#gh-dark-mode-only)

## Options

| Option                | Effect                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `--port <n>`          | Listens on port `<n>`. `0`, the default, takes a free port.                              |
| `--no-open`           | Prints the URL without opening the browser.                                              |
| `--plugin-root <dir>` | Uses this cl-workflow folder instead of the installed plugin. Its origin is not checked. |
| `--json`              | Prints one JSON document instead of text.                                                |
| `--help`, `-h`        | Shows the usage.                                                                         |
| `--version`, `-V`     | Prints the version of `cedarloom-app`.                                                   |
