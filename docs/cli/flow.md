# cedarloom flow

## `cedarloom flow list [--json]`

Lists every flow template (`*.flow.json`, [ADR 0013](../decisions/0013-flow-templates-and-run-journal.md)) with its layer, file and `planHash`, then every flow chain of the builtin and user folders (`*.chain.json`, [Flow chains](../workflow.md#flow-chains)) with its layer, file and the flows it runs (`chains`), or why one is invalid, and exits 1 when one is. Extensions whose records cannot be read show as one invalid entry, `extensions`. Each `flow` command runs the plugin's `packages/flow/src/flows.mts` as a child process. Templates live in four places:

- builtin: the plugin's `skills/workflow/assets/flows/<name>.flow.json`, id `builtin/<name>`, read-only;
- extension: `flows/<name>.flow.json` of an approved extension, or of a switched-on one that ships with CedarLoom, id `<extension id>/<name>`, read-only ([Flows](../../site/docs/extensions/where-to-hook-in.mdx#flows)), its gates held to the user config's as a user template's are;
- user: `$XDG_CONFIG_HOME/cedarloom/flows/<id>.flow.json` (`~/.config` when the variable is unset or not absolute), its gates no looser than the user config's `flow.gates`, and a run in a repository holds it to that repository's local and project `flow.gates` too;
- project: `.cedarloom/flows/<id>.flow.json` at the top of the current folder's git repository, checked tighten-only against the user, local and project config's `flow.gates` and, as it runs at the watcher's points, allowed no script step that is not watcher-safe. An id in both the user and the project folder is the user's: a project template never replaces one of the owner's. Runs follow every layer: a run takes a project template from the repository's default branch (the pick, which fetches it) and from its worktree (the run), under these checks, so a project template can only add or tighten steps and never loosen a gate; a run whose worktree holds other `.cedarloom/flows` files than the default branch does not start, and a change to the template after the run started ends the run. Every command refuses a link in place of the project's `.cedarloom` or its `flows` folder; the user folder may be a link.

An invalid template, an unknown id or a failed read or write exits 1; bad arguments exit 2. `--json` prints each result as one JSON object, and a failure as an [error document](../../cli/README.md#errors): `flow.unknown`, `flow.conflict` or `flow.invalid`. Control and format characters of template text are escaped in either output.

## `cedarloom flow catalog [--json]`

Lists what a template's steps can name, reading no network: each skill that resolves, by name, with the layer it resolves from (`project`, `user`, `external`, `extension` or `core`, as `flow resolve` takes it; an extension's, `<extension id>/<skill>`, is listed where one of its flows names it), each static script with its `writeAccess` and whether it is `watcherSafe` (one that reads an agent's output, which a run refuses, is left out), the model roles, each instruction file below a layer's `flows/instructions` folder with its layer (`builtin`, `user` or `project`) and SHA-256 (a file a step could not read is left out), and each variable a step's placeholders may name with its class, `safe` or `untrusted`. It looks for skills in the project's and user's skill folders, the `skills` folder of each `@cedarloom/skills` install it resolves from and the plugin's skills; a name that resolves nowhere is left out. A skill folder or `SKILL.md` that is a link, or one resolution refuses otherwise, exits 1, as a step naming it would fail.

## `cedarloom flow show <id> [--json]`

Prints the template, its file and `planHash`, and the extension checks a run in the current folder takes at the flow points: each `ext` step of the config's `flow.points`, whichever template runs. In `extensionChecks`, each has its `point`, `extension` (the id), `check`, `layer` (`user`, `local` or `project`), `attached` (`true` where `ext run` would start the check there: the extension is approved, its store folder holds the approved commit unchanged, and its check names the point) and `why` it runs nothing (`null` where it is attached).

It also names what uses the flow (`usedBy`), as the config of the current folder and, for a builtin, extension or user flow, of every owner and repository the user config names gives it: the `chains` that run it, the `triggers` that start it or fire when a run of it ends, and the `defaults` that pick it (`flow.default`, `flow.select`, `flow.batch.flow`). A use only the config of another owner or repository gives is led by its name, as `acme/app: nightly`; a config that was refused is in `unread`.

For a chain it prints the chain, its file, `planHash` and `usedBy`, and `error`: why it cannot run, such as a flow of it that is gone, else `null`. A chain with such an error still exits 0, so it can be repaired.

## `cedarloom flow validate <file|-> [--scope user|project] [--json]`

Checks a template file (or stdin when `<file>` is `-`) for that folder (project by default) and prints its `planHash`; it needs no repository unless a step names an instruction file of the project's folder. Each instruction file a step names is read as a run reads it, from that folder's `instructions` folder.

A file with the key `chain` is a [flow chain](../workflow.md#flow-chains): `validate` and `save` check its form and that each flow it names is a builtin, extension or user template that loads. Only the user folder holds chains, so they take `--scope user`. A template may not take a chain's id.

## `cedarloom flow resolve <id> [--json]`

Prints the skill file each skill or merge step resolves to, and the instruction file each instruction step names, each with its layer and SHA-256; a step in a parallel branch is named `<parallel step>/<branch>/<step>`.

## `cedarloom flow preview <file|-> [--scope user|project] [--json]`

Compares the file (or stdin for `-`) with the saved template of its id in that folder: both `planHash` values and the steps added, removed and changed. A chain has no preview.

## `cedarloom flow save <file|-> --expect <planHash|none> [--scope user|project] [--json]`

Writes the file (or stdin for `-`) to that folder only while the saved template's `planHash` is the one expected (`none`: no template yet); a stale `--expect`, an invalid template or an instruction file a step cannot read exits 1 and makes no folder. A chain is saved as `<id>.chain.json` under the same rules.

## `cedarloom flow delete <id> --expect <planHash> [--scope user|project] [--json]`

Deletes the template of `<id>` from that folder (project by default), or with `--scope user` the chain of `<id>`, only while its `planHash` is the one expected. It first names what uses the flow, as `flow show` gives it, and prints `{"id", "scope", "file", "deletedPlanHash", "usedBy"}`. A use does not hold the delete back: read `flow show` before it. A stale `--expect`, a missing template, a link in its place and the id of a builtin or extension template exit 1; an id that is no template id, or `--expect` that is no `planHash` (`none` included), exits 2.
