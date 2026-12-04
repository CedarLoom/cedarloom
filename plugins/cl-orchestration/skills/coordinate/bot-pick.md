# Project bot pick and start

The rules of the Pick and Start steps of [bot-project.md](bot-project.md), with its names.

## Auto-start

With `issues.autoStart`, the precheck prints `<path>: <owner/repo>#<n> auto-start <hash> <day>` for each issue you may label, at most `autoStarts` ([state.mjs](state.mjs)) a UTC day per project. Label no other issue. It lists no issue with the agent line ([Roles](brief-reference.md#roles)) and no goal card, which its `Triage:` line excludes ([bot-planner.md](bot-planner.md)).

1. **Decide** from its thread file (`issues` in [spec-template.md](spec-template.md)): label only an issue whose result you can state as a check, whose risk class ([Risk class](decisions.md#risk-class)) is at most `issues.autoStart`, that is not deep and whose thread holds no outcome ([Pick](#pick)). Decline the others.
2. **Label.** `state write <state>/auto-start.json --add '<owner/repo>#<n> <hash> labeled <day>'` with the line's `<hash>` and `<day>`; `added: false` skips it. Then `gh issue comment <n> -R <owner/repo> --body-file <run folder file>`: `Auto-start: <class>. Check: <one line>. Text: sha256 <hash>.` and the agent line. Then `gh issue edit <n> -R <owner/repo> --add-label <startLabel>`. Report a failure.
3. **Decline.** A labeled issue first loses `startLabel` (`--remove-label`); a failure is reported and ends the step. Then add `'<owner/repo>#<n> <hash> declined <day>'` the same way. The precheck lists it again once its title or body changes.

## Pick

- Before the run's first start in a repository, run the visibility check of [Where it goes](approvals.md#where-it-goes) on it and give its warning when it is public.
- The pickable issues are the `<owner/repo>#<n>` the precheck prints, one queue across the project's repositories (its head says what counts), never your own listing. An `auto-start` line names none. Report an issue in a `several projects:` line for the owner: it starts nowhere. Report each `issues-off:` line as a warning: that repository has no pickable issue.
- For each start, take up to `issuesPerWorker` of its numbers with no start or outcome yet in this run, in [pick order](policy.md#pick-order). Take one only where any of them is a research issue whose map `research` task is on `fable` ([Rules](SOUL.md#rules)), or the project runs automatic. They are one run's batch ([Batches](spec-template.md#batches)), all of one repository.
- Read the issue's thread file (`issues` in [spec-template.md](spec-template.md)) and milestone before its spec, never its raw comments: one that defers, supersedes, rejects or delivers the work is an outcome: report the issue for the owner and start nothing.
- An issue whose result you cannot state as a check from its text is an outcome too: report it for the owner and start nothing. One that is clear without naming a test starts.
- Estimate each issue's depth and decide its risk class ([Risk class](decisions.md#risk-class)). One that is deep or critical is held there, takes no slot, and is skipped while its `design` approval is open ([approvals.md](approvals.md)).
- An issue is built once: a plan run does not count, a failed build retries once ([Outcomes](outcomes.md)), and a verified no-change issue that stays open without `closeIssue` is not picked again.

## Start

- **Branch.** Use an issue's branch in a command only when it is a plain name, as the `BRANCH` pattern of [merge-checks.mjs](merge-checks.mjs) requires: letters, digits, `.`, `_`, `/` and `-`, no `-` at the start, no `..`, not `HEAD`. Any other name starts nothing: report the issue for the owner.
- **Branch check.** Before each start, check each issue's branch: `git -C <clone> ls-remote --heads origin <branch>`, `git -C <clone> worktree list` and `gh pr list -R <owner/repo> --head <branch> --state open --json number,isCrossRepository`. A row with `isCrossRepository` true does not count: any fork can open one under that name. Where the branch or an open pull request for it exists, the spec's Branch line takes its existing-branch form ([spec-template.md](spec-template.md)).
- **Spec.** Render each spec with `spec.mjs` from a fields file written new for it ([spec-template.md](spec-template.md)), never from the previous one: a copy carries that issue's details into the next.
- **`cl:in-progress`.** Right before a start, put `cl:in-progress` on each issue of its batch (`gh issue edit <number> -R <owner/repo> --add-label cl:in-progress`): an issue is never started twice. Where that edit fails, start nothing for the issue and report it for the owner. When the run's result is in, or the run was released ([Clean up](orca-clean-up.md)), take the label off each issue of its batch that has no PR, also where another issue of the batch has one ([Batches](spec-template.md#batches)); an issue with a PR loses it once that PR is merged or closed unmerged. A BLOCKED issue, with a PR or without, gets `cl:needs-human` (`--add-label cl:needs-human`, in the edit that takes its label off where there is one), so the precheck holds it until the owner clears the block; where that edit fails, keep `cl:in-progress` on it and report it for the owner.
- **A fresh worker on a branch that exists** is a new start with `--spec-file`, its spec's Branch line chosen by the worktree:
  - In the worktree that holds the work, the gate form: a retry after a stop, an exit or a loss of a worker that took its task, a Failed retry, a Needs replan spec, the successor of a worker on `fable`. The earlier worker's last output or handoff goes under `Shared context:`. A worktree that does not have the branch checked out yet keeps the original line.
  - In a new worktree, the existing-branch form: no worktree left (`worker_workspace_gone`, or Workspace Cleanup removed it), a branch no run of this bot started.
