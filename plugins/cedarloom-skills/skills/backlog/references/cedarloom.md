# CedarLoom Integration

Load this reference only when CedarLoom is active (`CedarLoom: active` in session context, `CEDARLOOM_ACTIVE=1`, or `backlog.mjs mode --json` reports `"mode": "cedarloom"`). Standalone runs skip every rule below and follow [SKILL.md](../SKILL.md) alone.

## Backlog CLI Bridge (`cedarloom backlog`)

When CedarLoom is active, delegate inventory fetching, plan application and autonomous/recurring proposals to the `cedarloom` CLI so CedarLoom uses the repository's configured `IssueProvider` (GitHub, GitLab, Gitea, Forgejo, Azure DevOps, Jira or Linear) and watcher rate-limit policy:

- **Fetch:** `cedarloom backlog fetch <owner/repo> [--state open|closed|all] [--trusted-only]`
  Fetches every issue in scope through the configured `IssueProvider` into `.cedarloom/backlog/inventory.json` (or `inventory.partial.json` if stopped early). Stops without retry on rate limits and exits 1 when incomplete.
- **Preview and apply:** `cedarloom backlog apply --plan <file> [--apply]`
  Previews approved plan actions without writing, or applies them with `--apply` when `.cedarloom/backlog/ledger.json` sets `settings.execution` to `plan-and-apply`. Records results in `.cedarloom/backlog/applied.json`, skips issues changed since planning, and applies `cl:deferred` for `defer` actions.
- **Propose (autonomous or recurring runs):** `cedarloom backlog propose <file> [--dry-run]`
  Autonomous and recurring runs never apply tracker writes directly and create zero tracker issues automatically. Record local proposals unless the task brief says to record none: write `.cedarloom/backlog/proposals.json` (`{ "repo": "owner/name", "proposals": [{ "title", "issues", "why", "impact", "evidence", "removal", "body" }] }`, 1 to 10 items, one per decision card or cluster) and run `cedarloom backlog propose <file>`. It records `proposal.created` events (`origin: "backlog"`, deterministic fingerprint) locally in `$XDG_STATE_HOME/cedarloom/watcher/proposals.jsonl`, skipping fingerprints that are already open, filed or dismissed. Pass `--dry-run` to preview without writing.

## Reviewing Local Proposals (`cedarloom proposals`)

The owner inspects and acts on recorded backlog proposals through the local proposal queue:

- **List:** `cedarloom proposals list [--status open|filed|dismissed|all] [--repo <owner/repo>] [--origin backlog] [--json]`
- **File as an issue:** `cedarloom proposals file <id> [--json]` files an open proposal through the repository's configured `IssueProvider` and appends a `proposal.filed` event.
- **Dismiss:** `cedarloom proposals dismiss <id> [--reason <text>] [--json]` suppresses the proposal's fingerprint across future `cedarloom backlog propose` runs.

## Authoritative Ready Check and Marking Ready

Before planning a ready-label change on a watched repository:

1. Run `cedarloom ready-check <body-file>` (or `cedarloom ready-check <body-file> --red-first` when the `Check:` commands in the draft are trusted, to confirm at least one check fails on `origin/HEAD`).
2. Run the spec check with a read-only subagent on CedarLoom's `standard` grade and validate its JSON reply with `bl spec <reply file>`.
3. After approved edits pass both checks and the user approves marking the issue ready, add the configured ready label (`labels.ready`, `cl:ready-for-agent` by default) with `cedarloom ready <owner/repo#n>` (or an approved `labels` action after the body edit completes). The guard refuses both where `autonomy.actions.ready` asks for the issue's risk class: then leave the ready label out of the plan and give the user `cedarloom ready <owner/repo#n>` to run in a terminal.

## CedarLoom Conventions, Risk Floors and Away Mode

- **Plan issue exclusions:** Leave automated plan issues labelled `cl:from-backlog`, `cl:from-maintain` or `cl:from-improve` out of backlog scope.
- **Deferral label:** `defer` actions use `cl:deferred` (created by `cedarloom setup`), which the CedarLoom question queue skips. If an issue carries `labels.ready`, pair `defer` with a `labels` action removing it.
- **Risk label:** `bl risk-label` takes the prefix from CedarLoom's config and prints `cedarloom issue edit` commands; `--ticket` takes the JSON of `cedarloom issue view <ref> --json`. Only a `KEY-n` ticket goes without `--repo-labels`, as Jira and Linear list none here: there the configured name is taken as present. An issue filed from a proposal gets its label the same way.
- **Sensitive paths:** Check `sensitivePaths` in `cedarloom.json` when assigning `**Risk:**`. Any touched file at or under a `sensitivePaths` entry raises the risk floor to `critical`.
- **Away mode:** While CedarLoom `away` mode is active and interactive questions are refused, ask no interactive questions and apply no tracker writes. Record local proposals via `cedarloom backlog propose`, unless the task brief says to record none, or leave the plan unapproved and report pending decisions.
