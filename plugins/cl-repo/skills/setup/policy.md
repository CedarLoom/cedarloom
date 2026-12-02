# Project bot policy, labels and issue template

The project bot starts and merges nothing in a project without `cedarloom.json` at the root of its default branch. Where the file is absent, propose it as a plan item with a [preset](#presets) and these answers (ask, recommending the first value named), and an empty `docs/agents/worker-rules.md` (extra rules for the project bot's workers and build chats) when that is absent too. Both are committed in a shared and in a local setup, and from then on both are the owner's to edit: setup proposes no change to an existing `worker-rules.md`, and to an existing `cedarloom.json` only a preset as a pull request ([Re-run](#re-run)).

- `startLabel`: the label that lets the project bot start an issue, `cl:ready-for-agent` unless the user names another; the project bot refuses any other CedarLoom label.
- `closeIssue`: `true`, a worker's pull request closes its issue when merged, by anyone, and the project bot closes one left open; `false` leaves that to the user.
- `trustedAuthors`: none, or the review bots the user names whose comments workers may follow.
- `merge.ownerOnlyPaths`: the trigger paths of each deploy-on-merge workflow the user keeps owner-only ([AGENTS.md and CLAUDE.md](SKILL.md#4-agentsmd-and-claudemd)), left out when there is none. An existing file gets them only through a [Re-run](#re-run) pull request; without one, name them in the report for the owner to add.

Write `{"$schema": "https://cedarloom.github.io/cedarloom/schema/cedarloom.json", "schemaVersion": 3}` with these fields and the preset's, two-space indented and with a final newline, and leave every other field to its default: `<coordinate skill folder>/policy.md` lists each field and its default. `<project>` is the project's name as `<coordinate skill folder>/setup-bots.md` defines it, the one step 6 settles, else the repository's name.

## Presets

Ask which preset the project takes, recommending Careful, and show this table. An empty cell writes no field, which keeps its default.

| | Careful | Balanced | Hands-off |
|---|---|---|---|
| Lands without the owner | nothing | routine changes | routine and elevated changes |
| `merge.allowed` | | `true` | `true` |
| `merge.autoMergeMax` | | `"routine"` | `"elevated"` |
| `merge.requiredChecks`, `review.reviewer` | | asked | asked |
| `mode` | | | `"automatic"` |
| `review.sensitiveDepth` | `"xhigh"` | | |
| `host.json` text ([Worker limits](#worker-limits)) | `{"projects": {"<project>": {"maxWorkers": 1}}}` | | |

Show with it, as fixed lines: releases and tags are always the owner's, and so are critical changes and pull requests that touch an owner-only path, in every preset; questions for the owner reach them as `<coordinate skill folder>/approvals.md` says, with no setting.

- A preset that merges needs both asked fields; without either, the user names it or takes Careful, as a file that allows merging but has no login or no check merges nothing.
  - `review.reviewer`: the gh login the project bot runs under (`<coordinate skill folder>/policy.md`), with no default.
  - `merge.requiredChecks`: check names that run on pull requests, taken from a recent one (`gh pr checks <n> --json name --jq '.[].name'`), never a job that runs only on pushes to the default branch, and only those the user keeps.
- Hands-off: automatic mode is safe only where the bots run in an isolated environment, a dedicated machine or VM you can restore, or a dev container, with tokens scoped to the work (`<coordinate skill folder>/modes.md`). Ask whether they do; on no, recommend Balanced.
- `minPlugin`: `"0.5.0"` where the file sets `review.reviewer`, `mode`, `merge.autoMergeMax` or `models`, the first plugin version whose `review.reviewer` is the login the project bot approves its own pull requests under.
- Model roles: ask whether to change them, recommending CedarLoom's defaults. A change goes into the report as a `models` block for the user file `${XDG_CONFIG_HOME:-$HOME/.config}/cedarloom/cedarloom.json`, merged into one that exists (it holds only `$schema` and `models`), for the user to write: it applies to every project on that machine. Into this `cedarloom.json`, as one value for every contributor, only when the user asks; a project's `models` wins over the user file. `implement` and `fix` take only `opus`.

## Worker limits

The machine sets them in `$HOME/.cedarloom-host-limit/host.json` (the coordinate skill's Host limit section), which setup never writes; `cedarloom.json` holds none. In Report, on the machine the bots run on, run `node <coordinate skill folder>/precheck.mjs --host-limit "$HOME/.cedarloom-host-limit" --working 0 --running 0 --project <project> --issue <owner/repo>#1 --disk-floor <cleanup.diskFloorGB, 20 without it>`. It creates that folder, the bots' host lock folder, and saves its memory and usage samples there; it starts nothing. Quote its `host:` line, whose `limit <n>` is the measured limit of the machine now, or its error line when it exits 2. Then give the preset's `host.json` text, merged into a `host.json` that exists, for the user to write; the plan shows that text too.

## Re-run

Where `cedarloom.json` exists, ask whether to move it to a preset, recommending to keep it as it is. A chosen preset's change is one plan item, against the file on the default branch:
- the preset's values set; `merge.allowed`, `merge.autoMergeMax` and `mode` removed where its column is empty; `review.sensitiveDepth` set for Careful, else kept;
- for a merging preset, the asked fields keep the file's values, shown for the user to confirm (`review.reviewer` named a separate reviewer bot before plugin 0.5.0), and are asked when missing or empty; `minPlugin` raised as [Presets](#presets) says, never lowered or removed;
- `review.soloOwner`, `workersPerProject` and `hostWorkerLimit`, which the reader ignores, removed; the `merge.ownerOnlyPaths` answer above added, never one removed; every other field kept.

Read only: `gh pr list -R <owner/repo> --head chore/agent-policy --state open` and `git ls-remote --heads origin chore/agent-policy`. With an open pull request, or no change, propose nothing and name it in the report. A branch without one: its deletion (`git push origin --delete chore/agent-policy`) is a destructive plan item before the change.

Apply, never on the default branch: in a new temporary folder `<clone>`, `gh repo clone <owner/repo> <clone> --no-upstream`, `git -C <clone> switch -c chore/agent-policy`, write the file there, `git -C <clone> add cedarloom.json`, `git -C <clone> commit -m "chore: move cedarloom.json to the <preset> preset"`, `git -C <clone> push origin chore/agent-policy` and `gh pr create -R <owner/repo> --head chore/agent-policy` with a title like the commit's and a body listing each changed field; the owner merges it. Remove `<clone>` after [Review](SKILL.md#8-review).

A session that cannot run these where the bots run, or push (inside a container without the host's credentials), gives the user the commands of Worker limits and Apply instead.

## Labels

`labels.mjs` below is `node <skill folder>/labels.mjs`, with `<skill folder>` as step 5 of SKILL.md names it; it holds the label set and each label's meaning. `<start>` is the policy's `startLabel` (an existing file's, else the answer above when one was asked). `<owner/repo>` is the repository `git remote get-url origin` names, so a fork's clone never reaches its upstream.

- Read only: `gh label list -R <owner/repo> --limit 1000 --json name | labels.mjs missing --start <start>` prints each missing label with its meaning; each is a plan item.
- Apply: `labels.mjs create <owner/repo> --start <start> <label>...` with the approved labels. Name each command it prints as not created in the report.

## Issue template

Where the repository has no `.github/ISSUE_TEMPLATE` folder and its owner has no default issue templates (`gh api repos/<owner>/.github/contents/.github/ISSUE_TEMPLATE` answers 404), propose [issue-templates/work.md](issue-templates/work.md) as `.github/ISSUE_TEMPLATE/work.md` as a plan item, committed. It labels a new issue `cl:triage`, never `startLabel`: on a public repository anyone can file through it.

## Review and report

- Review also checks a new `cedarloom.json`, or a re-run's (`gh pr diff <n>`, fixes pushed to its branch): valid JSON with `$schema` and `schemaVersion` 3; the preset table's fields exactly the chosen column in a new file, and in a re-run's the changes [Re-run](#re-run) lists and no other; `merge.allowed` only with `review.reviewer` and a required check; `minPlugin` as [Presets](#presets) says; no `review.soloOwner`, `workersPerProject`, `hostWorkerLimit`, and `models` only where the user asked for it there; the other fields the user's approved answers. No `host.json` or user file written, and no commit on the default branch.
- Report: the preset; the `host:` line and the `host.json` text; the user file's `models` text, if any; a re-run's pull request. Where the installed cl-orchestration is older than a written `minPlugin`, its project bot refuses the policy until updated. With a new policy file: once it is on the default branch, `node <coordinate skill folder>/policy.mjs . <owner/repo>` prints the policy the project bot will use.
