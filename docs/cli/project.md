# cedarloom project

## `cedarloom project <owner/repo> [--branch-rules] [--json]`

Prints what CedarLoom does alone with a ready ticket of one watched repository, then the repository's settings, as the watcher reads them with the `cedarloom.json` of its default branch, each with the config layer it comes from (`default`, `user`, `owner`, `local` or `project`): `workMode`, `whoseWork`, `priority`, `autonomy.level`, `autonomy.approvePlans`, `autonomy.actions.merge` (the highest risk that merges by itself, as the level it names: `none`, `low`, `medium`, `high` or `full`), `session`, `maxWorkers`, `maxOpenPullRequests`, `maxTokensPerWeek`, `areas`, `try`, `flow.default` and `flow.select`.

- The first table has a row per risk class: whether a ready ticket starts by itself, the first choice of agent and model that builds it (`nobody` where a `flow.select` rule starts a shipped flow past its build), who reviews it (`nobody`, or the first reviewer of the class) and who merges. `(varies)` marks a review that a `flow.select` rule by paths or labels, or a flow of your own, may decide otherwise. No model is called. The lines above the table say what holds a ready ticket back: the work mode, the trigger `implement` off or outside its `activeHours`, or what held one in the start order of the last poll.
- `maxWorkers`, `maxOpenPullRequests` and `maxTokensPerWeek` are the repository's own limits. Where nothing sets one, `maxWorkers` is `auto`, the host's worker cap decides, `maxOpenPullRequests` is the host's, and `maxTokensPerWeek` is `false`, no limit of its own.
- `--json` prints `{"repo", "acts", "settings": {"<name>": {"value", "layer", "key"}}}`: `key` is the path in the user config that sets the value for this repository alone.
- `acts` is the first table: `holds`, each `{"code": "mode" | "off" | "hours" | "held", "value", "key"}`, and `rows`, each `{"risk", "start": {"auto", "key"}, "build": {"agent", "model", "key"}, "review": {"agent", "model", "key", "varies"}, "merge": {"auto", "key"}}`. A `model` that is `null` means nobody, an `agent` that is `null` beside a model a command reviewer. A `key` here names the setting behind the cell, `null` where a hold has none.
- `--branch-rules` adds the rules of the default branch, read from the host now: a row for each rule of [`branchRules`](../watcher/config.md#branchrules) with what the host has, what that setting turns off or adds, what the host named when it refused a merge, and what is in force of them. A row whose rule in force is not the host's says `(differs)`. It changes nothing at the host. The host's rules against deletion and force pushes have no row, as `branchRules` does not set them.
  - A note in brackets says what a row leaves open: a rule the host does not have, or whose read is partial or not built yet ([providers](../providers/matrix.md)), linear history, which a pull request's merge commits break only where its commits land as they are, a host rule on branch names or paths, which holds for a push and is not checked on a pull request, or one left to the merge queue. On GitHub and Azure DevOps, which report it, a note also marks a host rule the login can always bypass, in whole or in part.
  - `not readable` names the rule sources this login may not see; a rule not found then says `none found`, as it may be there.
  - `changed since the last read` names the host's rules that differ from the read before, which [`doctor`](doctor.md) shares: it does not name them again.
  - `--json` adds `"branchRules": {"branch", "page", "rules", "queue", "unread", "other", "changed"}`: `page` is the host's page of its rules, `queue` its merge queue, `other` its rule types CedarLoom does not know. Each of `rules` has `name`, `support` (`native`, `emulated` for read in part, `unbuilt` for not read yet, `host` for a host without such a rule), `host`, `off`, `added`, `learned`, `inForce`, `differs` and `notes`; `added` and `learned` are `null` where there is none, `differs` where the host's rule is not read or may be in a source of `unread`.
  - Rules that cannot be read end it with exit 1 and the reason.
- A repository that is not watched ends it with exit 1.

## `cedarloom project [--json]`

Prints what GitHub holds of each watched repository: its default branch's checks, latest release and the commits since. A repository of another repository provider is left out.

- It takes the watcher's [stored answers](../watcher/index.md#stored-answers), else reads GitHub, one query for each repository without one.
- `--json` prints `{"projects": [...], "reads": [...]}`: each project with `repo`, `release` (`tag`, `published` and `url`), `unreleased`, `defaultBranch` and `checks`, `null` where it has none (`unreleased` also where the release's tag is not among the 10 newest), and when each repository's data was read.
- A repository that cannot be read prints a warning and exits 1 with the rest.
