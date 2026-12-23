# cedarloom model

## `cedarloom model [--json]`

Prints the model overrides you set on this machine, from `overrides.json` in the watcher's state folder: each issue's override, whether you set it here or in the app, and when.

- `--json` prints `{ "overrides": { "<issue>": { "from", "at", "until", "texts" } }, "grades": { "<issue>": { "<agent>": { "<grade>": ["<model>"] } } } }`, the grades being those of the issue's repository, which name a grade's models, a document of the [JSON contract](../../cli/README.md#json-contract).

## `cedarloom model set <entry> <text>... [--app] [--expect <time|none>] [--until <time>] [--json]`

Runs an issue (`owner/repo#n`, or `KEY-n` of a tracker `providers.issueMap` maps) on another model or effort from its next start, then wakes the watcher ([Model override](../watcher/start-order.md#model-override)).

- Each text is what a `cl:model`, `cl:effort` or `cl:vendor` label names after `cl:`: `model:[<step>:]<target>`, `effort:[<step>:]<effort>` or `vendor:[<step>:]<agent>`, such as `cedarloom model set acme/app#12 vendor:build:codex model:build:fast effort:review:max`. It replaces the issue's earlier override. `--until <time>` (an ISO date or time in the future) ends it then: `model` stops listing it, and the watcher clears it at its next read and logs that.
- It reads the issue and refuses an override its risk class or flow does not allow now: one below the floor of its review, its verify or any step of critical work, a model in no grade row, a vendor outside your `agents`, a vendor and model that do not belong together, or a step its flow lacks. A class that changes before the start is checked again then.
- The override replaces the issue's override labels, and works on every tracker, GitLab, Gitea and Forgejo included. Only you set it: the guard refuses a session's `cedarloom model set` or `clear`.
- `--json` prints the overrides after the edit, as `cedarloom model --json` does.
- `--expect <time|none>` refuses the edit, with a message, where the issue's override is no longer the one set at that time (`none`: no override), as another session has changed it since you read it; `model clear` takes it too.
- `--app` records the override as the app's (`from: app`), as the app's Model control sets it.

## `cedarloom model clear <entry> [--json]`

Drops an issue's override, so its override labels count again, and wakes the watcher.

## `cedarloom model choices <entry> [--json]`

Prints the issue's risk class, the steps its flow takes an override on, and each override text it allows alone: `model:<grade>`, `effort:<effort>` and `vendor:<agent>` of your `agents`, for the whole task and for each step (`model:build:fast`). A text below a floor of the class is left out. The app offers these in its Model control.

- `--json` prints `{ "risk", "steps", "grades", "choices", "efforts" }`, where `efforts` tells for each effort text whether it is valid alone and with which agents of its scope, a document of the [JSON contract](../../cli/README.md#json-contract).
