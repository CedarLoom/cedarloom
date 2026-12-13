# Getting started

The CedarLoom app shows the checks of the project in your browser, with the runs recorded for it. It belongs to CedarLoom, the [cedarloom plugin](https://cedarloom.github.io/cedarloom/) for [Claude Code](https://code.claude.com/docs/en/overview), Anthropic's coding assistant, and works without it.

Words this guide uses:

| Word | Meaning                                                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Run  | A recorded change of files in the project, such as below `.claude/`, which the app can undo. Earlier CedarLoom versions recorded such changes; the app records only its undos. |

## Install

You need Git and Node.js 26 or later. `npx` fetches the app from npm; nothing else is installed. To run it by its short name, `cedarloom-app`, install it once:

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

The first view shows the checks, then a link to the cedarloom plugin:

| Check   | What it looks at                          |
| ------- | ----------------------------------------- |
| Node.js | The Node.js version.                      |
| Project | The Git repository of the current folder. |

A failed check says what to do, such as to update Node.js.

![The Doctor view of the web UI: the checks Node.js and Project, each Passed, then the link to the cedarloom plugin.](/img/screenshots/doctor-light.png#gh-light-mode-only)![The Doctor view of the web UI: the checks Node.js and Project, each Passed, then the link to the cedarloom plugin.](/img/screenshots/doctor-dark.png#gh-dark-mode-only)

## Runs

The Runs view lists the runs recorded for the project, newest first, and a run's id opens its steps. Under Changes, each step shows the unified diff from the text it found to the text it wrote, a created or removed file in full, so a change can be read before it is undone. The text of a `.credentials.json` never shows:

![The Runs view of the web UI: five runs with run id, action, subject, status and start time; the newest is the undo of the workflow.off run, and a bot.install run failed.](/img/screenshots/runs-light.png#gh-light-mode-only)![The Runs view of the web UI: five runs with run id, action, subject, status and start time; the newest is the undo of the workflow.off run, and a bot.install run failed.](/img/screenshots/runs-dark.png#gh-dark-mode-only)

![One run in the web UI: its id, its status Done, a Replace and a Create step, each Done, and the diff of each changed file.](/img/screenshots/run-light.png#gh-light-mode-only)![One run in the web UI: its id, its status Done, a Replace and a Create step, each Done, and the diff of each changed file.](/img/screenshots/run-dark.png#gh-dark-mode-only)

## Where state lives

A run and its undo write only below `.claude/` and `.cedarloom/workflows/` in the project.

Outside the project, the app keeps one run store per project in its state folder:

- The state folder is `CEDARLOOM_STATE_DIR` when it is set, else `cedarloom` in `XDG_STATE_HOME`, else `~/.local/state/cedarloom` on Linux and macOS and `%LOCALAPPDATA%\cedarloom` on Windows.
- Each project has a folder in it named by the first 16 hex digits of the SHA-256 of the project's real path, such as `~/.local/state/cedarloom/12183021ea22b532/`.
- That folder holds `runs.sqlite`, the runs and their steps; `backups/<run>/`, the files a run replaced or deleted, which `undo` puts back; and `lock.sqlite`, which lets one process change the store at a time.
