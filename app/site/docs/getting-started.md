# Getting started

The CedarLoom app shows the workflows of the [cl-workflow plugin](https://cedarloom.github.io/cedarloom/) in your project in your browser, with the checks of the project and the runs recorded for it. It is for people who use that plugin with [Claude Code](https://code.claude.com/docs/en/overview), Anthropic's coding assistant.

Words this guide uses:

| Word                | Meaning                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| Workflow            | The steps Claude Code takes for one task, such as plan, build, test and review.                       |
| Workflow definition | The JSON file that describes a workflow. The plugin comes with some; your copies live in the project. |
| Run                 | A recorded change of the project's workflow files, such as a new workflow, which can be undone.       |

The `cedarloom` command line creates, edits and switches off workflows and undoes runs: see its [README](https://github.com/CedarLoom/cedarloom/tree/main/cli).

## Install

You need Git and Node.js 26 or later.

1. Add the cl-workflow plugin, if Claude Code does not have it yet. Type these two lines into the Claude Code prompt, not into your terminal:

   ```text
   /plugin marketplace add CedarLoom/cedarloom#stable
   /plugin install cl-workflow@cedarloom
   ```

   `/plugin install` opens a panel: pick a scope there, such as the project, and the plugin installs. The app needs cl-workflow 0.2.0 or later, enabled for the project. The app's Doctor view says when the installed plugin is too old.

2. `npx` fetches the app from npm; nothing else is installed. To run it by its short name, `cedarloom-app`, install it once:

   ```bash
   npm i -g @cedarloom/app
   ```

## Open a project

The app works on the Git repository of the current folder. Start it there:

```bash
cd my-project
npx @cedarloom/app
```

```text
http://127.0.0.1:<port>/#t=<token>
```

- It opens that link in your default browser. The one-time token in the link lets your browser in.
- The port is a free one, picked at each start. `--port <n>` sets it (see the [options](web-ui.md#options)).
- It runs until you stop it with Ctrl+C.

The first view shows the checks:

| Check                | What it looks at                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| Node.js              | The Node.js version.                                                                               |
| Project              | The Git repository of the current folder.                                                          |
| Plugin               | The cl-workflow plugin: installed for this project from the CedarLoom marketplace, new enough, on. |
| Workflow definitions | Your workflow definitions in `.cedarloom/workflows`.                                               |
| Generated files      | The files the plugin writes for them into `.claude`.                                               |

A failed check says what to do, such as to update a plugin without the workflow generator.

![The Doctor view of the web UI: the checks Node.js, Project, Plugin, Workflow definitions and Generated files, each Passed, then the cl-workflow plugin in use and its folder.](/img/web-ui-doctor-light.png#gh-light-mode-only)![The Doctor view of the web UI: the checks Node.js, Project, Plugin, Workflow definitions and Generated files, each Passed, then the cl-workflow plugin in use and its folder.](/img/web-ui-doctor-dark.png#gh-dark-mode-only)

## Workflows and runs

The Workflows view lists the shipped definitions, which come with the plugin and are read only, and the project's own, with the findings of reading them:

![The Workflows view of the web UI: a table of the definitions with name, source and description, the plugin's dev, full and research and the project's careful, then the findings.](/img/web-ui-workflows-light.png#gh-light-mode-only)![The Workflows view of the web UI: a table of the definitions with name, source and description, the plugin's dev, full and research and the project's careful, then the findings.](/img/web-ui-workflows-dark.png#gh-dark-mode-only)

The Runs view lists the runs recorded for the project, newest first, and a run's id opens its steps. Under Changes, each step shows the unified diff from the text it found to the text it wrote, a created or removed file in full, so a change can be read before it is undone. The text of a `.credentials.json` never shows:

![The Runs view of the web UI: a table of three runs with run id, action, subject, status and start time; the newest is the undo of the workflow.edit run.](/img/web-ui-runs-light.png#gh-light-mode-only)![The Runs view of the web UI: a table of three runs with run id, action, subject, status and start time; the newest is the undo of the workflow.edit run.](/img/web-ui-runs-dark.png#gh-dark-mode-only)

![One run in the web UI: the undo run's id, its status Done and its three steps, each a Replace of a file with status Done.](/img/web-ui-run-light.png#gh-light-mode-only)![One run in the web UI: the undo run's id, its status Done and its three steps, each a Replace of a file with status Done.](/img/web-ui-run-dark.png#gh-dark-mode-only)

## Where state lives

In the project, a run writes:

| Path                                                    | Holds                                             |
| ------------------------------------------------------- | ------------------------------------------------- |
| `.cedarloom/workflows/<name>.json`                      | The project's workflow definitions.               |
| `.claude/skills/<name>/`, `.claude/workflows/<name>.js` | The files the plugin's generator writes for them. |
| `.claude/settings.json`                                 | The deny rules that switch a workflow off.        |

Outside the project, the app keeps one run store per project in its state folder:

- The state folder is `CEDARLOOM_STATE_DIR` when it is set, else `cedarloom` in `XDG_STATE_HOME`, else `~/.local/state/cedarloom` on Linux and macOS and `%LOCALAPPDATA%\cedarloom` on Windows.
- Each project has a folder in it named by the first 16 hex digits of the SHA-256 of the project's real path, such as `~/.local/state/cedarloom/12183021ea22b532/`.
- That folder holds `runs.sqlite`, the runs and their steps; `backups/<run>/`, the files a run replaced or deleted, which `undo` puts back; and `lock.sqlite`, which lets one process change the store at a time.
