# The review loop

Before it pushes, the session that built a change has fresh reviewers check it and fixes what they find, in the fix rounds its risk class allows: `flow.gates` of the config, on the `CedarLoom gates:` line of `config.mts --roles` and of a worker's brief. `review.mts run` enforces them for the reviewers it runs; a reviewer subagent follows the workflow skill. A branch's own `cedarloom.json` counts in its session, never below your user and local config, and the watcher leaves a change to that file to you. This page states how reviewers run, which findings count, how the session fixes or answers each, and what remains for you. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts#the-review-loop).

The skill text is what agents load: [reviewers.md](../plugins/cedarloom/skills/workflow/references/reviewers.md), [review-findings.md](../plugins/cedarloom/skills/workflow/references/review-findings.md) and the agents [review](../plugins/cedarloom/instructions/agents/review.md) and [recheck](../plugins/cedarloom/instructions/agents/recheck.md). The verify agent checks research answers a critical change builds on ([Research](workflow.md#research)). Which reviewers run is set in `models.review` ([Reviewers](plugins/index.md#reviewers)). What each agent runs: [Agents](plugins/index.md#agents).

## Review against specs (Experimental)

Set `"reviewSpecs": "specs"` in `cedarloom.json`. Write what the system should do and why. A Markdown file mirrors the file or folder it covers, so a change to `src/cli.ts` loads only `specs/src.md` and `specs/src/cli.ts.md` when present. Specs count from the merge base, so a change cannot bring the spec that covers it: commit specs before the change. Without `reviewSpecs` the check is off. The lookup in `review.mts before` reads matching Git blobs (each up to 64 KiB) and gives reviewers the links for each changed path.

Reviewers cite a rule or spec for each approval and finding. They identify new commands, options, keys and APIs, including those added by a bug fix. Each verdict with `--findings` must say one of two things: `--surface <path>` for each path that adds such public surface, or `--no-surface` where none does. Without either, `review.mts verdict` refuses the call, names both options and records nothing. The judgement stays with the reviewer: no script checks that the statement is right. A recheck states it for the whole change, not for the fix alone. A `--surface` path without a matching spec yields `needs-human`, unless the same verdict has Blocking or Important findings: it stays a fail, and the fix round runs first. For another gap in intent use `--needs-human "<missing rule or spec>"` in place of `--findings`. The watcher routes that verdict to the configured owner label (default `cl:needs-human`) and leaves the merge to a person. A covered change passes or fails on its findings. A `needs-human` verdict holds until a push changes the head, the repository's owner login or a `trustedAuthors` login removes the `needs-human` label (an owner approval of the head: the verdict then counts as a pass; a removal by the watcher's own login or by another login, or one the forge names no actor for, counts for nothing, and a watcher that runs as the owner cannot tell the two apart, so it never clears this way) or the owner merges by hand. A void review still needs another run.

The verdict line holds the statement as `surface`, and `cedarloom run show <id>` prints it. The pull request names it per reviewer: the watcher adds and updates the section `New public surface` in the pull request of a flow run, and a session that writes its own pull request names it in the body. What a review follow-up declares is in its run alone.

For a spec change the session posts a short summary of the behavior and its purpose in the pull request body.

## When it runs

| Flow | Review | Fix | Review of the fix |
|---|---|---|---|
| default (low, medium, high) | once, each reviewer | 1 round | each reviewer that raised a finding, only after the round fixed a Blocking finding or rejected a finding |
| critical | once, each reviewer, deeper and with a security pass | up to 2 rounds | one scoped recheck per round, always |
| low or medium that `behavior-free.mts` passes (plain prose nothing follows, runs or reads), without a security review | skipped | skipped | skipped |

The table shows the defaults: `flow.gates` sets the review, security pass, fix rounds and recheck of each risk class ([Keys](watcher/config.md#keys)).

The flows themselves: [Risk classes and flows](workflow.md).

## Reviewers

1. **Brief**: each reviewer gets the same brief. It holds the task, its acceptance rows where it has them, the rules (`AGENTS.md`), the diff range, the repository's path and the findings format. `review.mts before` adds the context of the project's [`review.before`](watcher/config.md#flowpoints) steps to it first; at critical, a step that fails stops the review ([Reviewers](plugins/index.md#reviewers)).
2. **Run**: independent reviewers run in parallel. A headless session, such as a worker, starts them as foreground subagents in one turn and never ends its turn while one runs: the session ends with the turn and stops them ([The plain provider](providers/session.md#the-plain-provider) resumes such a worker once).
   - A Claude reviewer is a fresh review subagent on the reviewer's model and effort. On the agents that have one ([Agents](plugins/index.md#agents)), its pass over the code is, with [`flow.reviewCommand`](#review-command) `true`, the built-in code review at level `high`, with a security review only where the class's `securityReview` is on; it makes no second pass of its own unless its brief asks for one, as it does for security there. Without an `origin` remote and no range in the brief, it skips the built-in review and makes the pass itself. Where the security review cannot cover the brief's range, the reviewer makes that pass itself and says so. An agent without the plugin's agents briefs a general subagent with the agent's lines.
   - Any other reviewer runs its run line in a new, empty temporary folder that holds the brief, the path of the checkout under review and then the diff in `review.txt`. The session runs all of them in one call, `review.mts run`, in the same turn as the subagents ([Reviewers](plugins/index.md#reviewers)). A `command` reviewer's run line pipes `review.txt` into `sh -c` with the command. A Claude Code or Codex candidate's run line gets `review.txt` as its stdin; an Antigravity one reads the file. Its output is its findings. The folder keeps the repository's own tool settings out of the run but is no sandbox: a `command` reviewer runs with your permissions.
3. **Cannot run**: a reviewer whose tool is missing or logged out, or whose run exits non-zero or ends without a review, hands over to the next candidate of its grade or list (`review.mts run` again with `--skip '<its candidate>'`, its name as the call printed it, or `--skip <its agent>` for an unnamed default review agent or the whole agent), and the report names the reviewer, its error and who took over. Critical work, or a reviewer with no candidate left, stops the flow: the session asks, naming the reviewer and its error. An unattended worker writes that as its question ([result file](providers/session.md#result-file)).
   - A vendor at its usage limit, or a model its agent refuses at run time, never blocks: its candidate hands over to the next one, and a reviewer with none left runs no review. The flow goes on with the reviews that ran, and the pull request body names each skipped reviewer and its reason.
4. **Void**: a review whose context was compacted reports itself void. It reruns as parts, one fresh reviewer per part.

Default: one reviewer on the grade `frontier`, `opus` at effort `high` on Claude ([Model map](plugins/index.md#model-map)).

What a review subagent checks:

- The rules and the repository's `docs/agents/review-checklist.md` as the start of the range has them, so a change cannot loosen the rules that judge it.
- The diff against the task: each requirement built, each acceptance row marked met or not met (met only when a check proves it), and every changed line traced to the task.
- Without a built-in code review: the connected code (callers, tests, fixtures, configuration and docs the change must reach).
- The instrument of each acceptance row CI does not run.
- Every claim of the implementer (report, commit message, pull request body, code comment) against the code; a claim it cannot verify it marks unverified.

Example: a Claude reviewer and a Codex reviewer review the same diff in parallel. Their findings come back as `claude-1`, `claude-2` and `codex-1`.

## Review command

A review and a security review step of a [flow run](watcher/index.md#flow-runs) have the change read by the step's skill, `flow-review` or `flow-security-review`, or, where you choose it, by the agent's own review command. The command each agent has:

| Agent | Review | Security review |
|---|---|---|
| Claude Code | `/code-review high --include-nits --include-pre-existing <base>...HEAD` ([docs](https://code.claude.com/docs/en/code-review-local)) | `/security-review`, against origin's default branch, where the change starts there, else the skill ([docs](https://code.claude.com/docs/en/commands)) |
| Codex | `codex exec review --base <base>` ([docs](https://developers.openai.com/codex/cli/reference)); under a container sandbox the skill. A worker of the plain or terminal provider adds `--dangerously-bypass-hook-trust`, as it runs with it ([Command](providers/session.md#command)) | the skill |
| Copilot CLI | its `code-review` agent, which `/review` runs ([docs](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference)); untested live | its `security-review` agent; untested live |
| Antigravity, OpenCode | the skill | the skill |

- **Choose.** `flow.reviewCommand` `true` has the command read the change where the table names one; by default the skill reads every change. A step's own `"reviewCommand": true` or `false`, in the template or in the flow editor, wins over it. Only your user or local config sets it: a project config that differs from them is refused. The setting reaches the steps on the two skills above; a step on a skill of yours runs the command only with its own `true`. In your own session, only `true` puts the built-in review commands into the reviewers' briefs.
- **Findings.** The command's answer is no verdict. The step's worker saves it word for word to `.cedarloom/review-command.md`, checks each finding at its file and line, ranks it by the severities below and records its verdict as every reviewer does. The run's journal keeps the answer (kind `review-command`).
- **No answer.** A step told to run the command fails without that file, or with a blank one, whatever verdict its worker recorded. An answer that is an error, or that says the change could not be read, counts as none: the worker runs the command once more, then records a `void` verdict, which fails the step, whatever other reviewers say. No step falls back to the skill once its command ran.
- **A command the change could steer.** The skill reviews in place of the command where the change, or a file left untracked in the worktree, adds to or changes the folders whose files can replace the command by its name: `.claude/skills` and `.claude/commands` for Claude Code, `.github/agents` and `.claude/agents` for Copilot CLI. What the base branch holds there counts as the repository's own choice; a link there means the skill.
- **Usage limit.** A review step told to run the command continues on its own agent alone, as no other agent has that command.

## Findings

Each finding has one entry: id (`<reviewer>-<n>`), file and line, severity, evidence and proposed change.

| Severity | Means |
|---|---|
| Blocking | wrong behavior, a security defect, data loss, an acceptance row unmet, a stopgap or a deferred asked-for part without the owner's yes |
| Important | a likely defect, or one of the kinds listed below |
| Minor | style, naming |

Important also covers:

- a missing test the project's test rule calls for;
- a check (test, threshold, budget, lint or review rule, CI) loosened together with the code it judges, unless that is the pull request's stated goal.

Unless the repository's instructions allow it, Important also covers:

- a guard for a case that cannot happen;
- a layer or option for one user that the task does not call for;
- a parallel copy of existing logic;
- code under a new test that reaches for time, randomness or I/O directly;
- in code the change writes, a second source of truth, or a use of another module's internals past its interface;
- dead code the change adds, or code it makes unused.

- The severities, this format and the two rules below are in [review-findings.md](../plugins/cedarloom/skills/workflow/references/review-findings.md), which every reviewer's brief carries and the flow steps' skills read, so each ranks its findings the same way.
- A reviewer leaves out a finding without a failure scenario. Three kinds stay: a Blocking finding, one on validation where data enters, and a missing test the project's rule calls for.
- A defect the change neither made nor exposed is a follow-up, not a finding, unless it is Blocking. A Blocking one stays a finding tagged Pre-existing.
- The review also lists follow-ups, the claims it could not verify and what it did not check.

## Real or not

The session checks each finding at its file and line before it acts.

- A finding is real when a failure scenario holds there: the inputs or state, and the wrong result.
- It is also real when it breaks a written rule: `AGENTS.md`, `CLAUDE.md`, rule files, the workflow skill or the change's spec.
- A nit, a style preference, a "consider" or a rule from an outside style guide is not real.
- Duplicates (the same defect at the same file and line) drop; the entry with the highest severity stays.
- The session takes or rejects each finding with a one-line reason.
- `review.mts findings` runs the project's [`review.findings`](watcher/config.md#flowpoints) steps on the findings taken: each may raise a finding to Important or Blocking, never lower one, and the session takes the raise.
- The report and the pull request body list the findings taken and rejected, per reviewer.

Example: a reviewer reports "the parser accepts an empty name". The session finds the check at the cited line, writes an input that passes it, and takes the finding. The session rejects a second finding, "consider a map instead of a switch", since it has no failure scenario.

## Fix rounds

- A round fixes the real Blocking and Important findings of all reviewers in one fix.
- In the standard flow, each reviewer that raised one of them then reviews the fix diff. Per finding it says fixed or not fixed, with evidence at its file and line. It reads the rules and the review checklist as the first review's base has them, and a new finding counts only on a line the fix changed. The default flow runs one round, rechecked only when it fixed a Blocking finding or rejected a finding (the table above).
- In the critical flow, a fresh recheck subagent reads only the fix range and the code it calls or that calls it. Per earlier finding it says fixed, not fixed, or dropped, and it drops one only with evidence at the cited line or in command output.
- A new finding of the recheck counts only on a line the fix changed and with a failure scenario. A defect on an unchanged line is a follow-up, unless it is Blocking.
- The recheck reads the rules and the review checklist as the start of the reviewed range has them, not the fix range's start.
- A recheck whose context was compacted reports itself void.
- A verdict or finding it did not verify by running or reading the code carries a confidence.
- The recheck runs on the verifier ([Model map](plugins/index.md#model-map)).
- A watcher follow-up worker runs one recheck on its own commits in place of this loop, on the agent file's model, only on a pull request whose flow reviews and that no review follow-up covers; a critical fix runs the critical flow instead ([Follow-ups](watcher/follow-ups.md#follow-ups)).

## The review loop of a flow

A [flow template](workflow.md#the-standard-flow) of your own can hold a review loop: it reviews the whole change, fixes what the review found, and reviews the whole change again, until a round finds nothing or the rounds are used up. Its first review step names it with `loop`; `rounds` is 1 to 10, 3 by default (`"loop": {}`).

```json
{ "id": "review", "kind": "skill", "skill": "workflow", "writeAccess": "read-only", "role": "review", "modelRole": "review", "loop": { "rounds": 3 },
  "transitions": { "approved": "security", "findings": "security-findings", "escalated": "left", "fail": "failed" } },
{ "id": "security", "kind": "skill", "skill": "workflow", "writeAccess": "read-only", "role": "securityReview", "modelRole": "review",
  "transitions": { "approved": "gate", "findings": "fix", "escalated": "left", "fail": "failed" } },
{ "id": "security-findings", "kind": "skill", "skill": "workflow", "writeAccess": "read-only", "role": "securityReview", "modelRole": "review",
  "transitions": { "approved": "fix", "findings": "fix", "escalated": "left", "fail": "failed" } },
{ "id": "fix", "kind": "skill", "skill": "workflow", "writeAccess": "workspace", "role": "fix", "transitions": { "ok": "review", "fail": "failed" } },
{ "id": "left", "kind": "end", "writeAccess": "read-only", "outcome": "escalated" }
```

- A template holds one loop, outside parallel branches, with one review step, one fix step that writes and goes back to it by `ok`, and no recheck step. Script steps and one security review on each way may stand between the two. Each of its review steps needs an `escalated` transition to an end with the outcome `escalated`.
- The class's gates stay the minimum: the loop runs at least one round more than the class's `fixRounds`, a security review where the class asks for one, and a class whose `review` is 0 leaves the loop out. The loop counts its fixes by its rounds, not by `fixRounds`. The last round has no fix.
- Before a round's review the watcher checks that the ticket is not [closed or taken elsewhere](plugins/github.md#stale-work), pushes the head and opens the run's pull request where there is none. While the loop runs, the poll leaves the pull request alone.
- The watcher posts the Blocking and Important findings of a round as one review with a comment on each line. A finding on a line the diff does not show goes on the first changed line of its file and names its own line; one on a file the pull request does not change goes in the review's text. On a host other than GitHub the findings are one comment.
- `reviewFindings` ([Keys](watcher/config.md#keys)) holds here too. Under `"summary"`, a finding on security, by a security review or on a [sensitive path](watcher/follow-ups.md#sensitive-paths), in this round or an earlier one, gets no line comment: the review names its id, severity and file, and the answer to it leaves out its reason. The fix and the next review get the full text.
- The fix answers each finding: fixed, or rejected with a reason. A finding without an answer fails the step, and so does one answered as fixed without a commit. The watcher posts each answer in the finding's thread once the head is pushed, and resolves the thread. An answer the thread refuses goes in a comment. On Azure DevOps the comments of a round's findings and of such answers are threads too, and the watcher resolves them once the round is answered, unless a person's text there is one the fix did not get, or is there beside a rejected answer.
- The fix also gets the open review threads of people whose text counts ([Trusted text](#trusted-text)). A fixed one is answered and resolved. A rejected one is answered and stays open, as does any thread a person wrote in whose finding is rejected, or that a person wrote in while the fix worked: the next round's fix gets that text.
- Each review is a new worker, whose brief lists the findings so far and the threads of the last fix with their answers. It reports a rejected one again only with a new case, under its old id.
- The loop ends the run `escalated`, with the reason in `cedarloom run show`, when it used up its rounds, or sooner: a finding is still there after its fix, came back in a later round, is reported again without a new case, or is reported after a second rejection. The pull request then goes to you, or at `autonomy.level` `"full"` stays open and unmerged. A reviewer that gives an old defect a new id is not noticed; the rounds still bound the loop.
- A post that fails on a server error, a lost connection or a rate limit is tried again on the next poll. Findings or a comment of answers that the host refuses, and a pull request closed or merged meanwhile, end the run `failed` with the reason.
- A run that ends in its loop otherwise than well, as one that failed or that you cancelled, leaves its pull request to you: the watcher does not merge or follow up the head it last pushed until you take its `needs-human` label off, which a watcher under your own login cannot tell from its own doing. A head you push goes on by the usual rules.
- A fix that raises the run's class goes on at the next round's review, under the gates of the new class.
- Where a gate sends a new head back to the review, the rounds are counted anew, and the findings so far stay known.

The app shows the rounds, their findings and their tokens on a task's [Runs tab](../site/docs/app/web-ui.mdx#tasks).

Example: round 1 finds `r1-1` and `r1-2`. The fix changes the code for `r1-1` and rejects `r1-2` with the line that guards it. Round 2 knows both answers, finds nothing, and the run goes on to its gate.

## Verdict freshness

Each review records a verdict on the tree it reviewed ([Reviewers](plugins/index.md#reviewers)). For a new head of the pull request, `packages/config/src/verdict.mts` decides what that verdict is worth. It merges the default branch's moves since the review into the reviewed tree (`git merge-tree`, the review's merge base as the merge base) and compares the result with the head's tree. The merge and the comparison run without the tree's attributes and with fixed merge and diff settings, so neither a merge driver, the repository's git config nor its `.gitmodules` can change them; a repository with its own attributes file (`.git/info/attributes`) gets a review.

- **carry**: the merge had no conflict and the trees are the same, so the head only merged the default branch. The verdict holds for the head.
- **recheck**: some files differ, by a new commit or a conflict resolution. A recheck of those files suffices when every conflicted file is among them, their changed lines are at most `flow.recheckShare` (0.25 by default) of the pull request's changed lines outside lockfiles, none of them is a sensitive path ([Sensitive paths](watcher/follow-ups.md#sensitive-paths)), and each is a text file whose mode stayed: a binary file, a mode change, a link or a submodule needs a review. A lockfile (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`, `Gemfile.lock`, `composer.lock` or `go.sum`, in any folder) does not count in the pull request's changed lines, so a large lockfile diff cannot keep a new code change under the share; a moved lockfile still counts among the moved lines.
- **review**: any other case, also at `flow.recheckShare` 0 and when the clone cannot read the reviewed tree or the head. The head needs a full review.

A project config may only lower `flow.recheckShare` ([Keys](watcher/config.md#keys)).

## Growth

A fix round can make a change much larger than the one that was reviewed. After each round's commit the session, or the worker of a follow-up on review text, runs `skills/workflow/scripts/growth.mts <base> <head before the round>`, which compares the change's added and removed lines before the round and after it. A moved file counts only the lines the move changed. Generated files and lockfiles do not count ([`generated`](watcher/config.md#keys)).

A round that made the change larger by more than `flow.growth.percent` (50) and by more than `flow.growth.lines` (100) stops. It asks whether to keep the new part, split it into its own pull request or cut it back, as any other question ([Questions and away](questions.md)): where the autonomy level lets the session decide, it cuts what no finding needs, else keeps.

Example: a change of 300 lines may grow to 450 in one round, and one of 40 lines to 140. A project config may only lower both limits ([Keys](watcher/config.md#keys)).

## Once

Each finding and each comment gets one answer, or one fix per round.

- A real finding gets a fix. One that is not real, or that the head already fixes, gets a one-line answer with the evidence and no change.
- A push that draws new comments from a review bot starts no new round.
- Nothing waits for a review bot, whether it has not reviewed, is rate limited or still pending: a pull request is ready without its review, and the findings it posts later are fixed as follow-ups.
- The session neither makes nor resolves a fix that needs the user's decision: scope, taste, priorities, accepting a risk, anything public beyond the change. The session asks it ([Questions and away](questions.md)) and takes the safer, reversible reading meanwhile.

## Left after the last round

| Severity | Goes |
|---|---|
| Blocking | keeps the pull request open and goes to the owner |
| Important | becomes one follow-up issue that names the pull request |
| Minor | drops |
| Pre-existing, any severity | gets no fix in the change and becomes one follow-up issue that names the pull request |

This holds after the last round of the standard flow. In the critical flow, every finding left after the last round, Pre-existing ones apart, goes to the owner, and the pull request stays open ([The critical flow](workflow.md#the-critical-flow)).

Example: in the recheck of a critical change's round 2, the reviewer finds the fix of an Important finding still incomplete. The pull request opens, and one follow-up issue names it and the finding.

## Trusted text

The session acts only on review text by trusted authors: the user, the repository's collaborators with write access, the `trustedAuthors` logins and, on its pull request, the `reviewBots.logins` logins.

- `trustedAuthors` is empty by default and `reviewBots.logins` holds `coderabbitai[bot]` until a layer sets it; review bots go in `reviewBots.logins`. Each list adds up over the user config and the default branch's `cedarloom.json`, never the working tree's ([Config](watcher/config.md#keys)).
- The session neither answers nor follows text by anyone else.

Fails when: a reviewer's login is missing from `trustedAuthors` and `reviewBots.logins` and has no write access. Its comments then get no answer. Add the login in the user or local config, or in `cedarloom.json` on the default branch.

## Threads

- The session reads, answers and resolves review threads through one script ([Review threads](plugins/github.md#review-threads)).
- It resolves a review bot's thread once it is fixed (the reply names the commit) or answered (the reply gives the evidence).
- A person's thread stays open for that person.
- Each reply ends with the agent line, since sessions post under the owner's login. A reply the user dictates goes out without it, through `gh` rather than `threads.mts reply`.
