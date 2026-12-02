# Command line

`cedarloom` works on the project in the current folder; `cloom` is a short name for it. Both run from a clone of the app: the [install steps](getting-started.md#install) make them available by name, else run `node <clone>/packages/cli/bin/cedarloom.js`.

## Commands

| Command                                      | What it does                                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `doctor`                                     | Checks the Node.js version, the project, the cl-workflow plugin and the workflow definitions. |
| `workflows list`                             | Lists the shipped and project workflow definitions.                                           |
| `workflows show <name>`                      | Shows a workflow definition.                                                                  |
| `workflows validate [<name>...]`             | Checks workflow definitions with the plugin's generator.                                      |
| `workflows generate [<name>...]`             | Writes the files of workflow definitions into `.claude`.                                      |
| `workflows new <name> [--from <shipped>]`    | Creates a project workflow from a shipped definition, `dev` by default.                       |
| `workflows add`, `move`, `remove`, `set`     | Edit a project workflow and its files in `.claude`: see [Edit a workflow](#edit-a-workflow).  |
| `workflows off <id>`                         | Switches a workflow off for this project.                                                     |
| `workflows off --plugin`                     | Switches the plugin off for this project.                                                     |
| `workflows on <id>`, `workflows on --plugin` | Switches back on what `workflows off` switched off.                                           |
| `runs list`                                  | Lists the runs recorded for this project.                                                     |
| `runs show <run>`                            | Shows a run and its steps.                                                                    |
| `undo <run>`                                 | Undoes a run, as a run of its own.                                                            |

## Read-only views

Three commands give scripts and integrations a project's state as JSON with `--json`. They change nothing and need no Orca: `gh` reads GitHub, and `git` the fetched default branch.

| Command                        | What it does                                                                                                                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bots plan`                    | Lists the bots that `cedarloom.json` on `origin/HEAD` plans, each with the model and effort of the cl-workflow model map, and `present` where Orca has the bot. Without the file, none. |
| `inbox [<owner/repo>...]`      | Lists the open `cl:needs-human` issues: a body with a `What:` line and lettered options as its options, any other body as text.                                                         |
| `runs state [<owner/repo>...]` | Per repository: the ready issues in pick order, the open pull requests with checks and review, and whether the default branch is red.                                                   |

A ready issue is one the coordinator may pick: open, with the `startLabel` and every `issues.labels` entry of `cedarloom.json` on the default branch (without a `startLabel`, none is ready), without `cl:needs-human`, `cl:in-progress` or `cl:deferred`, named in no `Issue: <owner/repo>#<n>` line of an open owner question that is unanswered or answered with an option that holds it, without a merged or open pull request from a `<type>/<n>-<slug>` branch, written by the repository owner, a `trustedAuthors` login or someone with write access, and, for an approved goal card, with the title and body its newest `Approved card` comment pins. A `cedarloom.json` that the coordinator refuses, such as one whose `startLabel` is another `cl:` label, refuses `runs state` with `policy.invalid`. Questions in the coordinator's local queue (`.cedarloom/questions/` on its host) are not read, so an issue that only such a question holds can be listed as ready.

Without `<owner/repo>`, `inbox` and `runs state` read the repository of the current folder. The documents' schemas are `BotsPlan`, `Inbox` and `RunsState` in [project-views.ts](https://github.com/CedarLoom/app/blob/main/packages/core/src/project-views.ts).

## Plans and undo

A command that changes files shows its plan and stops. Add `--yes` to apply the plan as a run. `undo <run>` reverts a run in the same way: a plan first, a new run with `--yes`.

```bash
cedarloom workflows new my-flow         # shows the plan
cedarloom workflows new my-flow --yes   # applies it as a run
cedarloom runs list
cedarloom undo <run> --yes
```

## Edit a workflow

| Command                                  | What it does                                                         |
| ---------------------------------------- | -------------------------------------------------------------------- |
| `workflows add <name> <pointer> <value>` | Inserts the stage or phase `<value>` at `<pointer>`.                 |
| `workflows move <name> <from> <to>`      | Moves a stage or phase to `<to>`, its position once it is taken out. |
| `workflows remove <name> <pointer>`      | Removes the stage or phase at `<pointer>`.                           |
| `workflows set <name> <pointer> <value>` | Sets the field at `<pointer>`. Setting `/name` renames the workflow. |
| `workflows set <name> <pointer> --unset` | Removes the field at `<pointer>`.                                    |

- A pointer is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901): `/stages/<i>` for a stage, `/stages/<i>/phases/<j>` for a phase. With `add`, the index `-` stands for the end of the list.
- A value is JSON. A text value keeps its quotes, such as `'"opus"'`.
- The plugin's generator checks the edited definition first; an edit it refuses is not saved.

## Options

| Option                | Effect                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `--yes`               | Applies the plan of a command that changes files.                                        |
| `--json`              | Prints one JSON document instead of text.                                                |
| `--plugin-root <dir>` | Uses this cl-workflow folder instead of the installed plugin. Its origin is not checked. |
| `--help`, `-h`        | Shows the usage of a command.                                                            |
| `--version`, `-V`     | Prints the version of CedarLoom.                                                         |
