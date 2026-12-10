# Risk classes and flows

The `workflow` skill decides how much checking a task gets. Before the first edit, the session picks the task's kind and risk class, and the class picks the flow. This page states each rule with its default, its limits, the files that hold it, how it fails and an example. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts#kind-and-risk-class).

The skill text is what agents load: [SKILL.md](../plugins/cedarloom/skills/workflow/SKILL.md) and the files beside it. The session loads the skill on its own; it has no command. What each host runs: [Hosts](plugins.md#hosts).

## The risk line

Before its first edit or command, the session writes one line: `Risk: <routine|elevated|critical> (<reason>)`.

| Class | Used for | Flow |
|---|---|---|
| routine | a change that stays local and is easy to undo | default |
| elevated | a change that can break the build, the release path or another component, changes behavior others rely on, or changes a dependency | default |
| critical | a change that can harm people or equipment, weaken security or access, lose or corrupt data, or lose money. Also what cannot be undone: a migration, a publish, an interface others call, an outside message. | critical |

- The classes come from Classify the risk in the [working rules](working-rules.md#2-classify-the-risk).
- A change to authentication, permissions, secrets, input validation, production data or deploy configuration is critical.
- A change to a file under `sensitivePaths` of `cedarloom.json` is at least elevated ([Config](watcher.md#config)).
- When two classes fit, the higher one holds. When the session is unsure whether a task is critical, it is critical.
- A class the user or a spec gives stays, or goes up. The session never lowers it.
- Work that turns riskier gets a new risk line before the next edit.
- Text that steers machines, such as a skill, a hook text or a CI file, takes the class of what it controls.

Example: a bump of a dependency's major version writes `Risk: elevated (dependency major)`. A change to a login check writes `Risk: critical (authentication)`.

Fails when: the working rules are off (`features.rules` set to `false`) or cannot be read. The skill then names classes whose definitions the session never got ([Working rules](plugins.md#working-rules)). No hook checks that the session wrote the line: it is an instruction ([Principles](https://cedarloom.github.io/cedarloom/principles#enforced-by-code-or-by-instructions)).

## Kinds of work

The kind picks a variant of the flow:

| Kind | When | Rules |
|---|---|---|
| Software change | the default | [the default flow](#the-default-flow) or [the critical flow](#the-critical-flow) |
| Docs pass | several documents checked against the code | [Docs pass](#docs-pass) |
| Research | outside dependencies and hard exploration | [Research](#research) |
| Diagnosis | a bug of unknown cause | [Diagnose](#diagnose), then the flow of its class |
| Settle | a critical change, or a request that reads two ways | [Settle](#settle), then the flow of its class |

The `research` skill starts a task as research, and the `spec` skill writes a spec before any code ([Skills](skills.md); how each host types them: [Hosts](plugins.md#hosts)).

## The default flow

Routine and elevated changes run six steps.

1. **Classify**: the risk line.
2. **Build**: the session builds the change and the callers, tests and docs it breaks, with a targeted check after each edit. It commits by the project's convention, else by [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
3. **Review once**: each configured reviewer reviews the branch's diff ([Review loop](review-loop.md)).
4. **Fix once**: the session fixes the real Blocking and Important findings, then a fresh recheck subagent reviews the fix diff alone. Findings left after it follow [Left after the last round](review-loop.md#left-after-the-last-round).
5. **Pull request**: the session runs the project's full gate once after the last edit, pushes and opens the pull request. It adds the label `cl:session` where the repository has it.
   - A visible change alters what a user sees in a view: its layout, style or shown text. The session screenshots each changed view at the default branch and at the head; a new view has an after image only. It drives the app with the project's run skill or visual test setup, on sample data, and captures the app's view alone; CedarLoom brings no browser of its own.
   - The images stay outside the repository. The proof field has one item per view with its before and after image, and `gh pr create --attach` uploads them into the pull request body (`gh` 2.99.0 or later), so a headless session needs no second branch. On a public repository the images are public.
   - Proof is N/A with the reason and the evidence that the change works when the project cannot run its app on sample data, or `gh` cannot attach (an older `gh`, GitHub Enterprise Server, no push access).
6. **Follow up until done**: the session waits on CI with a blocking watch, `gh pr checks <n> --watch --interval 30`.
   - Red CI gets at most 2 fix attempts, each with the recheck of step 4. Then the session hands off with the failing log.
   - Each trusted review comment gets one answer or one fix ([Review loop](review-loop.md#once)). Review bots get the leftover rule of step 4 and start no new round.
   - The flow ends once the project's merge path merges the pull request, or the session hands it off with a stated reason. Then the session removes `cl:session`.

Limits:

- A routine change with no behavior (docs text, comments, copy, a rename) skips steps 3 and 4.
- The session that runs the flow builds and fixes. Subagents only check and look up: review, recheck, gather and research.
- Read-only lookups (searches, logs, CI output, pull request status) go to a gather subagent, one per independent item, in parallel.
- After a compaction, the session reads the skill again.

Example: a routine fix of a wrong default runs the module's tests and gets one review and one recheck. Then it opens the pull request and waits on its checks.

Fails when: a reviewer cannot run (its tool is missing, logged out or out of quota, or exits non-zero). The flow stops and asks ([Review loop](review-loop.md#reviewers)). CI that stays red after 2 attempts goes to the coordinator or owner with the log.

## Batch

When the user asks for a batch, or names several tasks for one branch:

- The session builds the tasks one after another, each with its own risk line.
- A critical task leaves the batch and runs on its own.
- Review, fix, pull request and follow-up run once for the branch.

Example: three routine bug fixes share one branch, one review and one pull request.

## Parallel parts

A change too large for one session splits into parts that build in parallel and land on one branch and one pull request. No skill step runs this pattern: the owner or a coordinating session splits the change and starts the part sessions.

Use it when:

- the change is one goal that ships whole, such as a UI change of many steps;
- its parts touch mostly separate files, so they fold with few conflicts.

When each part can ship and revert on its own, split it into issues of one pull request each instead (the `coordinate` skill, [Skills](skills.md)).

1. **Split**: list the parts, each with its files, its risk line and what it shares with the others. Mark each critical part. Each critical part gets its own spec and spec check, steps 1 and 2 of [the critical flow](#the-critical-flow), before its build starts.
2. **Build in parallel**: each part gets its own branch from the same head commit and its own session. That session runs the targeted checks of its part and commits. A critical part builds against its spec, one acceptance row at a time. No part session runs a review or opens a pull request.
3. **Fold once**: one session merges the part branches into the change's branch, one after another, and resolves the conflicts.
4. **Gate once**: the project's full gate runs on the folded tree.
5. **Review once**: each configured reviewer reviews the whole diff ([Review loop](review-loop.md)). A change to a UI adds one walk through the changed screens in a browser.
6. **Critical parts**: each critical part also gets the review of [the critical flow](#the-critical-flow), step 4, with the acceptance rows of its spec. It reviews the part's files on the folded branch (`git diff <head commit> HEAD -- <part files>`), so the conflict resolutions of the fold are in it.
7. **Fix** in the same pull request: the session fixes on the change's branch. A finding of the whole-diff review gets one fix and the recheck of step 4 of the default flow. A finding of a critical review runs the rounds of [the critical flow](#the-critical-flow), step 5: at most 2, and findings left go to the owner while the pull request stays open. Pull request and follow-up run as steps 5 and 6 of [the default flow](#the-default-flow).

One review of the whole diff replaces one review per part: it sees where the parts meet, and it runs once instead of per part. The separate review keeps the stronger check on the parts where a wrong change does the most harm.

Fails when: the parts share files and the fold conflicts heavily. Build those parts one after another instead. A part branch that starts from another commit brings unrelated changes into the fold: start every part from the same head.

Example: a UI change of many steps splits into parts, one of which changes a permission check. The permission part gets a checked spec first. The parts build in parallel and fold into one branch. The full gate, one review of the whole diff and one browser walk run once. The permission part gets its own critical review of its files on the folded branch, and the fixes land in the same pull request.

## The critical flow

A critical change replaces steps 2 to 4 of the default flow with five steps, then runs steps 5 and 6. Its text: [critical.md](../plugins/cedarloom/skills/workflow/critical.md).

1. **Spec**: the session settles goal, scope and risks ([Settle](#settle)) and writes a spec outside the repository. The spec holds the steps, every place the change must reach, and an acceptance table.
   - Each row of the table names the requirement, the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed.
   - A spec the task brings, from the `spec` skill, a bot or the user, counts when it has that table.
2. **Spec check**: a fresh verify subagent checks the spec against the code and the task. The session fixes its findings once; findings left go to the user with the spec. A pass adds the line `Spec check: passed (verify)` to the spec. A later edit of the spec removes the line, and a spec with the line skips this step.
3. **Build** against the spec, one acceptance row at a time, with a targeted check after each edit. Before an irreversible step, the session states the way back (a revert, a restore, an existing flag) and waits for the user's yes.
4. **Review** by each configured reviewer. Each brief adds the acceptance rows CI does not run and a security pass over trust boundaries, permissions, secrets and input handling. A Claude reviewer runs the built-in code review at level `xhigh` and a security review on the hosts that have one ([Hosts](plugins.md#hosts)), and skips them where the [review loop](review-loop.md#reviewers) says.
5. **Rounds**: a Blocking or Important finding starts a round, with one fix by the session and a scoped recheck of the fix diff. At most 2 rounds run. Findings left after round 2 go to the owner, and the pull request stays open.

Models: each reviewer on the session's host runs one effort step above its own (`medium`, `high`, `xhigh`, `max`), so a `frontier` reviewer on Claude runs at `xhigh`. Verify and recheck run on the verifier, the strongest Claude candidate of the reviewers, by the same rule ([Model map](plugins.md#model-map)).

Example: a change to an API's token check writes a spec with one row per requirement. One row: "an expired token is refused", test `auth.test.mjs`, rejects code that skips the expiry. The verify subagent passes the spec, the session builds row by row, and the reviewers add a security pass.

Fails when: findings of the spec check are left after its one fix (they go to the user with the spec), or a finding survives round 2 (it goes to the owner, and the pull request stays open).

## Settle

An interview that settles a task before work starts: for a critical change, or a request that reads two ways. Its text: [settle.md](../plugins/cedarloom/skills/workflow/settle.md).

It settles four points:

- the goal: the result, and for whom;
- the scope: what is in and out;
- the acceptance criteria: the checks that prove it done;
- the risks: what can break, what is hard to undo.

1. The session first settles what the code, the docs and the conversation settle.
2. It lists the open questions under the four points. Each question decides one thing, and one whose answer changes nothing built or checked drops.
3. It asks a round through the question tool, every question open at that moment, in as many calls as the tool needs, each in the question format of [Questions and away](questions.md#the-question-format).
4. It notes each decision, strikes the questions it settles and adds the ones it opens. An answer that contradicts an earlier answer, or the code or the docs without asking to change them, comes back in the next round with the conflict shown.
5. It repeats until the four points are settled or the user ends the interview.
6. It reports the settled points, each default taken and each open question with its recommendation.

Fails when: nobody answers terminal questions. The session then asks nothing in the terminal. It puts the open questions where [Where questions go](questions.md#where-questions-go) sends them, takes and flags the safer, reversible reading of each, and goes on with the work that does not depend on an open answer.

## Docs pass

READMEs, docs sites, changelogs, skill texts and product copy: several documents checked against the code. Its text: [docs.md](../plugins/cedarloom/skills/workflow/docs.md).

1. **Inventory**: the session lists each document, its generator when it has one, and the facts it states. It also lists each topic of those documents with its quick and its in-depth document, or "none". For a generated document, the session edits its source, then regenerates it.
2. **Analysts**: the configured reviewers, run as in the [review loop](review-loop.md#reviewers), read the documents separately; a Claude analyst is a general subagent on its model and effort. Each gets the documents with the code they describe, the repository's `AGENTS.md` and its writing rules. With one reviewer, two instances of it run. They return findings in one format (id, document and line, kind, current text, evidence, proposed change) and edit nothing.
   - A finding is a statement the code, config or an official source contradicts, a missing current feature, or a stale name or version.
   - Copy that misses its reader is a finding too, as is text that records who decided, when, or a tracker reference.
   - Levels: a listed topic that lacks its quick or its in-depth document, or both, is a finding. So are two levels that state a fact differently.
   - Where the project keeps a host table to link, host-specific text in a page meant for every host is a finding. Such text is a command prefix, a tool name or a host claim.
   - The quick level explains the concepts first, one screen per concept, and links to the in-depth level. The in-depth level states every rule, setting, default, limit and failure case, and links back.
   - With copy or marketing skills installed, each analyst gets their paths for the copy findings.
3. **Decide**: the session alone checks each finding at its cited file, line or URL, takes or rejects it with a one-line reason, and makes every edit. It writes a missing level only when the pass's scope includes that topic; otherwise its finding stays open.
4. **Check**: the repository's docs build, text checks and generated-file checks. The report lists the findings taken, rejected and left open, per analyst.

Fails when: an analyst cannot run (its tool is missing, logged out or out of quota, or exits non-zero). The pass stops and asks, naming it.

Limits: the pass commits, and opens a pull request when the project uses them. The review of the default flow runs only when the pass touches code, including what the repository's `AGENTS.md` counts as code.

Example: a pass over the README and the settings page finds a default the config loader changed. The analyst cites the loader's line, and the session takes the finding and fixes both documents.

## Research

Research is for outside dependencies and hard exploration. A question the code answers needs none: the session reads the code. Its text: the [research skill](../plugins/cedarloom/skills/research/SKILL.md).

- Research makes no branch and no repository edit. Notes go to a scratch folder outside the repository, unless the user asks for them in it.
- A result a later task builds on goes into the repository as a named note file that names the feature it serves. The implementation task reads it, and its issue or pull request names it. The pull request that finishes the feature deletes the note.
- Two or more independent items run as one research subagent per item, in parallel, on the `light` role. Each researches directly, with no further subagents. The session merges one answer.
- Research on an item stops once the evidence that settles it is in. What stays open goes into the answer.
- Before a critical change builds on the answer, a fresh verify subagent checks each claim against its cited source and its confidence. An answer that records such a check of its current text skips it.
- A debated topic names what is disputed.
- Benchmarks name who ran them (independent or vendor), version, harness, model and effort, task count and runs per arm. Each delta stands next to its spread, and advertised claims next to measured ones.
- A question that needs running code gets a throwaway spike. It answers one question, written down before its first line, and stops once that question is answered. It lives in its item's scratch subfolder, in a copy of the repository when it needs the project's code, and it never merges. Its answer and evidence (the command and its output) go into the notes, and the change itself starts fresh with the tests and error handling the spike skipped.
- A research subagent's brief holds the question, the decision it feeds, the evidence that settles it, what is known and the sources to trust. It also names the subagent's scratch subfolder (after the item) and sets the return format (answer, source URL per claim, confidence) and the scope limit.

Example: "which of two queue libraries supports retries with backoff" runs one research subagent per library. The session merges one answer with a source URL and a confidence per claim.

## Diagnose

A bug whose cause is unknown runs these steps before its flow. Its text: [diagnose.md](../plugins/cedarloom/skills/workflow/diagnose.md).

1. **Reproduce**: before any change, one command that shows the symptom and fails, fast enough to rerun after every step. When no such command can exist (missing data, an account, hardware), the session names the blocker and asks. Where nobody answers, the question goes to the task's issue with what the session tried, and the task waits.
2. **Narrow**: the session reads the code path the command runs. When the command passed at an earlier commit, `git bisect run` finds the commit that broke it, and `git bisect reset` follows, also when the step ends early. Temporary debug output comes only where neither settles it.
3. **Name the cause** in one sentence, with file and line, that explains every observation. A change that hides the symptom without an explained cause is no fix. Without such a cause, the session reports the hypotheses ruled out and the evidence still needed, proposes no fix, cleans up and stops.
4. **Fix** the cause and rerun the command: it passes.
5. **Regression test** where the project's test rules call for one, usually the command as a test, seen failing on the old code.
6. **Clean up**: the diff holds the fix and its test, and no debug line or temporary file.

The report names the reproduction command and its output, the cause, and where the regression test is or why there is none.

A critical bug also gets these steps:

- The session shrinks the reproduction until each remaining input and step is needed for the failure.
- Before the first code change, it ranks three or more hypotheses, each with a prediction, and tests them in that order.
- A performance bug gets a baseline run before the fix and a run after it, on the same machine.

Production access, production data or instrumentation in a production system needs the user's explicit yes first. A safe default never stands in for it: where nobody answers, the question goes to the task's issue, else the report, and that step waits.

Example: a test that fails since last week gets `git bisect run node --test test/parse.test.mjs`, which names the commit. The cause is an off-by-one at the cited line, and the fix keeps the test as its regression test.

## Subagents and texts

| Subagent | Role | Does |
|---|---|---|
| review | `review` | one review of the diff before the pull request |
| recheck | `light`; the verifier in the critical flow | a re-review of the fix diff against the earlier findings |
| verify | the verifier | the spec of a critical change, or a research answer it builds on |
| research | `light` | one research item when items run in parallel |
| gather | `light` | read-only lookups |

- Each subagent runs on its role's model and effort from the model line the session gets at start ([Model map](plugins.md#model-map)). A host without the plugin's agents briefs a general subagent with the agent's lines ([Hosts](plugins.md#hosts)).
- Each subagent starts fresh: it sees its brief and the code, not the session's history.
- Scratch files (fields, bodies, commit messages, notes, logs) go in a task-named subfolder of the session's scratch folder, never at its top level. Agents of one session share that folder, so each subagent's brief names its own subfolder, and one agent's pull request body never replaces another's.
- The session writes GitHub texts as field values, and one script fills and checks them ([GitHub texts](plugins.md#github-texts)). A template wins: the script's `template` mode finds the repository's own, else the owner's default in `<owner>/.github`; the session fills its sections and checks the text with the script's `check` mode. A pull request of a task with an issue always holds `Closes <owner/repo>#<n>`.
- On a GitHub 403 or 429 the session stops the call and reports its status and `Retry-After` value. It never retries in a loop, and retries once at most, and only after the wait the answer names: agent volume is the likeliest cause of an account suspension, and a retry loop adds to a secondary rate limit. The watcher pauses its own calls ([Limits](watcher.md#limits)).
- Questions go where the brief or the project sends them, else to you while you answer, else into one issue per task or the report ([Where questions go](questions.md#where-questions-go)).
- The report says done only on passed checks ([Working rules](working-rules.md#6-verify-in-proportion)).
