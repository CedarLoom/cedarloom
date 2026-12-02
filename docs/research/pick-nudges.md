# Pick nudges

Why a project bot's work stops until a person nudges it, even while the owner runs the bots unattended. Per stop: the smallest change that keeps the protection the stop gives. This note serves unattended issue pickup by the project bots and is deleted in the pull request that finishes that work.

Paths are relative to `plugins/cl-orchestration/skills/coordinate/` unless they name another folder; line numbers are those of the default branch at `86119fc`.

## Result

Ranked by the nudges each fix saves. "Policy" rows change who may decide something and go to the owner as questions; the other rows are fixes inside the current gates.

| Rank | Fix | Point | Kind | Risk class | Nudges saved | Confidence |
|---|---|---|---|---|---|---|
| 1 | `issues.autoStart`: the project bot puts the start label on a trusted author's issue with a checkable result, up to a risk class, and records its choice on the issue | 1 | policy | elevated | up to 61 on the one day the evidence covers | medium: how many of the 61 had a checkable result is unmeasured |
| 2 | A head with an unresolved review thread is not "green" or merge-ready; a review bot's thread goes to a review-only fix run, any other to one owner report | 6 | issue | elevated | one per pull request with review bot threads, and the catch-up runs that loop on it | high |
| 3 | `coderabbitai[bot]` in `trustedAuthors` where it reviews, so its threads get settled and resolved | 6 | policy | elevated | 114 threads on 22 of the last 40 pull requests of CedarLoom/cedarloom | high on the cause, medium on the share a fix run settles |
| 4 | A start the host limit refuses stays wanted, and the sweeps retry it; no one-time retry automation | 5 | issue | elevated | 9 retry or wait automations on one day | medium |
| 5 | `merge.mjs` also finds the approval by the verdict text that names the reviewed head | 7 | issue | critical | one per approved pull request whose branch update keeps its diff | medium |
| 6 | `dismiss_stale_reviews_on_push` off where `required_approving_review_count` is 0 | 7 | policy (ruleset) | elevated | one per approved pull request whose branch update changes its diff | medium |
| 7 | In a public repository, an approved maintenance answer files the findings it showed as issues | 3 | policy | critical (public text) | up to 16 lists a week | medium |
| 8 | On the owner's answer, the project bot adds a new repository of its organization to its list and offers its policy pull request | 4, 8 | policy | elevated | one setup session per new repository; 5 listed repositories have no policy today | medium |
| 9 | The planner chat sets the Priority field at the owner's card OK, through REST | 2 | issue | routine | no stop: the pick order the owner wanted | high |
| 10 | Reports and docs keep the policy's `mode` apart from away and Orca automations | mismatch | issue | routine | none directly: no more "supervised" surprises | high |
| 11 | `mode: automatic` for unattended projects | mismatch | policy | critical | every worker question that is not owner-only | low: needs the isolated environment `modes.md` names |

## The "supervised" versus automation mismatch

Three settings carry the word mode or automation, and none of them feeds another:

| Setting | Where | What it changes |
|---|---|---|
| `mode` in `cedarloom.json`: `supervised` (default) or `automatic` | `policy.md:26`, `modes.md:7` to `:10` | how a worker starts (auto mode with a rule file, or a settings file in an isolated environment), and which worker questions gate: in supervised mode every question put to the owner, in automatic mode only an owner-only one (`modes.md:16`) |
| the cl-workflow plugin option `mode` (`here` or `away`) and `/cl-workflow:away` | `plugins/cl-workflow/.claude-plugin/plugin.json` `userConfig.mode`, `plugins/cl-workflow/skills/away/SKILL.md:13` | whether a session may ask in the terminal; while away, questions go to the queue |
| Orca automations | `setup-bots.md:36` to `:51` | when a bot run wakes |

- None of the 21 policy files of the five project bots' repositories sets `mode`. So every project is supervised, and "Nothing raises it" (`modes.md:7`). A bot that reports "supervised" reads its policy correctly.
- The owner's automation is the away state and the Orca schedules. Neither one changes a gate, and no procedure reads the away state.
- "Choose the work" is the owner's in both policy modes (`brief-reference.md:21`). Even `mode: automatic` would leave all 61 issues waiting.
- `docs/agents/bots.md` and the bots' briefs say nothing about modes, so a reader meets two settings named `mode` with no line between them.

Fix 10 (issue): each run report names the policy mode with its source, as in "supervised, the default: cedarloom.json sets no mode". `modes.md` says in one line that away and Orca automations change no gate. Fix 11 (policy) is the owner's: automatic mode lifts the worker-question gate but needs the isolated environment and scoped tokens of `modes.md:40`.

