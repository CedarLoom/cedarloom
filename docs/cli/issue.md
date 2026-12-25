# cedarloom issue

## `cedarloom issue new <owner/repo> <file>`

Files one issue in the repository from the file: its first line, without a heading's `#`, is the title, and the lines after it are the body.

- The body must pass the plugin's ready check of a spec (`text.mts ready`: a Size of S, M or L, 1 to 6 Done when items (1 to 8 at size L) each with its `Check:` command, within the word cap, no open question; an HTML comment such as the agent marker counts as no text); else the command prints the failures, exits 1 and files nothing.
- The text of a new issue is checked as that of an edited one: on GitLab, which runs quick actions from it, by the guard's quick-action rules while the guard is on ([GitLab](../plugins/github.md#gitlab)). A refused text files nothing.
- It prints the new issue's link, as the issue provider gives it, and adds no label: `cedarloom ready` adds the ready label.

## `cedarloom issue view <ref> [--json]`

Reads an issue, its comments and its blockers through the configured `IssueProvider` (`github`, `linear`, `jira`, `gitlab`, `gitea`, `forgejo` or `azure`) via the plugin's `issue.mts`.

- `<ref>` is `<repo>#<n>` (`owner/repo#42`, `group/sub/project#42`, `org/project/repo#42`) or `<KEY>-<n>` (`ENG-42`, `PROJ-42`).
- `--json` prints `{ provider, repo, number, ref, state, stateReason, title, body, labels, milestone, createdAt, updatedAt, comments, blockers }`.

## `cedarloom issue edit <ref> [options]`

Edits an issue through the configured `IssueProvider` via the plugin's `issue.mts`: `--title <text>`, `--body <text>` or `--body-file <file>`, repeatable `--add-label <name>` and `--remove-label <name>`, and `--milestone <name>` or `--clear-milestone`, with optional `--json`.

- Refuses owner-only labels (`cl:removal-ok`, `cl:plan-accepted`, `cl:uncapped`, and any `cl:model:`, `cl:effort:` or `cl:vendor:` label), and removing any `cl:risk:` label, with exit 2 unless the guard rule `cedarloom-owner-label` is [off or allows](../plugins/guard.md#change-a-rule), and enforces the guard's GitLab quick-action rules while `features.guard` is on or a [lock](../plugins/guard.md#locked-settings) keeps the guard on.
- With the guard on, a new body on GitHub, Gitea, Forgejo and Linear, which keep the old text, is logged in `watcher.log` with the Done when items it drops. On GitLab, Azure DevOps and Jira a new body needs `autonomy.actions.removals` ([GitHub](../plugins/github.md#removals-need-your-consent)).

## `cedarloom issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]`

Creates one issue per draft file (first line the title, rest the body) in the repository of `<ref>` through the configured `IssueProvider` via the plugin's `issue.mts`.

- `--chain` marks each created issue as blocked by the previous one; `--block-parent` marks `<ref>` as blocked by each created issue.
- Refuses owner-only labels in `--label` with exit 2 and validates all draft files before creating any issue.

## `cedarloom issue block <ref> <blocker> [--remove] [--json]`

Adds (or with `--remove`, removes) a blocked-by dependency on `<ref>` pointing to `<blocker>` (another `<ref>`, or a bare issue number in the same repository) through the configured `IssueProvider` via the plugin's `issue.mts`.

- Refuses self-blocking with exit 2.
