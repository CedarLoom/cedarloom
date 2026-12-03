# Project bot policy, labels, issue template and code owners

The project bot starts and merges nothing in a project without `cedarloom.json` at the root of its default branch. Where the file is absent, propose it as a plan item with these answers (ask, recommending the first value named), and an empty `docs/agents/worker-rules.md` (extra rules for the project bot's workers and build chats) when that is absent too. Both are committed in a shared and in a local setup, and from then on both are the owner's to edit: never propose a change to an existing one.

- `startLabel`: the label that lets the project bot start an issue, `cl:ready-for-agent` unless the user names another; the project bot refuses any other CedarLoom label.
- `merge.allowed`: `false`, the user merges; `true` lets the project bot merge a reviewed pull request. With `true`, `merge.requiredChecks` lists check names that run on pull requests, taken from a recent one (`gh pr checks <n> --json name --jq '.[].name'`), never a job that runs only on pushes to the default branch, and only those the user keeps. With none listed the project bot merges nothing and leaves each pull request ready for the user.
- `closeIssue`: `true`, a worker's pull request closes its issue when merged, by anyone, and the project bot closes one left open; `false` leaves that to the user.
- `trustedAuthors`: none, or the review bots the user names whose comments workers may follow.
- `merge.ownerOnlyPaths`: the trigger paths of each deploy-on-merge workflow the user keeps owner-only ([AGENTS.md and CLAUDE.md](SKILL.md#4-agentsmd-and-claudemd)), left out when there is none. An existing policy file gets no change: name those paths in the report for the owner to add.

Write `{"$schema": "https://cedarloom.github.io/cedarloom/schema/cedarloom.json", "schemaVersion": 3}` with these fields, two-space indented and with a final newline, and leave every other field to its default: `<coordinate skill folder>/policy.md` lists each field and its default.

## Labels

`labels.mjs` below is `node <skill folder>/labels.mjs`, with `<skill folder>` as step 5 of SKILL.md names it; it holds the label set and each label's meaning. `<start>` is the policy's `startLabel` (an existing file's, else the answer above when one was asked). `<owner/repo>` is the repository `git remote get-url origin` names, so a fork's clone never reaches its upstream.

- Read only: `gh label list -R <owner/repo> --limit 1000 --json name | labels.mjs missing --start <start>` prints each missing label with its meaning; each is a plan item.
- Apply: `labels.mjs create <owner/repo> --start <start> <label>...` with the approved labels. Name each command it prints as not created in the report.

## Issue template

Where the repository has no `.github/ISSUE_TEMPLATE` folder and its owner has no default issue templates (`gh api repos/<owner>/.github/contents/.github/ISSUE_TEMPLATE` answers 404), propose [issue-templates/work.md](issue-templates/work.md) as `.github/ISSUE_TEMPLATE/work.md` as a plan item, committed. It labels a new issue `cl:triage`, never `startLabel`: on a public repository anyone can file through it.

## Code owners

Where the repository has no `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`, propose `.github/CODEOWNERS` as a plan item, committed:

1. Copy `<coordinate skill folder>/codeowners.txt` without its `#` lines.
2. Replace `@OWNER` with the owner's user login, never an organization name.
3. Add `/<path> @<login>` for each `merge.ownerOnlyPaths` entry of the policy, without a trailing `/`: the gate takes the entry as a file or a folder.
4. Leave out each entry with a space, `[`, `]` or `?`, and name it in the report: CODEOWNERS cannot take it.

Say in the plan:

- It enforces nothing while the bots and the owner share one GitHub login. That login is author and code owner at once, and GitHub lets no author approve their own pull request. So leave "Require review from Code Owners" off: with it on, every owner-only pull request waits for a bypass.
- Where that review is already required on the default branch, the file binds once committed. Look for a `pull_request` rule with `require_code_owner_review` set to `true` in `gh api --paginate repos/<owner/repo>/rules/branches/<branch>`. Also look for `required_pull_request_reviews.require_code_owner_reviews` set to `true` in `gh api repos/<owner/repo>/branches/<branch>/protection`: a 404 with `Branch not protected` means none, and any other failure means the plan says it could not be read.
- GitHub matches its paths with case, so `Agents.md` or `.Claude/` escape it. The project bot's merge gate catches them.
- It gates the owner-only files once three things hold. The bots run under their own GitHub identity (a GitHub App or a machine user). The owner's login is out of their reach, and their identity can neither bypass nor edit the ruleset. A ruleset on the default branch requires a pull request with these rules on:
  - "Require review from Code Owners";
  - "Dismiss stale pull request approvals when new commits are pushed";
  - "Require approval of the most recent reviewable push".

  Its bypass list holds the repository admin role, which the bots lack: the sole code owner cannot approve their own pull request, so the owner's own changes to these files need it.

  Sources: [about code owners](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners), [available rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#require-a-pull-request-before-merging), [bypass](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository#granting-bypass-permissions-for-your-branch-or-tag-ruleset).

## Review and report

- Review also checks: a new `cedarloom.json` is valid JSON and holds `$schema`, `schemaVersion` 3 and only the fields above, with the values the user approved.
- Report, with a new policy file: once it is on the default branch, `node <coordinate skill folder>/policy.mjs . <owner/repo>` prints the policy the project bot will use.
