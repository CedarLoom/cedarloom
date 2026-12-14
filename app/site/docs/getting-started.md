# Getting started

The CedarLoom app shows your project in your browser: its checks, the changes recorded for it, and what CedarLoom's watcher does. A change is a recorded edit CedarLoom made to files in the project, which the app can undo. The app belongs to CedarLoom, the [cedarloom plugin](https://cedarloom.github.io/cedarloom/) for [Claude Code](https://code.claude.com/docs/en/overview), and works without it.

## Install

You need Git and Node.js 26 or later. `npx` fetches the app from npm and installs nothing else. To run it by its short name, `cedarloom-app`, install it once:

```bash
npm i -g @cedarloom/app
```

## Open a project

Start the app in any folder. Started in the folder of a Git repository, it also shows that project's changes:

```bash
cd my-project
npx @cedarloom/app
```

It prints a link and opens it in your default browser:

```text
http://127.0.0.1:<port>/#t=<token>
```

- The one-time token in the link lets your browser in.
- The port is a free one, picked at each start. `--port <n>` sets it (see the [options](web-ui.md#options)).
- It runs until you press Ctrl+C.

The first view, [Home](web-ui.md#home), says what needs you. [Health](web-ui.md#health) checks Node.js and the project. Every other view but [Changes](web-ui.md#changes) and [Bench](web-ui.md#bench) needs the [`cedarloom` command](web-ui.md#the-cedarloom-command). [Web UI](web-ui.md) shows each view.

## Where state lives

A change and its undo write only below `.claude/` and `.cedarloom/workflows/` in the project.

Outside the project, the app keeps one change store per project in its state folder:

- The state folder is `CEDARLOOM_STATE_DIR` when it is set, else `cedarloom` in `XDG_STATE_HOME`, else `~/.local/state/cedarloom` on Linux and macOS and `%LOCALAPPDATA%\cedarloom` on Windows.
- Each project has a folder in it named by the first 16 hex digits of the SHA-256 of the project's real path, such as `~/.local/state/cedarloom/12183021ea22b532/`.
- That folder holds `runs.sqlite`, the changes and their steps; `backups/<change>/`, the files a change replaced or deleted, which undo puts back; and `lock.sqlite`, which lets one process change the store at a time.
