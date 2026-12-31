# cedarloom issue

## `cedarloom issue new <owner/repo> <file>`

Files one issue in the repository from the file: its first line, without a heading's `#`, is the title, and the lines after it are the body.

- The body must pass the plugin's ready check of a spec (`text.mts ready`: a Size of S, M or L, 1 to 6 Done when items (1 to 8 at size L) each with its `Check:` command, within the word cap, no open question; an HTML comment such as the agent marker counts as no text); else the command prints the failures, exits 1 and files nothing.
- The text of a new issue is checked as that of an edited one: on GitLab, which runs quick actions from it, by the guard's quick-action rules while the guard is on ([GitLab](../plugins/github.md#gitlab)). A refused text files nothing.
- It prints the new issue's link, as the issue provider gives it, and adds no label: `cedarloom ready` adds the ready label.

## `cedarloom issue new <owner/repo> --idea "<text>" [--plan]`

Files a rough idea as one issue, without the ready check: its first line, without a heading's `#` and cut to 80 characters, is the title, and the whole text is the body. It prints the issue's link. The GitLab check above holds here too.

- `--plan` adds the refine label (`labels.refine`) once the issue is filed and wakes the watcher, whose default trigger `refine` drafts the spec from the idea ([Triage and refine](../watcher/start-order.md#triage-and-refine)). It builds nothing: `cedarloom ready` starts the build in the [work mode](../watcher/config.md#work-mode) `active`; in any other mode, such as the default `maintain`, the issue waits until you change it.
- Where planning cannot start, it prints each reason, exits 1 and files nothing: the watcher does not watch the repository, the trigger `refine` is off, the work mode is `off`, or `maintain` while the trigger `refine` starts another flow than `builtin/refine`, or your login cannot push there.
- Where the label fails after the issue is filed, it prints the link, says that the issue is unplanned and exits 1. Add the label to plan it: the same command again would file a second issue.
- With [`whoseWork`](../watcher/config.md#several-watchers-on-one-repository) `mine` your watcher plans the issue once it is assigned to its login, and the command says so.

## `cedarloom issue view <ref> [--json]`

Reads an issue, its comments and its blockers through the configured `IssueProvider` (`github`, `linear`, `jira`, `gitlab`, `gitea`, `forgejo` or `azure`) via the plugin's `issue.mts`.

- `<ref>` is `<repo>#<n>` (`owner/repo#42`, `group/sub/project#42`, `org/project/repo#42`) or `<KEY>-<n>` (`ENG-42`, `PROJ-42`).
- `--json` prints `{ provider, repo, number, ref, state, stateReason, title, body, labels, milestone, createdAt, updatedAt, comments, blockers }`, each blocker with its `repo`, `number`, `state` and `stateReason`.

## `cedarloom issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json]`

Edits an issue through the configured `IssueProvider` via the plugin's `issue.mts`.

- Refuses owner-only labels (`cl:removal-ok`, `cl:plan-accepted`, `cl:uncapped`, `cl:hooks-ok`, and any `cl:model:`, `cl:effort:` or `cl:vendor:` label), and removing any `cl:risk:` label, with exit 2 unless the guard rule `cedarloom-owner-label` is [off or allows](../plugins/guard.md#change-a-rule), and enforces the guard's GitLab quick-action rules while `features.guard` is on or a [lock](../plugins/guard.md#locked-settings) keeps the guard on.
- With the guard on, a new body on GitHub, Gitea, Forgejo and Linear, which keep the old text, is logged in `watcher.log` with the Done when items it drops. On GitLab, Azure DevOps and Jira a new body needs `autonomy.actions.removals` ([GitHub](../plugins/github.md#removals-need-your-consent)). A new body that drops the [outside line](../plugins/github.md#outside-text) is refused on every tracker.

## `cedarloom issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]`

Creates one issue per draft file (first line the title, rest the body) in the repository of `<ref>` through the configured `IssueProvider` via the plugin's `issue.mts`.

- `--chain` marks each created issue as blocked by the previous one; `--block-parent` marks `<ref>` as blocked by each created issue.
- Refuses owner-only labels in `--label` with exit 2 and validates all draft files before creating any issue.

## `cedarloom issue block <ref> <blocker> [--remove] [--json]`

Adds (or with `--remove`, removes) a blocked-by dependency on `<ref>` pointing to `<blocker>` (another `<ref>`, or a bare issue number in the same repository) through the configured `IssueProvider` via the plugin's `issue.mts`.

- Refuses self-blocking with exit 2.
