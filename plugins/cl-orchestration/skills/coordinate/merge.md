# Merging a pull request

The project bot's steps for a worker's pull request once its review is done, after [review.md](review.md): mark it ready, leave it for the owner or merge it, and log the merge. The names, and the project bot's changes to these steps, are those of [review.md](review.md#names); every git command of this file runs in the [scratch clone](scratch-clone.md).

- [Ready](#ready)
- [Owner-only](#owner-only)
- [Merge](#merge); in `merge.mode` `disjoint` also [trial-merge.md](trial-merge.md)
- [Without a state file](#without-a-state-file)
- [Merge log](#merge-log)

## Ready

Read `<head>`. Mark the draft ready, `gh pr ready <n> -R <owner/repo>`, when all of these hold:

- the review record of the reviewed head cleared it ([Approval](review.md#approval)), or for a critical head the re-check left no Blocking or Important finding
- the verdict's `pin` is `reviewed` or `clean-merges` ([Merge](#merge), step 2). A head with `fail` gets a review-only fix run first ([Approval](review.md#approval))
- every check in `merge.requiredChecks` is green on it (`gh pr checks <n> -R <owner/repo>`) and no review thread is unresolved but the review bot threads that you resolve at Merge step 5 ([Threads](review.md#threads))
- the review of record of the reviewed head is posted ([Review of record](review.md#review-of-record))
- the body passes

A required check that is red on `<head>` after the worker's report goes to the owning worker as a follow-up, once per pull request. Anything else that keeps the pull request a draft with no step of [review.md](review.md) or this file to end it (that check red again, a review thread that no trusted author opened) leaves it a draft for the owner: release its worker ([Clean up](orca-clean-up.md)) and name the pull request and the reason in the report.

The body passes when GitHub will close exactly the issues the pull request completes. `gh pr view <n> -R <owner/repo> --json closingIssuesReferences --jq '.closingIssuesReferences[] | "\(.repository.owner.login)/\(.repository.name)#\(.number)"'` prints them, one per line, compared below ignoring letter case. Only an exit code of 0 gives the list: a read that fails decides nothing, so read again at a later wake-up. It lists the issues the pull request may close ([PullRequest](https://docs.github.com/en/graphql/reference/pulls)), by a closing keyword in its body or by a link made in its sidebar, which needs no keyword, and GitHub closes them when the pull request merges, whatever `closeIssue` says ([linking a pull request to an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)).

- With `closeIssue` true, for a pull request that is not one of an approved pull request list, the output is exactly `<owner/repo>#<number>`, the issue of the pull request's branch, when its worker reported it DONE, also a worker that continued it for the whole issue ([outcomes.md](outcomes.md)).
- Otherwise the command exits 0 and prints nothing: `closeIssue` false, an issue whose pull request lost its `Closes` line ([outcomes.md](outcomes.md)) until such a worker reports DONE, and a pull request of an approved pull request list, whose issue closes only once the whole list is merged ([outcomes.md](outcomes.md)).
- Any other line, an issue of another repository or of the same batch included, fails the body.

A body that fails goes back to the owning worker as a follow-up; a list that its fix leaves different (a sidebar link, which no body edit removes) is the owner's to clear: the pull request stays a draft, so release its worker ([Clean up](orca-clean-up.md)) and name the pull request and the reason in the report.

That list does not cover the title or a commit message, so both keep the keyword test ([Merge](#merge), steps 4 and 5). A closing keyword is `close`, `fix` or `resolve`, or one of their forms (`closes`, `closed`, `fixes`, `fixed`, `resolves`, `resolved`), in any case, with or without a colon, before an issue reference: a commit that holds one closes that issue when it reaches the default branch.

## Owner-only

A pull request is the owner's when its verdict's `next` is `owner` ([merge-checks.mjs](merge-checks.mjs) decides it from the verdict's `ownerOnly` (the owner-only files: [policy.md](policy.md), `merge.ownerOnlyPaths`), its `unsafePaths` and its `risk`), when its head has several merge bases with the default branch (no verdict), or when its purpose is a release. Decide this, too, again for every new head and before every merge. Review it and mark it ready as above.

- **The owner's yes.** A verdict whose `ownerReasons` hold only `owner-only` and `class` (its risk class above `merge.autoMergeMax`) takes the steps of [Merge](#merge) with `afterOwner` as its `next`, and the owner answers an ask on its Orca item before `merge.mjs` lands it ([The owner's yes](#the-owners-yes)). A release-please pull request is owner-only by its manifest, `.release-please-manifest.json`; landing it creates no release, CI does.
- **By hand.** Any other one stays open, whatever `merge.allowed` says: an unsafe path, `afterOwner` `ready` or `re-review`, several merge bases, or a release that no owner-only file shows. The steps below never merge it. Put it to the owner ([Rules](SOUL.md#rules)) and name it and the reason in the report.

### The owner's yes

`<run folder>` is the run's folder ([Every run](bot-project.md#every-run)), `<state>` and `<key>` as [bot-project.md](bot-project.md) names them, `<workflow skill folder>` the folder of the `cl-workflow:workflow` skill. After step 5.2 of [Merge](#merge), save the verdict of step 1 to `<run folder>/verdict-<key>.json`. When the state's `ownerAsk` names this head, the ask stands: go on to `merge.mjs`. Otherwise ask first:

1. Record `handled` `{ head, action: "owner" }`.
2. `node <skill folder>/approval.mjs owner-ask <state>/pr-<key>.json <run folder>/verdict-<key>.json <run folder>/ask-<key>-fields.json` writes the ask's fields. Exit 1 names each problem: ask nothing, and the pull request is the owner's by hand.
3. `node <workflow skill folder>/text.mts question <run folder>/ask-<key>-fields.json <run folder>/ask-<key>.json` renders it. Exit 1: ask nothing, as in step 2.
4. Write its `item.comment` to `<run folder>/ask-<key>.txt` with your edit tools. Find or add the item, then post `item.ask`, the two `item.options` and that file as [Land items](orca.md#land-items) says.
5. Record `ownerAsk` `{ item, head }`.

Then run `merge.mjs` ([Merge](bot-project.md#merge)). For a critical head, which no bot approval covers, it first reads the review of record that `reviewUrl` links: that comment or review must be on this pull request at `reviewedHead`, by the `review.reviewer` login, or it stops. Its owner answers:

- `wait`: the owner has not answered. End the run.
- `stop` with a reason that starts with `owner answer:` (Hold, other text, a later word of the owner, a spent yes): record it as `held`, keep `ownerAsk`, and post the reason on the item with `ORCA bot item comment`. File no approval: the owner answers on the item or lands the pull request by hand.
- `restart` with a reason that starts with `owner ask:`: `merge.mjs` removed `ownerAsk`, so the next Merge asks again at this head.
- An owner word on the item wakes the project bot ([Pull request events](bot-project.md#pull-request-events)). A `held` that starts with `owner answer:` is then written `null` together with `ownerAsk` before step 3 of Every run, so Merge asks again.

## Merge

The verdict's `next` is never `merge` or `trial` without `merge.allowed` (its `allowed`), or with an empty `merge.requiredChecks`, as CI is the landing gate: it is then `ready`, which leaves the pull request ready. Put it to the owner ([Rules](SOUL.md#rules)) and name it in the report; no step below runs for it. Otherwise merge by these steps in order (`merge.mjs` holds the project's merge lock only from the default branch's last check to the merge's confirmation), with the policy as the reader prints it now. A step that does not pass stops the merge. After a branch update or an approval, start again at step 1.

1. **Head and class.** Read `<head>`, decide its risk class ([decisions.md](decisions.md#risk-class)) and take its verdict with it: steps 2 to 5 use both, and never read the head again. Decide [Sensitive or routine](review.md#sensitive-or-routine) for it. With `next` `owner` the pull request takes the owner's yes or stays for the owner's hand ([Owner-only](#owner-only)), with `ready` it stays ready for the owner (above), and a change that became sensitive after its approval is `held` ([Approval](review.md#approval)).
2. **Pin.** `pin` must be `reviewed` (the reviewed head) or `clean-merges`, and every check in `merge.requiredChecks` must be green on `<head>` (`gh pr checks <n> -R <owner/repo>`).
   - A check that still runs does not pass: read the checks once and start again at step 1 at a later wake-up, since a watch command would hold the loop for a whole CI run.
   - `clean-merges` is a head reached from the reviewed head only by clean merges of the default branch: the reviewed head is its ancestor, and each commit since, on the first-parent line, has exactly two parents, the first the head accepted before it and the second on the default branch, and the tree that `git merge-tree --write-tree` gives for those two.
   - With `fail` (`next` `re-review`) the head holds lines nobody reviewed: a branch pushed back to an older commit, a commit of the worker's, or its own conflict resolution, which has the right parents and another tree. It gets a review-only fix run from its review base first ([Approval](review.md#approval)).
3. **Up to date.** `upToDate` says whether `<head>` contains the default branch's tip. True (`next` `merge`): go on to step 4. False: the default branch has commits the head lacks, and `next` says how `merge.mode` decides:
   - `update` (`strict`, or `disjoint` with a file in `shared` outside `merge.additivePaths`), and in either mode a data removal or a wide refactor (a consumer can break without a shared file): the head that merges contains the default branch's tip, and the required checks are green on that head.
     - Update the branch with a merge of the default branch, `gh pr update-branch <n> -R <owner/repo>`, then start again at step 1 at a later wake-up. Repeat the update until `upToDate` is true on a head that passes the Pin.
     - When the update fails, do not merge. A conflict goes to a fix run as a follow-up; its review loop reviews the resolution ([Review loop](review.md#review-loop), [Reading a merge](review.md#reading-a-merge)).
     - A failure you cannot read as a conflict leaves the pull request ready for the owner, named in the report (the wording `gh` uses for a conflict may differ).
   - `trial` (`disjoint`, and `shared`, the files that both the pull request and the default branch since changed, holds no file, or only files under `merge.additivePaths`): the head merges without an update when a trial merge passes: run it by [trial-merge.md](trial-merge.md) before step 4. In `strict`, `next` is never `trial`.
4. **Title and body.** Read them (`gh pr view <n> -R <owner/repo> --json title,body,closingIssuesReferences`). The title becomes the subject of the squash commit: check it against the project's convention (`AGENTS.md`, else a contributing guide, else the history, else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)). A title that does not fit, or that holds a line break, a control character or a closing keyword, goes back to the owning worker as a follow-up, and so does a body that fails the test of [Ready](#ready).
5. **Merge.** In this order:
   1. Write two files into the run folder yourself: a subject file with the title that step 4 checked, followed by ` (#<n>)` where the subjects of the default branch's history end that way, and a body file with the pull request's number, the reviewed head and the issue reference, without a closing keyword. The body file holds these three and nothing else: no `Co-authored-by`, `Claude-Session` or "Generated with" line, and no line copied from the branch's commits.
   2. Resolve the review bot threads that `settled` holds ([Threads](review.md#threads)), then check once more that no review thread is unresolved.

   Then record `<head>` as the accepted head in the state file (`handled`), with the action `owner` for [the owner's yes](#the-owners-yes). Run `merge.mjs` with `--orca`, the absolute path of the Orca executable ([Merge](bot-project.md#merge)). It takes the verdict again on a fresh fetch and merges only that head, pinned with `--match-head-commit`: a head that moved after the record, or a read that fails, merges nothing. It merges only when the latest GitHub review of the state's reviewed head by the policy's `review.reviewer` login approves it (`approve.mjs`, [Approval](review.md#approval)), or, where that login opened the pull request, is an unedited comment with the approval verdict that `approve.mjs` posts ([policy.md](policy.md)): the state is the project bot's own record, so its reviewed head alone proves no review. An owner verdict merges only at the owner's yes to the newest ask on its item, with this head's facts. For a critical head, which `approve.mjs` never approves, that yes is the approval. It answers with one of five outcomes: `merged`, `wait`, `redMain`, `restart` or `stop`. A `wait` for a lock another merge holds carries `wakeAt`; `merged`, and the first `wait` for a young tip, carry `tipWake`, a minute after that tip's watch ends ([Merge runs](#merge-runs)). About the method it takes:
   - Squash, unless `AGENTS.md` names another: `--method merge`, or `--method rebase`, which takes no subject or body, since a rebase makes no commit of its own. Both keep the worker's commit messages, so read them first (`gh pr view <n> -R <owner/repo> --json commits`): one with a closing keyword leaves the pull request ready for the owner, because changing it would take a force-push.
   - `merge.mjs` reads no merge queue: a pull request that a queue holds after the command ends as `the merge is not confirmed` and is held for the owner.
   - A merge command GitHub refuses (gh's `is not mergeable` check, or a `GraphQL:` error other than a time-out) holds only that pull request where it then reads open, unmerged, at the accepted head: its `held` starts `GitHub refused the merge:`, and its state drops the merge command time. Any other unconfirmed merge command (a network error or time-out, a failed read, a closed or merged pull request, auto-merge, no merge within two minutes, an unreadable state) keeps that time and pauses every merge until the owner answers.

## Merge runs

The project bot's run around `merge.mjs` ([Merge](bot-project.md#merge)):

- **Claim.** Before step 1, `mkdir <state>/merge-claim-<key>-<head>`. An existing folder younger than 30 minutes ends the run; an older one: `rmdir` it and claim once more. A `restart` at a new head moves the claim there. Every outcome but `merged` ends with `rmdir` of the claim, so a `wait` never blocks the next wake. Catch-up condition 4 and the wake prechecks skip a head with a live claim.
- **Time.** Run `merge.mjs` with a 10-minute Bash timeout (600000 ms): its confirm loop alone can take 2 minutes, and a run killed after the merge command pauses every merge.
- **Wakes**, armed before the run ends, `<flags>` as [Automations](setup-bots.md#automations) says, times as `merge.mjs` prints them (`YYYY-MM-DDTHH:MM:SS+00:00`):
  - `wakeAt`: the pull request's wake, unless a wake in `rules` has a `wakeAt` still ahead. `ORCA automations create --bot cl-<project> --name '<owner/repo>#<n> wake' --once --by <wakeAt> --precheck "node <skill folder>/precheck.mjs --event <owner/repo>#<n> --event-kind wake --state <state> --orca <orca> <clone>" --precheck-timeout 120 --prompt 'Wake of <owner/repo>#<n>: take <skill folder>/bot-project.md.' <flags> --json`; record `{ id, wakeAt }` in `rules`. A run that frees a pull request without a GitHub event (an owner answer, a review-only fix run's Approval) arms it at now plus one minute.
  - `tipWake` `{ tip, at }`: the repository's tip wake, which `merge.mjs` hands to one run per tip. The same command with `--name '<owner/repo> tip <first 7 of tip> wake' --once --by <at>`, the precheck `--event-kind pr_merged --state <state> --orca <orca> <clone>` without `--event`, and the prompt `Tip wake of <owner/repo>: take <skill folder>/bot-project.md.`
  - `merged` deletes a pending wake with the other event rules.
- **A wake's run.** A tip wake, or a run of the merged rule ([Automations](setup-bots.md#automations)), first runs its precheck again as its automation writes it: its `pr` names the pull request, `start: false` ends the run, and a line without `pr` is reported and ends it. Then, as a pull request's wake does, take [Every run](bot-project.md#every-run) with `--pr` and a green accepted head ([Pull request events](bot-project.md#pull-request-events)).

## Without a state file

A pull request that no state file holds, such as one a session without a role opened, whose own merge the role guard refuses, gets one before it merges, so that `merge.mjs` runs its whole gate on it, its approval rule included. The catch-up sweep brings it once its checks pass when it targets the default branch from `<type>/<number>-<slug>`, the type in lower-case letters, of an issue a trusted author opened ([bot-catch-up.md](bot-catch-up.md#the-run), condition 6). Any other one (another branch or base, a fork, an untrusted author's issue) reaches you only when the owner names it in your chat; otherwise the owner merges it. Without a review record of its head it gets a review-only fix run first; an approval from another session is none ([Review of record](review.md#review-of-record)). Write a fields file `{ "repo": "<owner/repo>", "pr": <n>, "project": "<project path>", "reviewedHead": "<head of the review of record>", "reviewUrl": "<its URL>" }` and run `node <skill folder>/state.mjs rebuild <state folder> <owner/repo>#<n> <fields file>`. Then handle it as a green accepted head under [Pull request events](bot-project.md#pull-request-events), as for any other pull request: Ready, then Merge, and on an `update` verdict the branch update with `updatedAt` recorded; the role guard and the project bot's settings refuse `gh pr merge` run directly.

## Merge log

The project bot keeps one merge log, `merge-log.md` in its state folder (`<bot home>/state/`). It outlives the run: the daily reconciliation compares GitHub's merges against it ([run-files.md](run-files.md#reconciliation)).

- One line per merge, appended once `state` is `MERGED`: the date and time in UTC, `<owner/repo>`, `#<n>`, the reviewed head, the head that merged (`headRefOid`), the merge commit, the URL of the review of record ([Review of record](review.md#review-of-record)) and the run id, with `unreviewed head` where the head that merged is not the reviewed one, and `owner yes item-<item> <event id>` where the owner's yes on an Orca item landed it.
- Values from `gh` and git output only, never a title or other text of the pull request.
- A pull request that the owner or a bot merged gets a line too, with `merged by <login>` in place of the review of record, once the loop sees it merged.
- Never edit or delete a line. A wrong line gets a correcting line below it.
