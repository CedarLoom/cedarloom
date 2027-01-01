# CedarLoom Integration

Load this reference only when CedarLoom is active (`CedarLoom: active` in the session context, `CEDARLOOM_ACTIVE=1`, or `refine.mjs mode --json` reports `"mode": "cedarloom"`). Standalone runs skip every rule below and follow [SKILL.md](../SKILL.md) alone.

## Unified Issue Bridge (`cedarloom issue`)

When CedarLoom is active, use `cedarloom issue` instead of tracker-specific CLIs. It talks to the repository's configured `IssueProvider` (GitHub, GitLab, Gitea, Forgejo, Azure DevOps, Jira, or Linear) and enforces CedarLoom guard rules:

- **View:** `cedarloom issue view <ref> [--json]` reads the ticket, its comments, and its current blockers.
- **Edit (after user approval):** `cedarloom issue edit <ref> [--title <text>] [--body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name>] [--json]`
- **Split an `L` ticket (split mode only, never forced, after user approval):** `cedarloom issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]` creates the split tickets from ready-checked draft files and wires `blocked-by` edges (`--chain` links each split ticket to the previous one; `--block-parent` marks the parent blocked by the split tickets).
- **Blocked-by edges (after user approval):** `cedarloom issue block <ref> <blocker> [--remove] [--json]` adds or removes a `blocked-by` edge (`<blocker>` is `<ref>` or a bare number in the same repository).

## Authoritative Ready Check (`cedarloom ready-check`)

Before asking for approval to write or mark a ticket ready, run CedarLoom's ready check on the draft file:

- `cedarloom ready-check <file>` validates the body with CedarLoom's `text.mjs ready` rules.
- `cedarloom ready-check <file> --red-first` also runs each `Check:` command in a detached worktree of `origin/HEAD` to verify at least one check fails today. Run `--red-first` only when you trust the commands in the draft.

## Marking Ready (`cedarloom ready`)

After approved edits pass `cedarloom ready-check` (and the user approves marking the ticket ready for the watcher), run:

- `cedarloom ready <owner/repo#n>`

It verifies the issue is open without the session label (`labels.session`, `cl:session`) or the needs-human label (`labels.needsHuman`, `cl:needs-human`) in a watched repository where the default trigger `implement` is on, adds the configured ready label (`labels.ready`), and wakes the watcher.

The guard refuses it where `autonomy.actions.ready` asks for the issue's risk class: then give the user the command to run in a terminal.

## Risk Label

`refine.mjs risk-label` takes the label prefix from CedarLoom's config (`labels.risk`) and prints `cedarloom issue edit` commands. Its `--ticket` takes the JSON of `cedarloom issue view <ref> --json`; only a `KEY-n` ticket goes without `--repo-labels`, as Jira and Linear list none here: there the configured name is taken as present. Otherwise follow Risk label in `trackers.md`, before `cedarloom ready`.

## Risk Floors and Away Mode

- **Sensitive paths:** Check `sensitivePaths` in `cedarloom.json` when setting `**Risk:**`. Any touched file at or under a `sensitivePaths` entry raises the risk floor to `critical`.
- **Away mode:** While CedarLoom `away` mode is active and interactive questions are refused, do not prompt interactively or write unapproved edits. Pick the safer reversible defaults, validate the draft with `cedarloom ready-check`, and report the draft with its open questions and recommendations.
