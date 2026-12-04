# Project bot run

The pick sweep and pull request event runs. [SOUL.md](SOUL.md) holds first. `<state>` is `<bot home>/state/`, `<clone>` the bot's checkout of the item's repository, `<key>` its lower-case `<owner>+<repo>+<n>`, `<skill folder>` this folder, `ORCA` as [orca.md](orca.md) says, `state` is `node <skill folder>/state.mjs` (its head lists files and answers). Other files' named steps apply as changed below.

## Every run

1. **Run folder.** Run id: the UTC start `YYYYMMDDTHHMMSSZ`, `-`, `openssl rand -hex 3`. `mkdir` without `-p` `<bot home>/.cedarloom/runs/<run id>/` (an existing one takes a new id) for the run's files; delete it at the end but for files a report names.
2. **Count.** `state count <state>`, `--pr <owner/repo>#<n>` for a run about a pull request. Exit 1 ends the run: report `limit`, a `prRuns` cap only where `report` is true, never in an approval issue. Right before each start of a worker, a builder chat or a re-check or maintain run, `state count <state> --worker`: exit 1 starts none. Exit 2 stops the run: report it.
3. **State.** With `--pr`: `state read <state>/pr-<key>.json`; exit 1: rebuild it as [SOUL.md](SOUL.md) says. End when `handled` names the event's head with an action that answers it (`fix` a red head or conflict, `report` a red head whose failed runs `reported` lists; `merge`, `trial` or `update` a green one; `skip` any), or the pull request is `held`: [catch-up](bot-catch-up.md#the-run) condition 3 takes the owner's answer.
4. **Write** each decision right after it: its fields to a file, `pr-<key>.json`'s with the `version` its last `state read` or `state write` printed, then `state write <state file> <fields file>`. Exit 1: another run wrote it since; read and decide again. Reports go to `chat`.

A decision for the owner names its source (file and line) where it acts; `(owner)` marks only the answer `approval.mjs answer` reads.

## Pick

Report each file the precheck names on stderr. A prompt file whose result file holds text is that run's report ([bot-reports.md](bot-reports.md)); one past `stallMinutes` without it is stalled: report and delete it, unless its issue carries `cl:in-progress`, which stays for the owner. Then rerun the precheck and pick from the issues it prints by [Pick](bot-pick.md#pick), three starts at most, with specs from [spec-template.md](spec-template.md). A deep issue, or one that leaves its approach open, first gets a plan run unless a plan run's report or an answered `design` approval holds its plan, which that Pick's `design` approval carries.

Each automatic worker starts after checks 2 to 4 of [Automatic start](automatic-start.md) and a passed probe of the UTC day (`<state>/probe-<day>.json`); without one the project runs supervised that day where [orca.md](orca.md#fallback-to-supervised) offers it, else starts nothing.

## Start

Each start as [bot-start.md](bot-start.md) says.

## Pull request events

- **Re-check handoff**, naming `<owner/repo>#<n>`, the reviewed head and the result file: steps 1 to 4 of Every run with `--pr`, then the report of the `runs` entry with that result file as [bot-reports.md](bot-reports.md) says. A result file that no entry names starts nothing.
- **Green head, not reviewed.** `mkdir <state>/claim-<key>-<head>`; an existing folder younger than `stallMinutes` ends the run. An older one: catch-up condition 7 where a reviewer entry for that head has no `result`, else `rmdir` it and claim again. Then the claim comment and: a critical head gets a [Re-check](review.md#re-check) unless `runs` already has one for that head that was not `void` ([bot-reports.md](bot-reports.md)); a report whose record names `<head>`, as a commit or as the tree of a staged pass, goes to [Approval](review.md#approval); with no record, a review-only fix run; a record that does not clear the head, `held`.
- **Red head or conflict** that `handled` does not answer (step 3): on `ci_failed`, `gh pr checks <n> -R <owner/repo> --json state` without `FAILURE`, `TIMED_OUT`, `STARTUP_FAILURE` or `ERROR` starts nothing. A conflict gets one fix run. A red head is first sorted as [red-runs.md](red-runs.md) says: a real one gets one fix run, a flaky one its rerun and nothing in `handled`, an infrastructure one its report. Record `handled` `{ head, action }`: `fix` for a fix run; `report` for a report, with `reported` listing `<run id>/<attempt>` of each red run.
- **Green accepted head** ([Ready](merge.md#ready), the review read only at `reviewUrl`): Ready, then Merge. Verdict `update`: `gh pr update-branch <n> -R <owner/repo>`, record `updatedAt` and `handled` `{ head, action: "update" }`, end.
- **Declined by rule:** a run that leaves an event's head alone by a rule of these files records `handled` `{ head, action: "skip", reason }`, `reason` naming the rule, so that catch-up conditions 5 and 6 do not name that head again. A base other than the default branch gets none: the catch-up sweep skips such a pull request, and GitHub can move its base without a new head.
- **Owner word on a Land item** (Orca's mail, catch-up condition 4): a `held` starting `owner answer:` is written `null` with `ownerAsk` before step 3; then Ready and Merge.

## Merge

Steps 1 to 5.2 of [Merge](merge.md#merge), and [The owner's yes](merge.md#the-owners-yes), in the newest clone, subject and body in `<state>/pr-<key>-subject.txt` and `pr-<key>-body.md`, a trial's base as `trialBase`. Record `handled` (head, the verdict's `next`), the clone last in `clones` and the review's `riskClass`, then `node <skill folder>/merge.mjs <state>/pr-<key>.json --run <run id> --orca <orca>` once (`--method` only as `AGENTS.md` names; `<orca>`: [Land items](orca.md#land-items)):

- `merged`: delete the event rules, clones and branch ([Clean up](run-files.md#clean-up)), take `cl:in-progress` off the issue ([Start](bot-pick.md#start)); with `closeIssue`, check the issue closed ([Outcomes](outcomes.md)).
- `wait`, `redMain`: end.
- `restart`: steps 1 to 5.2 once more; a second ends the run.
- `owner answer:` or `owner ask:`: [The owner's yes](merge.md#the-owners-yes).
- `stop`: [file](approvals.md) the reason once, as `held` unless the script set it; with `mergedAt`, also `merged`'s cleanup. Report exit 1.

A held merge command, or one without a merge log line, pauses all merges until the owner's answer; another hold blocks only its pull request.
