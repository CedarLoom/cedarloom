# Pick nudges

Why a project bot's work stops until a person nudges it, even while the owner runs the bots unattended. Per stop: the smallest change that keeps the protection the stop gives. This note serves unattended issue pickup by the project bots and is deleted in the pull request that finishes that work.

Paths are relative to `plugins/cl-orchestration/skills/coordinate/` unless they name another folder; line numbers are those of the default branch at `86119fc`.

## Result

Ranked by the nudges each fix saves. "Policy" rows change who may decide something and go to the owner as questions; the other rows are fixes inside the current gates.

| Rank | Fix | Point | Kind | Risk class | Nudges saved | Confidence |
|---|---|---|---|---|---|---|
| 1 | A start the host limit refuses stays wanted, and the sweeps retry it | 2 | issue | elevated | 9 retry or wait automations on one day | medium |
| 2 | `merge.mjs` also finds the approval by the verdict text that names the reviewed head | 3 | issue | critical | one per approved pull request whose branch update keeps its diff | medium |
| 3 | `dismiss_stale_reviews_on_push` off where `required_approving_review_count` is 0 | 3 | policy (ruleset) | elevated | one per approved pull request whose branch update changes its diff | medium |
| 4 | The planner chat sets the Priority field at the owner's card OK, through REST | 1 | issue | routine | no stop: the pick order the owner wanted | high |
| 5 | Reports and docs keep the policy's `mode` apart from away and Orca automations | mismatch | issue | routine | none directly: no more "supervised" surprises | high |
| 6 | `mode: automatic` for unattended projects | mismatch | policy | critical | every worker question that is not owner-only | low: needs the isolated environment `modes.md` names |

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

Fix 5 (issue): each run report names the policy mode with its source, as in "supervised, the default: cedarloom.json sets no mode". `modes.md` says in one line that away and Orca automations change no gate. Fix 6 (policy) is the owner's: automatic mode lifts the worker-question gate but needs the isolated environment and scoped tokens of `modes.md:40`.

## Points

### 1. Priority field

- **Rule.** The precheck reads the Priority issue field through GraphQL (`precheck.mjs:75` to `:96`) and orders by it, oldest first within a level (`precheck.mjs:339`, `policy.md:37`). The role guard refuses every GraphQL mutation but a review thread resolve (`plugins/cl-workflow/hooks/role-guard/role-guard.mts:711`). The REST path `POST repos/<owner>/<repo>/issues/<n>/issue-field-values` is in no refused path (`role-guard.mts:119`) and sets a single-select field by its option name ([GitHub REST: issue field values](https://docs.github.com/en/rest/issues/issue-field-values)). No procedure step sets the field.
- **Protects.** Not a stop: without the field every issue is "none", and the bot already orders a level by dependencies, effort and impact (`policy.md:37`). A bot that sets Urgent on its own work could jump the queue and start a new goal (`policy.md:37`). Risk class: routine.
- **Smallest change.** `approval.mjs apply --card` takes `--priority <level>`, which the role guard prompt names. It sets the field through the REST path, so the owner's one card OK sets both label and level. The guard stays as it is.

### 2. Host limit

- **Rule.** The usage terms hold every start while the pool is over its weekly pace or every account is at its stop (`account-usage.mts:121` to `:134`). The weekly reserve is 10 percent by default (`host-capacity.mts:34`). An exit 1 ends the run's starts (`orca.md:90`). A pick keeps a want for about two sweeps (`host-capacity.mts:192`). A start held by its own usage keeps none (`host-capacity.mts:338` to `:339`). Maintain, re-check and fix starts have no want or due record, and a refused weekly maintain run waits a week (`bot-upkeep.md:11`). `SOUL.md:23` lets a run wake the next one by a one-time automation, so bots made their own retries. On one day the five project bots held 19 one-time automations outside the setup plan. Nine of them are named as a retry or a wait for usage room.
- **Protects.** Spend, the owner's own room on the accounts, and the machine. Risk class: elevated for the change, as the precheck still decides each start.
- **Smallest change.** A refused start records a due entry in the state folder (`state.mjs`), and catch-up starts it once the host limit admits it. While a usage term holds the limit at 0, the pick precheck skips new picks. It still exits 0 for an unread builder result, which starts no worker. That saves a bot run every 30 minutes per bot while no result waits. The reserve and the pace stay as they are.

### 3. Approval binding after a branch update

- **Rule.** `approve.mjs` pins the approval to the reviewed head by `commit_id` (`approve.mjs:92` to `:93`). `merge.mjs` takes the reviewer's latest review whose `commit_id` is the reviewed head (`merge.mjs:173` to `:178`). A strict merge updates the branch after the approval with a merge of the default branch (`bot-project.md:29`, `merge.md:42` to `:48`). The `clean-merges` pin accepts that new head.
- **Evidence.** On CedarLoom/orca-cswap#17 the approval's body names `84e59fa`, the reviewed head. GitHub now reports its `commit_id` as `18ffc87`, the merge commit of the branch update. So `merge.mjs` found no review of the reviewed head and stopped. A second review and approval of `18ffc87` followed before the merge. GitHub documents that an approval survives a push that leaves the diff unchanged and is dismissed when the diff changes ([GitHub: About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches#require-pull-request-reviews-before-merging)). That GitHub then moves the review's `commit_id` to the new head is unverified in its docs; CedarLoom/orca-cswap#17 shows it.
- **Protects.** No code lands that no approved review read. Risk class: critical: a wrong match merges an unreviewed head.
- **Smallest change, issue.** `approval()` in `merge.mjs` also takes the reviewer's latest review whose body is exactly `CedarLoom review: approved at <reviewed head>`. Its state is APPROVED, or COMMENTED on the bot's own pull request as today. Its body has no edit (`lastEditedAt`, which the comment case already reads). A DISMISSED review still counts as none. The `clean-merges` pin keeps judging what came after the reviewed head.
- **Smallest change, ruleset (owner).** The rulesets also set `dismiss_stale_reviews_on_push` with `required_approving_review_count` 0. A branch update that changes the diff then dismisses the approval, and `merge.mjs` stops. GitHub gates nothing on that approval, while `merge.mjs` and the pin already check the update, so the dismissal adds a stop and no protection. Confidence: medium.

## Evidence and method

- The coordinate skill of cl-orchestration 0.5.0 as installed and on the default branch. The files this note cites are the same in both, but for `policy.md`, `review.md` and `approvals.md`, whose differences touch no rule cited here.
- The policy files on the default branches of the five project bots' 26 repositories (one GraphQL read): 21 files, and 5 repositories without one. Five of the 26 are private and are not named here.
- The bots' briefs: every `SOUL.md` is the coordinate brief under the bot's purpose line. Three are an older copy of the brief, which differs in the security alert row and the memory rule, and in no rule cited here.
- Orca's automation list of the day: 64 automations, 19 of them one-time automations outside the setup plan.
- GitHub: the reviews and timeline of CedarLoom/orca-cswap#17; the branch rules of CedarLoom/cedarloom and CedarLoom/orca-cswap; the review threads of the last 40 pull requests of CedarLoom/cedarloom.

## Not checked

- Whether every one of the 9 retry automations followed a host limit refusal.
- How often a branch update moves or dismisses an approval: one case was read.
- The branch rules of the repositories other than CedarLoom/cedarloom and CedarLoom/orca-cswap.