## Points

### 1. Start label

- **Rule.** `brief-reference.md:21`: "Choose the work (`startLabel`)" is the owner's, never any bot's. A yes that another bot relays settles nothing: only the answer `approval.mjs answer` reads counts (`decisions.md:21`, `:25`). Any session can write under the owner's login (`approvals.md:57`). Both existing paths to the label need the owner. One is an answered question (`approvals.md:38`), which never labels the issues an `Issue:` line names. The other is the planner chat's card OK at a role guard prompt (`bot-planner.md:15`). No guard refuses `gh issue edit --add-label`: the stop is procedure text alone.
- **Protects.** The owner's say over what the bots spend usage on, and a loop where a bot files work and starts it. The threats: a mistaken or scheming bot choosing its own work, and a prompt-injected issue body. Risk class: elevated. A wrong start spends usage and opens a pull request, which still meets every landing gate.
- **What already bounds a start.** Only a trusted author's issue is pickable (`precheck.mjs:6`, `:54`), read through `thread.mjs` with untrusted comments left out (`thread.mjs:46`, `:50`). A deep or critical issue waits for the owner's `design` answer (`bot-pick.md:12`, `decisions.md:34`). An issue without a result statable as a check starts nothing (`bot-pick.md:11`). The daily caps (`state.mjs:57`: 120 worker starts) and the host limit bound spend. The merge gates (`merge.allowed`, `merge.autoMergeMax`, owner-only paths, CI) bound landing.
- **Precedent.** The brief already has one exception to the roles row. The bot creates a security fix issue in a private repository with the start label (`bot-upkeep.md:19`).
- **Smallest change.** A policy field `issues.autoStart`, `"routine"` or `"elevated"`, absent meaning today's rule. The pick sweep may put the start label on an open issue when all of these hold:
  - `trusts` of `precheck.mjs` trusts its author, and its text holds no agent line (`thread.mjs:24`): a bot's own follow-ups and findings stay the owner's to start;
  - it carries no `cl:needs-human`, `cl:deferred`, `cl:in-progress` or `cl:triage`, and no open question names it;
  - its result can be stated as a check from the `thread.mjs` file alone (`bot-pick.md:11`);
  - the class the bot decides by `decisions.md:30` is at most `autoStart`, and its depth is not deep.
- **The trigger.** The pick precheck lists only issues that carry the start label (`precheck.mjs:106`), so a sweep would never run for an unlabeled candidate. With `issues.autoStart` set, the precheck also lists such candidates and exits 0 for them, by the same author, label and question filters. Labeling makes an issue pickable only through the next precheck, so every pick gate still applies. An issue the bot declines gets its text hash in the state folder, and the precheck skips it until its text changes.
- **The record.** One agent comment per label: the class, the check in one line, and `sha256` of the title and body. The precheck then holds the issue when the text changed after the label, as `cardHolds` does for a card (`precheck.mjs:58` to `:63`). The daily reconciliation lists each label the bot put on that day.
- **Why a new key in `issues`, not `startLabel.auto`.** `startLabel` is a string in all 21 policy files and in the schema (`cedarloom.schema.json:18`). An object there breaks every file at once, and the clean-slate rule allows no alias. `issues` already holds the pick filters (`cedarloom.schema.json:27` to `:34`). Confidence: medium.
- **What stops an issue author from steering it.** An untrusted author's issue is never labeled or picked. An untrusted comment never reaches the bot's decision, as `thread.mjs` drops it. A trusted author who writes "routine" into the body changes nothing. The class is the bot's own judgment from the text and the paths, `riskyPaths` included. The class is judged again from the diff at merge (`risk-facts.mjs`, `merge-checks.mjs`), so a low label still meets the landing gates of the real diff. An edit after the label voids it by the hash. What stays open: a trusted author with write access, or text the owner pastes in, can still word an issue toward a start. That is the same reach a trusted author has today once the owner labels the issue.

### 2. Priority field

