# Upkeep runs

The project bot's weekly maintenance and daily reconciliation. Names and [Every run](bot-project.md#every-run) are those of [bot-project.md](bot-project.md); a run about no pull request skips its step 3.

## Maintenance

Weekly, where a maintain bot or its fallback exists:

1. **Answer.** A `maintain` question answered in the local queue (`approval.mjs queue`): `state write <state>/answered.json --add <its key>`; `added: false` skips it. Then `state decide <state> --ids <its finding ids>` with `--approved` all of them for (a), the listed ones for (b), `--hold` for (c); another answer is reported. A private repository: file each approved one as an issue without `startLabel` (behavior-preserving, tests unchanged, normal review), then write its number as its `issue` in `maintain.json`; one without a number is reported, never filed again. Elsewhere list them for the owner. A `backlog` answer, its key added the same way: (a) or (b) runs `node <skill folder>/backlog.mjs close <owner/repo> <state>/backlog-<owner>+<repo>.json --issues <numbers>`, all of the file's for (a); report its closed and skipped lists.
2. **Findings.** A maintain result: one naming a security weakness goes in the report only; the others as one `maintain` question (`approval.mjs file <file> <owner/repo> --queue`): (a) all, (b) those the answer lists, (c) Hold. Its backlog file ([bot-maintain.md](bot-maintain.md) step 3) with proposals: copy it to `<state>/backlog-<owner>+<repo>.json`, the name in lower case, and file one `backlog` question the same way, a line per proposal (`#<issue>`, reason, link), with the same options. Delete its prompt file.
3. **Start.** No open `maintain` or `backlog` question, maintain prompt file or maintenance pull request: one maintain run ([Start](bot-project.md#start)) at the [map's](brief-reference.md#policy-and-model-map) `implement` for `deep`. In a private repository, a maintenance pull request is an open one of `gh pr list -R <owner/repo> --state open --limit 1000 --json number,headRefName,isCrossRepository` with `isCrossRepository` false and a branch `<type>/<issue>-<slug>` whose `<issue>` is in `maintain.json`; the report names it.

## Reconciliation

Daily: [Reconciliation](run-files.md#reconciliation) with `node <skill folder>/reconcile.mjs --project <clone> --repo <owner/repo> --default-branch <default branch> --log <state>/merge-log.md`, plus a report of each event rule of a closed pull request (`ORCA automations list --json`), each UTC day without a catch-up run (no `counts-<day>.json` with `catchUp` above 0) and each prompt file older than `stallMinutes`. It changes nothing.

## Security alerts

Daily, in the reconciliation run, each alert key of `<maintain home>/results/<repo>-security.json` ([bot-security.md](bot-security.md)) whose `repo` is `<owner/repo>`, once: `state write <state>/security.json --add <key>` first; `added: false` skips it. Each `fix` (private repositories only): `gh issue create -R <owner/repo> --title 'Security fix for Dependabot alert <number>' --body-file <file> --label <startLabel>`, the body naming the alert's link, package and version: its build opens the fix pull request. A failed create, and any other alert, goes in the report with its link: an issue would show the weakness. Dismiss nothing.
