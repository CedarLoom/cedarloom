# 0001: A plugin and a CLI, with an optional app

## Context

CedarLoom runs agent sessions through an issue's whole path: brief, build, review, pull request, follow-up and merge. That work needs a place to run sessions, a place to keep state and a way for you to steer it.

The supported agents (Claude Code, Codex, Antigravity, OpenCode and Copilot CLI) already run sessions and show them to you. GitHub already holds issues, pull requests, labels, checks and comments, under your own login. Each further product would need its own install, updates, accounts, secrets and security review.

## Decision

CedarLoom ships two things you need: the `cedarloom` plugin ([plugins/cedarloom](../../plugins/cedarloom)) and the `cedarloom` command ([cli](../../cli/README.md)). The [app](0017-app-in-this-repository.md) is an optional view; the plugin and the CLI never require it.

- The plugin holds the hooks, skills, agents, instructions, session providers and watcher. Each agent loads it as a plugin.
- The CLI starts and steers the watcher and edits the user config. It runs the installed plugin's scripts as child processes. The CLI and the app may import the packages in `packages/`, never a file of `plugins/`.
- State lives in files under the XDG folders and on GitHub ([State](../architecture.md#state)). No running process holds state alone.
- The watcher is a Node process under your supervisor. It runs no model and serves nothing.

## Consequences

- You install nothing beyond the plugin, the CLI and the tools of the [Requirements](../../README.md#requirements): Node.js, Git and the GitHub CLI. There is no server to host, no database to back up and no account to create.
- A restarted watcher reads its files and GitHub and goes on.
- You see and steer the work in the agent's session view, in a terminal and on GitHub. The plugin and the CLI serve no view and write no page.
- A feature that needs a view goes into the app, and works without it from the CLI.
- The plugin and the CLI share one release ([Releasing](../releasing.md)).

## Rejected options

- **A hosted web app.** It would need hosting, sign-in and its own state store. GitHub and the agent already show the work.
- **A server or service with a database.** It would hold state a restart can lose, and a hosted copy would hold your tokens.
- **A GitHub App with a hosted endpoint.** It needs a server and its own permissions. Under one gh login, the watcher and the workers already act as you. A sandboxed worker may push with a token the host mints from an App you own, with no endpoint ([0014](0014-github-app-tokens.md)).
