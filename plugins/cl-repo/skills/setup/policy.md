# Project bot policy, labels, issue template and code owners

Contents: [Presets](#presets), [Custom](#custom), [Worker limits](#worker-limits), [Re-run](#re-run), [Labels](#labels), [Issue template](#issue-template), [Code owners](#code-owners), [Review and report](#review-and-report).

The project bot starts and merges nothing in a project without `cedarloom.json` at the root of its default branch. Read only reads it from origin with `gh api repos/<owner/repo>/contents/cedarloom.json -H "Accept: application/vnd.github.raw+json"` (`<owner/repo>` as in [Labels](#labels)), never from the working tree: that read decides whether the file exists, an existing file's values and every diff against it. An HTTP 404 means absent only once `gh api repos/<owner/repo>` succeeds; any other failure of either read stops step 5, and the plan names it. A `cedarloom.json` only in the working tree counts as absent: the new file's plan item changes it in place as [Re-run](#re-run)'s items change origin's file. The policy as the plan leaves it is the new or changed file, else origin's.

Where the file is absent, propose it as a plan item with a [preset](#presets) and these answers (ask, recommending the first value named), and an empty `docs/agents/worker-rules.md` (extra rules for the project bot's workers and build chats) when that is absent too. Both are committed in a shared and in a local setup, and from then on both are the owner's to edit: setup proposes no change to an existing `worker-rules.md`, and to an existing `cedarloom.json` only a preset or Custom's answers as a pull request ([Re-run](#re-run)).

- `startLabel`: the label that lets the project bot start an issue, `cl:ready-for-agent` unless the user names another; the project bot refuses any other CedarLoom label.
- `closeIssue`: `true`, a worker's pull request closes its issue when merged, by anyone, and the project bot closes one left open; `false` leaves that to the user.
- `trustedAuthors`: none, or the review bots the user names whose comments workers may follow.
- `merge.ownerOnlyPaths`: the trigger paths of each deploy-on-merge workflow the user keeps owner-only ([AGENTS.md and CLAUDE.md](SKILL.md#4-agentsmd-and-claudemd)), left out when there is none. An existing file gets them only through a [Re-run](#re-run) pull request; without one, name them in the report for the owner to add.

Write `{"$schema": "https://cedarloom.github.io/cedarloom/schema/cedarloom.json", "schemaVersion": 3}` with these fields and the preset's or Custom's, two-space indented and with a final newline, and leave every other field to its default: `<coordinate skill folder>/policy.md` lists each field and its default. `<project>` is the project's name as `<coordinate skill folder>/setup-bots.md` defines it, the one step 6 settles, else the repository's name; there the plan says to rename that `host.json` `projects` key if a later bot setup names the project otherwise.

## Presets

Ask which preset the project takes, one of this table's or [Custom](#custom), recommending Careful, and show the table. An empty cell writes no field, which keeps its default.

| | Careful | Balanced | Hands-off |
|---|---|---|---|
| Lands without the owner | nothing | routine changes | routine and elevated changes |
| `merge.allowed` | | `true` | `true` |
| `merge.autoMergeMax` | | `"routine"` | `"elevated"` |
| `merge.requiredChecks`, `review.reviewer` | | asked | asked |
| `mode` | | | `"automatic"` |
| `review.sensitiveDepth` | `"xhigh"` | | |
| `host.json` text ([Worker limits](#worker-limits)) | `{"projects": {"<project>": {"maxWorkers": 1}}}` | | |

Show with it, as fixed lines: critical changes and pull requests that touch an owner-only path are the owner's in every preset, and so are releases and tags, except where a kept workflow publishes or tags on a push to the default branch (a release tool other than release-please kept under [release.md](release.md), or a deploy kept as part of a normal merge under [Deploy on merge](SKILL.md#4-agentsmd-and-claudemd)): there the plan names each such workflow and recommends Careful. Questions for the owner reach them as `<coordinate skill folder>/approvals.md` says, with no setting.

Every file setup writes, from a preset or Custom, takes these rules and questions:
- A file that sets `merge.allowed: true` needs both asked fields and `merge.autoMergeMax`, always written. Any other new file holds no `merge.autoMergeMax`; an existing file's is named for removal as its own plan item, which the user may decline. Until the user has named both, never as a placeholder, the proposed file does not turn merging on: a preset choice takes Careful, and the plan says so and which answer is missing; Custom leaves `merge.allowed` out. A file that allows merging but has no login or no check merges nothing.
  - `review.reviewer`: the gh login the project bot runs under (`<coordinate skill folder>/policy.md`), with no default.
  - `merge.requiredChecks`: check names that run on pull requests, taken from a recent one (`gh pr checks <n> --json name --jq '.[].name'`), never a job that runs only on pushes to the default branch, and only those the user keeps.
- A file with `mode: "automatic"`: automatic mode is safe only where the bots run in an isolated environment, a dedicated machine or VM you can restore, or a dev container, with tokens scoped to the work (`<coordinate skill folder>/modes.md`). Ask whether they do; on no, recommend Balanced for a preset choice, `supervised` in Custom.
- `merge.ownerOnlyPaths`: an existing file's entries and the answer above, never one removed.
- `minPlugin`: `"0.5.0"` where the file sets a field the `minPlugin` row of `<coordinate skill folder>/policy.md` names, the first plugin version whose `review.reviewer` is the login the project bot approves its own pull requests under; never lowered or removed.
- Model roles: ask whether to change them, recommending CedarLoom's defaults. A change goes into the report as a `models` block for the user file `${XDG_CONFIG_HOME:-$HOME/.config}/cedarloom/cedarloom.json`, merged into one that exists (it holds only `$schema` and `models`), for the user to write: it applies to every project on that machine. Into this `cedarloom.json`, as one value for every contributor, only when the user asks; a project's `models` wins over the user file. `implement` and `fix` take only `opus`.

## Custom

Custom asks the policy fields one by one from start values: a preset's column (recommended Careful) or, on a [Re-run](#re-run), the file on the default branch. Take the fields from the properties of `<coordinate skill folder>/cedarloom.schema.json`, each nested object's fields one by one and `models` as one field, in five groups by key:
- start: `startLabel`, `trustedAuthors`, `mode`;
- review: `review.*`, `riskyPaths`;
- merge: `merge.*`, `deleteMergedBranch`;
- issues: `issues.*`, `issuesPerWorker`, `closeIssue`;
- others: every other field.

Each group first offers to keep its start values whole; else it asks each field in one short question: what it does and its default, from its row in `<coordinate skill folder>/policy.md`, and the options its schema allows with their effect, recommending the start value (`"routine"` for `merge.autoMergeMax` where merging is newly turned on). A field with its own question above (`startLabel`, `closeIssue`, `trustedAuthors`, `review.reviewer`, `merge.requiredChecks`, these two once `merge.allowed` is true, by answer or by a kept start value) is asked there, once, and its answer is its start value; on a re-run, where the questions of a new file do not run, the first three are asked in their groups. `merge.ownerOnlyPaths` asks in the merge group only for further literal folders or files to add, never globs or one to remove. `models` is asked by Model roles; an existing file's `models` stays unless the user changes it. Not asked: `$schema`, `schemaVersion`, `minPlugin` and `//` keys, which stay, and keys the schema marks `deprecated`, which are removed.

Each field takes its answer, else its start value, and is written where that differs from its default or the existing file holds it, under the rules above. Show with the file its "Lands without the owner" line, worked out from `merge.allowed` and `merge.autoMergeMax` (absent: `"elevated"`) as the table's, and the start preset's `host.json` text (none from an existing file). On a re-run, `review.reviewer` and `merge.requiredChecks` are confirmed or replaced as Re-run says even when their group is kept, and the plan shows the whole resulting file and its diff against the existing one.

## Worker limits

The machine sets them in `$HOME/.cedarloom-host-limit/host.json` (its settings: `parseHost` in `<coordinate skill folder>/host-capacity.mts`), which setup never writes; `cedarloom.json` holds none. The plan shows the preset's `host.json` text, merged into a `host.json` that exists, for the user to write; a move away from Careful names its `maxWorkers` cap for removal. Where step 6 sets up bots, measuring the limit is a plan item of Apply, before any bot starts, on the machine the bots run on: `node <coordinate skill folder>/precheck.mjs --host-limit "$HOME/.cedarloom-host-limit" --orca <absolute orca path> --running 0 --project <project> --issue <owner/repo>#1 --disk-floor <cleanup.diskFloorGB, 20 without it>`. It creates that folder, the bots' host lock folder, and saves its memory and usage samples there; it starts nothing. The report quotes its `host:` line, which names what bounds its `limit <n>`, or its error line when it exits 2. Where workers already run on the machine, skip the measure and say so in the report.

## Re-run

Where `cedarloom.json` exists, first run, read only: `gh pr list -R <owner/repo> --head chore/agent-policy --state open --limit 1000 --json number,url,isCrossRepository` and `git ls-remote origin refs/heads/chore/agent-policy`, where only an output line whose ref is exactly `refs/heads/chore/agent-policy` is the branch. A row with `isCrossRepository` true is not setup's: anyone can open a fork pull request under that branch name, so name it in the report as not the owner's policy change. With a row of this repository, propose nothing, ask no preset question, and name it in the report.

Then check origin's file, read from standard input, with the `node -e` script of [Review](#review-and-report): `gh api repos/<owner/repo>/contents/cedarloom.json -H "Accept: application/vnd.github.raw+json" | node -e '<script>' /dev/stdin <coordinate skill folder>/policy.mjs`. With no JSON line printed, or any entry in `errors` but a lone `minPlugin` error naming this plugin's version, propose nothing, ask no preset question, and name each error in the report as the owner's to fix.

Otherwise ask whether to move the file to a preset as [Presets](#presets) asks, recommending to keep it as it is. A chosen preset's change is one plan item, against the file on the default branch; with Custom, its answers take the place of the first two items:
- the preset's values set; `merge.allowed` and `mode` removed where its column is empty, `merge.autoMergeMax` as [Presets](#presets) says; `review.sensitiveDepth` set for Careful, and for another preset a `"xhigh"` one named for removal as its own plan item, which the user may decline;
- for a merging preset, the asked fields keep the file's values, which the user confirms or replaces (`review.reviewer` must be the project bot's login), and are asked when missing or empty; `minPlugin` raised as [Presets](#presets) says, never lowered or removed;
- `review.soloOwner`, `workersPerProject`, `hostWorkerLimit` and `issues.repository`, which the reader ignores, removed; `$schema` and `schemaVersion` added where missing; the `merge.ownerOnlyPaths` answer above added, never one removed; every other field kept.

With no change, propose nothing and name it in the report. The branch without a row of this repository: the change's plan item deletes it first (`git push origin --delete chore/agent-policy`), marked destructive; declined, the change is dropped, never pushed with force.

Apply, never on the default branch: in a new temporary folder `<policy clone>`, `gh repo clone <owner/repo> <policy clone> --no-upstream`, `git -C <policy clone> switch -c chore/agent-policy`, make the planned change to the file there, `git -C <policy clone> add cedarloom.json`, `git -C <policy clone> commit -m "<subject>"`, `git -C <policy clone> push origin chore/agent-policy` and `gh pr create -R <owner/repo> --head chore/agent-policy` with `<subject>` as title and a body listing each changed field; the owner merges it. `<subject>` says "move cedarloom.json to the <preset> preset" (Custom: "change cedarloom.json to custom settings") in the project's convention for commit subjects ([step 4](SKILL.md#4-agentsmd-and-claudemd)), typed `chore` under Conventional Commits. Remove `<policy clone>` after [Review](SKILL.md#8-review).

A session that cannot run these where the bots run, or push (inside a container without the host's credentials), gives the user the commands of Worker limits and Apply instead.

## Labels

`labels.mjs` below is `node <skill folder>/labels.mjs`, with `<skill folder>` as step 5 of SKILL.md names it; it holds the label set and each label's meaning. `<start>` is the `startLabel` of the policy as the plan leaves it. `<owner/repo>` is the repository `git remote get-url origin` names, so a fork's clone never reaches its upstream.

- Read only: `gh label list -R <owner/repo> --limit 1000 --json name | labels.mjs missing --start <start>` prints each missing label with its meaning; each is a plan item.
- Apply: `labels.mjs create <owner/repo> --start <start> <label>...` with the approved labels. Name each command it prints as not created in the report.

## Issue template

Where the repository has no `.github/ISSUE_TEMPLATE` folder and its owner has no default issue templates (`gh api repos/<owner>/.github/contents/.github/ISSUE_TEMPLATE` answers 404), propose [issue-templates/work.md](issue-templates/work.md) as `.github/ISSUE_TEMPLATE/work.md` as a plan item, committed. It labels a new issue `cl:triage`, never `startLabel`: on a public repository anyone can file through it.

## Code owners

Where the repository has no `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS`, propose `.github/CODEOWNERS` as a plan item, committed:

1. Copy `<coordinate skill folder>/codeowners.txt` without its `#` lines.
2. Replace `@OWNER` with the owner's user login, never an organization name.
3. Add `/<path> @<login>` for each `merge.ownerOnlyPaths` entry of the policy as the plan leaves it, without a trailing `/`: the gate takes the entry as a file or a folder.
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

- Review also checks a new `cedarloom.json`, or a re-run's (`gh pr diff <n>`, fixes pushed to its branch). `node -e 'import(require("node:url").pathToFileURL(process.argv[2]).href).then(({ effective }) => { let doc; try { doc = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); } catch {} const { errors, warnings } = doc === undefined ? { errors: [{ rule: "bad-json", path: "", message: "is not valid JSON" }], warnings: [] } : effective(doc); console.log(JSON.stringify({ errors, warnings })); process.exitCode = errors.length || warnings.length ? 1 : 0; });' <file> <coordinate skill folder>/policy.mjs`, `<file>` the new file or `<policy clone>/cedarloom.json`, exits 0. A lone `minPlugin` error naming this plugin's version goes to the report; `minPlugin` is never lowered. Beyond it: `$schema` and `schemaVersion` 3; the preset table's fields exactly the chosen column in a new file (Custom: its approved answers), and in a re-run's the changes [Re-run](#re-run) lists and no other; `merge.allowed: true` only with `review.reviewer`, a required check and `merge.autoMergeMax`; `minPlugin` as [Presets](#presets) says; new or changed `models` only where the user asked. No `host.json` or user file written, and the re-run's change only on its pull request's branch.
- Report: the preset, or Custom with its start values; the `host:` line, where measured, and the `host.json` text; the user file's `models` text, if any; a re-run's pull request. Where the installed cl-orchestration is older than a written `minPlugin`, its project bot refuses the policy until updated. With a new policy file: once it is on the default branch, `node <coordinate skill folder>/policy.mjs . <owner/repo>` prints the policy the project bot will use.
