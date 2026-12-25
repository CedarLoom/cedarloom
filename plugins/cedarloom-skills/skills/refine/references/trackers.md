# Standalone Tracker Reference

Return to [SKILL.md](../SKILL.md) for the refinement workflow. Run the commands of the ticket's tracker below, with the ticket's number, repository and drafted body file filled in.

Always write drafted bodies to a temporary file outside the repository, validate with `refine.mts ready-check <file>`, and run write commands only after explicit user approval.

## Risk label

Each ticket carries one label for its risk class: `cl:risk:low`, `cl:risk:medium`, `cl:risk:high` or `cl:risk:critical`, or the prefix CedarLoom's config sets.

1. Save the JSON of **View** (a new ticket: view it after creation) and of **Repository labels** to temporary files, and run `refine.mts risk-label <body file> --ticket <view file> --repo-labels <labels file> --issue <ref> --tracker <name>` (the CLI's name; leave it out with CedarLoom active). `<ref>` is `owner/repo#n` or `KEY-n`, for Azure `<org>/<project>#n`. For the preview of a ticket not created yet, leave out `--ticket` and `--issue`.
2. The preview names the label it prints. After approval, write the body, view the ticket again and rerun `risk-label`, since labels may have changed and some writes replace the whole list. Then run each `run:` command as printed (self-hosted: with the host variable below), before any ready label.
3. An older `routine` label counts as `medium` and `elevated` as `high`; `risk-label` replaces it. A higher class replaces the label. A lower one is only proposed: run a `user:` command only when the user asks to lower that ticket's class, after a rerun as in step 2.
4. A refused command (an installed CedarLoom may let a session add only the critical label): stop there, give the user that exact command and each one after it, and go on. Never write the label another way.
5. No label in the repository: the `**Risk:**` line stands alone; say so in one line. Create no label.

## GitHub (`gh`)

- **Self-hosted:** for a ticket on another host, set `GH_HOST=<host>` for every `gh` call.
- **Formats:** `owner/repo#123`, `https://github.com/owner/repo/issues/123`
- **View:** `gh issue view 123 --repo owner/repo --json number,title,body,state,labels,comments,url`
- **Edit:** `gh issue edit 123 --repo owner/repo --body-file <file>`
- **Repository labels:** `gh label list --repo owner/repo --limit 1000 --json name`
- **Split create:** `gh issue create --repo owner/repo --title "<title>" --body-file <file>`
- **Blocked-by edge:** resolve the blocker's numeric ID with `gh api repos/<blocker-repo>/issues/<blocker-n> --jq .id`, then link it with `gh api -X POST repos/owner/repo/issues/123/dependencies/blocked_by -F issue_id=<blocker-id>`.

## GitLab (`glab`)

- **Self-hosted:** for a ticket on another host, set `GITLAB_HOST=<host>` for every `glab` call.
- **Formats:** `group/project#123`, `group/subgroup/project#123`, `https://gitlab.com/group/project/-/issues/123`
- **View:** `glab issue view 123 --repo group/project --comments --output json`
- **Edit:** `glab issue update 123 --repo group/project --description-file <file>`
- **Repository labels:** `glab api "projects/<url-encoded-repo>/labels?search=<label prefix>&per_page=100"` (`glab` creates a label it does not find, so always pass them)
- **Split create:** `glab issue create --repo group/project --title "<title>" --description-file <file>`
- **Blocked-by edge:** `glab api -X POST projects/<url-encoded-repo>/issues/123/links -f target_project_id=<blocker-repo> -f target_issue_iid=<blocker-n> -f link_type=is_blocked_by`

## Gitea (`tea`) and Forgejo (`fj`)

- **Formats:** `https://gitea.com/owner/repo/issues/123`, `https://codeberg.org/owner/repo/issues/123`, or `owner/repo#123` on Gitea or Forgejo
- **Gitea (`tea`):**
  - View: `tea issues 123 --repo owner/repo --comments --output json`
  - Edit / create: `tea issues edit 123 --repo owner/repo --description <text>` / `tea issues create --repo owner/repo --title <title> --description <text>` (pass body text via argv, never shell expansion)
  - Repository labels: `tea labels list --repo owner/repo --limit 50 --output json`, and each further `--page`
- **Forgejo (`fj`):**
  - View: `fj issue view 123 --repo owner/repo`
  - Edit / create: `fj issue edit 123 --repo owner/repo --body-file <file>` / `fj issue create --repo owner/repo --title <title> --body-file <file>`
  - Ticket and repository labels: `fj` prints no JSON, so read `GET /api/v1/repos/<owner>/<repo>/issues/<n>` and `GET /api/v1/repos/<owner>/<repo>/labels?limit=50`
- **Blocked-by edge:** neither `tea` nor `fj` exposes a native dependency subcommand; add dependencies through `POST /api/v1/repos/<owner>/<repo>/issues/<n>/dependencies` or the repository web UI.

## Azure DevOps (`az`)

- **Formats:** `AB#123`, `https://dev.azure.com/<org>/<project>/_workitems/edit/123`, or `<org>/<project>#123` on Azure DevOps
- **View:** `az boards work-item show --id 123 --org https://dev.azure.com/<org> --expand relations --output json`
- **Edit:** `az boards work-item update --id 123 --org https://dev.azure.com/<org> --description <text> --output json`
- **Repository labels:** `az devops invoke --org https://dev.azure.com/<org> --area wit --resource tags --route-parameters project=<project> --api-version 7.1 --output json`
- **Split create:** `az boards work-item create --type Issue --org https://dev.azure.com/<org> --project <project> --title <title> --description <text> --output json` (match the project's work item type)
- **Blocked-by edge:** `az boards work-item relation add --id 123 --relation-type Predecessor --target-id <blocker-id> --org https://dev.azure.com/<org> --output json`

## Jira (`acli`)

- **Formats:** `PROJ-123`, `https://<site>.atlassian.net/browse/PROJ-123`
- **View:** `acli jira workitem view PROJ-123 --fields '*all' --json`
- **Edit:** `acli jira workitem edit --key PROJ-123 --description-file <file>`
- **Repository labels:** Jira lists none; a ticket that carries the label shows it: `acli jira workitem search --jql 'project = PROJ AND labels = "cl:risk:<class>"' --fields labels --limit 1 --json`
- **Split create:** `acli jira workitem create --project PROJ --type Task --summary <title> --description-file <file>`
- **Blocked-by edge:** `acli jira workitem link create --out <BLOCKER-KEY> --in PROJ-123 --type Blocks`

## Linear and Pasted Text

- **Formats:** `https://linear.app/<workspace>/issue/KEY-123`, or raw pasted text.
- Linear has no standard standalone CLI. Read the pasted ticket text directly, run `refine.mts ready-check <file>` on the drafted spec, and output the verified spec, its risk label and `blocked-by` edges for the user to paste into Linear (or use CedarLoom's `cedarloom issue` bridge when CedarLoom is active).