- **Rule.** The precheck reads the Priority issue field through GraphQL (`precheck.mjs:75` to `:96`) and orders by it, oldest first within a level (`precheck.mjs:339`, `policy.md:37`). The role guard refuses every GraphQL mutation but a review thread resolve (`plugins/cl-workflow/hooks/role-guard/role-guard.mts:711`). The REST path `POST repos/<owner>/<repo>/issues/<n>/issue-field-values` is in no refused path (`role-guard.mts:119`) and sets a single-select field by its option name ([GitHub REST: issue field values](https://docs.github.com/en/rest/issues/issue-field-values)). No procedure step sets the field.
- **Protects.** Not a stop: without the field every issue is "none", and the bot already orders a level by dependencies, effort and impact (`policy.md:37`). A bot that sets Urgent on its own work could jump the queue and start a new goal (`policy.md:37`). Risk class: routine.
- **Smallest change.** `approval.mjs apply --card` takes `--priority <level>`, which the role guard prompt names. It sets the field through the REST path, so the owner's one card OK sets both label and level. The guard stays as it is.

### 3. Maintenance findings in public repositories

- **Rule.** Each weekly maintain result becomes one `maintain` question per repository in the local queue (`bot-upkeep.md:10`). An approving answer files issues only in a private repository; elsewhere the findings are only listed for the owner (`bot-upkeep.md:9`). No new maintain run starts while the question is open (`bot-upkeep.md:11`). Follow-ups follow the same split (`outcomes.md:23`). In a public repository that is two nudges per repository and week: the answer, then filing by hand.
- **Protects.** Public text under the owner's name: a finding can carry run context, local paths or a weakness. "Anything public" is owner-only (`brief-reference.md:45`). Risk class: critical, as a public post can be cached after it is deleted.
- **Smallest change.** The question shows each finding as the exact title and body that would be posted, written through `text.mts`. An answer of (a) or (b) then files those issues without the start label. The owner's answer settles the public post, as `decisions.md:21` allows for an answered approval. A security weakness stays in the report only, and each body passes the `pre-merge.json` command first (`SOUL.md:26`). One question per project and week, in place of one per repository, cuts the 16 public repositories with a weekly maintain run to one question.

### 4. `repositories.json` and clones

- **Rule.** Setup alone writes the list and the clones (`setup-bots.md:7`, `:57`, `:105`), and the project bot's file tools are denied the list (`setup-bots.md:28`). `merge.mjs` merges in no repository the list leaves out (`merge.mjs:195` to `:197`). A repository added to the organization later is never picked or maintained until someone runs setup from a session outside the planned bots' chats (`setup-bots.md:105`).
- **Protects.** The reach of a bot's merges. A bot that adds a repository on its own, by mistake or by an injected text, gains a new place to merge. The list is the bound in practice: every bot runs under the owner's login, and no token is scoped. Risk class: elevated.
- **Smallest change.** CedarLoom/cedarloom#445 already plans the report of a missing repository. On top of it: the catch-up sweep files one `repositories` question per missing repository. On the owner's answer, a script adds the repository to the list, clones it and creates its maintain automation. The role guard asks before that script, as it does before `approval.mjs apply --card` (`role-guard.mts:1236`). The list stays closed to the file tools.

### 5. Host limit

- **Rule.** The usage terms hold every start while the pool is over its weekly pace or every account is at its stop (`account-usage.mts:121` to `:134`). The weekly reserve is 10 percent by default (`host-capacity.mts:34`). An exit 1 ends the run's starts (`orca.md:90`). A pick keeps a want for about two sweeps (`host-capacity.mts:192`). A start held by its own usage keeps none (`host-capacity.mts:338` to `:339`). Maintain, re-check and fix starts have no want or due record, and a refused weekly maintain run waits a week (`bot-upkeep.md:11`). `SOUL.md:23` lets a run wake the next one by a one-time automation, so bots made their own retries. On one day the five project bots held 19 one-time automations outside the setup plan. Nine of them are named as a retry or a wait for usage room.
- **Protects.** Spend, the owner's own room on the accounts, and the machine. Risk class: elevated for the change, as the precheck still decides each start.
- **Smallest change.** A refused start records a due entry in the state folder (`state.mjs`), and catch-up starts it once the host limit admits it. While a usage term holds the limit at 0, the pick precheck skips new picks. It still exits 0 for an unread builder result, which starts no worker. That saves a bot run every 30 minutes per bot while no result waits. `SOUL.md:23` then says a refused start makes no one-time automation. The reserve and the pace stay as they are.

### 6. "Green" with unresolved review threads

- **Rule.** The default branch rulesets set `required_review_thread_resolution` (read on CedarLoom/cedarloom and CedarLoom/orca-cswap; [GitHub: Require conversation resolution before merging](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches#require-conversation-resolution-before-merging)). `merge.mjs` counts unresolved threads and returns `restart` (`merge.mjs:237` to `:238`). Condition 4 of catch-up, merge-ready, reads the checks but not the threads (`catch-up.mjs:8`). So each sweep runs the merge again, and the reports call the head green. The bot resolves only a thread of a review bot that `trustedAuthors` lists, once a review record settled it (`review.md:135` to `:136`). Any other thread leaves the pull request for the owner (`merge.md:21`).
- **Evidence.** In the last 40 pull requests of CedarLoom/cedarloom, `coderabbitai` opened 114 review threads on 22 of them. Its policy lists no `trustedAuthors`, so the bot resolves none of them; one open pull request holds 7.
- **Protects.** A review finding nobody read, and on a public repository any GitHub user's thread. Risk class: elevated.
- **Smallest change, issue.** Catch-up condition 4 and the report count threads the way `merge.mjs` does. A head with a thread outside `settled` is not merge-ready. A thread of a listed review bot goes to the review-only fix run that `review.md:136` names. Any other thread goes to one owner report per head, in place of a `restart` each sweep.
- **Smallest change, policy.** `coderabbitai[bot]` in `trustedAuthors` of the CedarLoom repositories, as the RangeFoundry repositories have it. Its text then reaches the fix run through `thread.mjs` as data, and the bot resolves what the record settled.

### 7. Approval binding after a branch update

- **Rule.** `approve.mjs` pins the approval to the reviewed head by `commit_id` (`approve.mjs:92` to `:93`). `merge.mjs` takes the reviewer's latest review whose `commit_id` is the reviewed head (`merge.mjs:173` to `:178`). A strict merge updates the branch after the approval with a merge of the default branch (`bot-project.md:29`, `merge.md:42` to `:48`). The `clean-merges` pin accepts that new head.
- **Evidence.** On CedarLoom/orca-cswap#17 the approval's body names `84e59fa`, the reviewed head. GitHub now reports its `commit_id` as `18ffc87`, the merge commit of the branch update. So `merge.mjs` found no review of the reviewed head and stopped. A second review and approval of `18ffc87` followed before the merge. GitHub documents that an approval survives a push that leaves the diff unchanged and is dismissed when the diff changes ([GitHub: About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches#require-pull-request-reviews-before-merging)). That GitHub then moves the review's `commit_id` to the new head is unverified in its docs; CedarLoom/orca-cswap#17 shows it.
- **Protects.** No code lands that no approved review read. Risk class: critical: a wrong match merges an unreviewed head.
- **Smallest change, issue.** `approval()` in `merge.mjs` also takes the reviewer's latest review whose body is exactly `CedarLoom review: approved at <reviewed head>`. Its state is APPROVED, or COMMENTED on the bot's own pull request as today. Its body has no edit (`lastEditedAt`, which the comment case already reads). A DISMISSED review still counts as none. The `clean-merges` pin keeps judging what came after the reviewed head.
- **Smallest change, ruleset (owner).** The rulesets also set `dismiss_stale_reviews_on_push` with `required_approving_review_count` 0. A branch update that changes the diff then dismisses the approval, and `merge.mjs` stops. GitHub gates nothing on that approval, while `merge.mjs` and the pin already check the update, so the dismissal adds a stop and no protection. Confidence: medium.

### 8. Repositories without `cedarloom.json`

- **Rule.** Without a policy file nothing starts. Only the coordinator session offers the `chore/agent-policy` pull request, and a project bot never opens it (`policy.md:6` to `:7`). Five of the 26 repositories in the bots' lists have no policy file.
- **Protects.** The policy is the owner's statement of what bots may do there, and it is owner-only to merge. A bot writing its own policy would grant itself work. Risk class: elevated.
- **Smallest change.** The project bot files the `policy` owner question that `policy.md:6` describes, and on the owner's approving answer opens the same pull request. The owner still merges it, as the file is owner-only. With fix 8 this is one question per new repository.

## Evidence and method

- The coordinate skill of cl-orchestration 0.5.0 as installed and on the default branch. The files this note cites are the same in both, but for `policy.md`, `review.md` and `approvals.md`, whose differences touch no rule cited here.
- The policy files on the default branches of the five project bots' 26 repositories (one GraphQL read): 21 files, and 5 repositories without one. Five of the 26 are private and are not named here.
- The bots' briefs: every `SOUL.md` is the coordinate brief under the bot's purpose line. Three are an older copy of the brief, which differs in the security alert row and the memory rule, and in no rule cited here.
- Orca's automation list of the day: 64 automations, 19 of them one-time automations outside the setup plan.
- GitHub: the reviews and timeline of CedarLoom/orca-cswap#17; the branch rules of CedarLoom/cedarloom and CedarLoom/orca-cswap; the review threads of the last 40 pull requests of CedarLoom/cedarloom.

## Not checked

- How many of the 61 issues would pass the `issues.autoStart` rules: the count comes from the day's reports, not from a read of each issue.
- Whether every one of the 9 retry automations followed a host limit refusal.
- How often a branch update moves or dismisses an approval: one case was read.
- The branch rules of the repositories other than CedarLoom/cedarloom and CedarLoom/orca-cswap.
- Whether a review-only fix run settles most `coderabbitai` threads.
