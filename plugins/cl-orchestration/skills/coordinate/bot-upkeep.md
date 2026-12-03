# Upkeep runs

The project bot's weekly maintenance and daily reconciliation. Names and [Every run](bot-project.md#every-run) are those of [bot-project.md](bot-project.md); a run about no pull request skips its step 3.

## Maintenance

Weekly per repository, its automation naming `<owner/repo>`, where the repository has bots or a fresh worker; `<maintain file>` is `<state>/maintain-<owner>+<repo>.json` and `<backlog file>` is `<state>/backlog-<owner>+<repo>.json`, both in lower case:

1. **Answer.** A `maintain` question answered in the local queue (`approval.mjs queue`): `state write <state>/answered.json --add <its key>`; `added: false` skips it. Then `state decide <state> <owner/repo> --ids <its finding ids>` with `--approved` all of them for (a), the listed ones for (b), `--hold` for (c); another answer is reported. File each approved one as an issue without `startLabel` (behavior-preserving, tests unchanged, normal review), in a public repository with the title and body the question showed, word for word, then write its number as its `issue` in `<maintain file>`; one without a number is reported, never filed again. A `backlog` answer, its key added the same way: (a) or (b) runs `node <skill folder>/backlog.mjs close <owner/repo> <backlog file> --issues <numbers>`, all of the file's for (a); report its closed and skipped lists.
2. **Findings.** A maintain result: one naming a security weakness goes in the report only; the others as one `maintain` question (`approval.mjs file <file> <owner/repo> --queue`), in a public repository each as the title and body of the issue it would file: (a) all, (b) those the answer lists, (c) Hold. Its backlog file ([bot-maintain.md](bot-maintain.md) step 3) with proposals: copy it to `<backlog file>` and file one `backlog` question the same way, a line per proposal (`#<issue>`, reason, link), with the same options. Delete its prompt file.
3. **Start.** No open `maintain` or `backlog` question or maintenance pull request of the repository, and no maintain prompt file `<owner>+<repo>+maintain-*`: one maintain run ([Start](bot-start.md)) at the [map's](brief-reference.md#policy-and-model-map) `implement` for `deep`. A maintenance pull request is an open one of `gh pr list -R <owner/repo> --state open --limit 1000 --json number,headRefName,isCrossRepository` with `isCrossRepository` false and a branch `<type>/<issue>-<slug>` whose `<issue>` is in `<maintain file>`; the report names it.

## Reconciliation

Daily: [Reconciliation](run-files.md#reconciliation) for each clone of `repositories.json`, with `node <skill folder>/reconcile.mjs --project <clone> --repo <owner/repo> --default-branch <default branch> --log <state>/merge-log.md` of its repository, then once for the project a report of each event rule of a closed pull request (`ORCA automations list --json`), each UTC day without a catch-up run (no `counts-<day>.json` with `catchUp` above 0) and each prompt file older than `stallMinutes`. It changes nothing.

## Security alerts

Daily, in the reconciliation run, per repository of `repositories.json`, each alert key of `<project home>/results/<repo>-security.json` ([bot-security.md](bot-security.md)) whose `repo` is its `<owner/repo>`, once: `state write <state>/security.json --add <key>` first; `added: false` skips it. Each `fix` (private repositories only): `gh issue create -R <owner/repo> --title 'Security fix for Dependabot alert <number>' --body-file <file> --label <startLabel>`, the body naming the alert's link, package and version and ending with the agent line ([Roles](brief-reference.md#roles)): its build opens the fix pull request. A failed create, and any other alert, goes in the report with its link: an issue would show the weakness. Dismiss nothing.
