# Risk classes and flows

The `workflow` skill decides how much checking a task gets. Before the first edit, the session picks the task's kind and risk class, and the class picks the flow. This page states each rule with its default, its limits, the files that hold it, how it fails and an example. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts#kind-and-risk-class).

The skill text is what agents load: [SKILL.md](../plugins/cedarloom/skills/workflow/SKILL.md) and the files beside it. The session loads the skill on its own; it has no command. What each host runs: [Hosts](plugins.md#hosts).

## The risk line

Before its first edit or command, the session writes one line: `Risk: <routine|elevated|critical> (<reason>)`.

| Class | Used for | Flow |
|---|---|---|
| routine | a change that stays local and is easy to undo | default |
| elevated | a change that can break the build, the release path or another component, changes behavior others rely on, or changes a dependency | default |
| critical | a change that can harm people or equipment, weaken security or access, lose or corrupt data, or lose money; also what cannot be undone: a migration, a publish, an interface others call, an outside message | critical |

- The classes come from Classify the risk in the [working rules](working-rules.md#2-classify-the-risk).
- A change to authentication, permissions, secrets, input validation, production data or deploy configuration is critical.
- A change to a file under `sensitivePaths` of `cedarloom.json` is at least elevated ([Config](watcher.md#config)).
- When two classes fit, the higher one holds. When the session is unsure whether a task is critical, it is critical.
- A class the user or a spec gives stays, or goes up. The session never lowers it.
- Work that turns riskier gets a new risk line before the next edit.
- Text that steers machines, such as a skill, a hook text or a CI file, takes the class of what it controls.

Example: a bump of a dependency's major version writes `Risk: elevated (dependency major)`. A change to a login check writes `Risk: critical (authentication)`.

Fails when: the working rules are off (`features.rules` set to `false`) or cannot be read. The skill then names classes whose definitions the session never got ([Working rules](plugins.md#working-rules)). No hook checks that the line was written: it is an instruction ([Principles](https://cedarloom.github.io/cedarloom/principles#enforced-by-code-or-by-instructions)).

## Kinds of work

The kind picks a variant of the flow:

| Kind | When | Rules |
|---|---|---|
| Software change | the default | [the default flow](#the-default-flow) or [the critical flow](#the-critical-flow) |
| Docs pass | several documents checked against the code | [Docs pass](#docs-pass) |
| Research | outside dependencies and hard exploration | [Research](#research) |
| Diagnosis | a bug of unknown cause | [Diagnose](#diagnose), then the flow of its class |
| Settle | a critical change, or a request that reads two ways | [Settle](#settle), then the flow of its class |

`/cedarloom:research` starts a task as research, and `/cedarloom:spec` writes a spec before any code ([Skills](skills.md)).

## The default flow

Routine and elevated changes run six steps.

1. **Classify**: the risk line.
2. **Build**: the session builds the change and the callers, tests and docs it breaks, with a targeted check after each edit. It commits by the project's convention, else by [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
3. **Review once**: each configured reviewer reviews the branch's diff ([Review loop](review-loop.md)).
4. **Fix once**: the session fixes the real Blocking and Important findings, then a fresh recheck subagent reviews the fix diff alone.
5. **Pull request**: the session runs the project's full gate once after the last edit, pushes and opens the pull request. It adds the label `cl:session` where the repository has it.
6. **Follow up until done**: the session waits on CI with a blocking watch, `gh pr checks <n> --watch --interval 30`.
   - Red CI gets at most 2 fix attempts, each with the recheck of step 4. Then the session hands off with the failing log.
   - Each trusted review comment gets one answer or one fix ([Review loop](review-loop.md#once)).
   - The flow ends when the pull request is merged through the project's merge path, or handed off to the coordinator or owner with a stated reason. Then the session removes `cl:session`.

Limits:

- A routine change with no behavior (docs text, comments, copy, a rename) skips steps 3 and 4.
- The session builds and fixes itself. Subagents only check and look up: review, recheck, gather and research.
- Read-only lookups (searches, logs, CI output, pull request status) go to a gather subagent, one per independent item, in parallel.
- After a compaction, the session reads the skill again.

Example: a routine fix of a wrong default builds, runs the module's tests, gets one review and one recheck, opens the pull request and waits on its checks.

Fails when: a reviewer cannot run (its tool is missing, logged out or out of quota, or exits non-zero). The flow stops and asks ([Review loop](review-loop.md#reviewers)). CI that stays red after 2 attempts goes to the coordinator or owner with the log.

## Batch

When the user asks for a batch, or names several tasks for one branch:

- The session builds the tasks one after another, each with its own risk line.
- A critical task leaves the batch and runs on its own.
- Review, fix, pull request and follow-up run once for the branch.

Example: three routine copy fixes share one branch, one review and one pull request.

## The critical flow

A critical change replaces steps 2 to 4 of the default flow with five steps, then runs steps 5 and 6. Its text: [critical.md](../plugins/cedarloom/skills/workflow/critical.md).

1. **Spec**: the session settles goal, scope and risks ([Settle](#settle)) and writes a spec outside the repository. The spec holds the steps, every place the change must reach, and an acceptance table.
   - Each row of the table names the requirement, the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed.
   - A spec the task brings, from `/cedarloom:spec`, a bot or the user, counts when it has that table.
2. **Spec check**: a fresh verify subagent checks the spec against the code and the task. The session fixes its findings once; findings left go to the user with the spec. A pass adds the line `Spec check: passed (verify)` to the spec. A later edit of the spec removes the line, and a spec with the line skips this step.
3. **Build** against the spec, one acceptance row at a time, with a targeted check after each edit. Before a step that cannot be undone, the session states the way back (a revert, a restore, a flag the project already has) and waits for the user's yes.
4. **Review** by each configured reviewer. Each brief adds the acceptance rows CI does not run and a security pass over trust boundaries, permissions, secrets and input handling. A Claude reviewer reviews at level `xhigh` and runs a security review where its host has one.
5. **Rounds**: a Blocking or Important finding starts a round, with one fix by the session and a scoped recheck of the fix diff. At most 2 rounds run. Findings left after round 2 go to the owner, and the pull request stays open.

Models: each Claude reviewer runs at effort `high`, or at its own effort when that is higher. Verify and recheck run on the verifier, the strongest Claude reviewer, by the same rule ([Model map](plugins.md#model-map)).

Example: a change to the token check of an API writes a spec with a row "an expired token is refused: test `auth.test.mjs`, rejects an implementation that skips the expiry". The verifier passes the spec, the session builds row by row, and the reviewers add a security pass.

Fails when: the spec check finds something the session cannot fix in one pass, or a finding survives round 2. Both go to the owner, and the work waits for them.

## Settle

An interview that settles a task before work starts: for a critical change, or a request that reads two ways. Its text: [settle.md](../plugins/cedarloom/skills/workflow/settle.md).

It settles four points: the goal (the result, and for whom), the scope (in and out), the acceptance criteria (the checks that prove it done) and the risks (what can break, what is hard to undo).

1. The session first settles what the code, the docs and the conversation settle.
2. It lists the open questions under the four points. Each question decides one thing, and one whose answer changes nothing built or checked drops.
3. It asks a round through the question tool, every open question at once, each in the question format of [Questions and away](questions.md#the-question-format).
4. It notes each decision, strikes the questions it settles and adds the ones it opens. An answer that contradicts an earlier answer, the code or the docs comes back in the next round, with the conflict shown.
5. It repeats until the four points are settled or the user ends the interview.
6. It reports the settled points, each default taken and each open question with its recommendation.

Fails when: nobody answers terminal questions ([Questions and away](questions.md)). The session then asks nothing and takes the safer, reversible reading of each open point.

## Docs pass

READMEs, docs sites, changelogs, skill texts and product copy: several documents checked against the code. Its text: [docs.md](../plugins/cedarloom/skills/workflow/docs.md).

1. **Inventory**: the session lists each document, its generator when it has one, and the facts it states. A generated document is fixed in its source, then regenerated.
2. **Analysts**: the configured reviewers read the documents separately, with the code they describe, the repository's `AGENTS.md` and its writing rules. With one reviewer, two instances of it run. They return findings in one format (id, document and line, kind, current text, evidence, proposed change) and edit nothing.
   - A finding is a statement the code, config or an official source contradicts, a missing current feature, a stale name or version, copy that misses its reader, or text that records who decided, when, or a tracker reference.
   - With copy or marketing skills installed, each analyst gets their paths for the copy findings.
3. **Decide**: the session alone checks each finding at its cited file, line or URL, takes or rejects it with a one-line reason, and makes every edit.
4. **Check**: the repository's docs build, text checks and generated-file checks. The report lists the findings taken and rejected, per analyst.

Limits: the pass commits, and opens a pull request when the project uses them. The review of the default flow runs only when the pass touches code, including what the repository's `AGENTS.md` counts as code.

Example: a pass over the README and the settings page finds a default the config loader changed. The analyst cites the loader's line, and the session takes the finding and fixes both documents.

## Research

Research is for outside dependencies and hard exploration. A question the code answers needs none: the session reads the code. Its text: [research.md](../plugins/cedarloom/skills/workflow/research.md).

- Research makes no branch and no repository edit. Notes go to a scratch folder outside the repository, unless the user asks for them in it.
- A result a later task builds on goes into the repository as a named note file. The implementation task reads it, and its issue or pull request names it. The pull request that finishes the feature deletes the note.
- Two or more independent items run as one research subagent per item, in parallel, on the `light` role. Each researches directly, with no further subagents. The session merges one answer.
- Research on an item stops once the evidence that settles it is in. What stays open goes into the answer.
- Before a critical change builds on the answer, a fresh verify subagent checks each claim against its cited source and its confidence. An answer that records such a check of its current text skips it.
- A debated topic names what is disputed.
- Benchmarks name who ran them (independent or vendor), version, harness, model and effort, task count and runs per arm, with each delta next to its spread and advertised claims next to measured ones.
- A question that needs running code gets a throwaway spike. It answers one question, written down before its first line, in the scratch folder, and it never merges. Its answer and evidence go into the notes, and the change itself starts fresh with the tests and error handling the spike skipped.
- A research subagent's brief holds the question, the decision it feeds, the evidence that settles it, what is known, the sources to trust, the return format (answer, source URL per claim, confidence) and its scope limit.

Example: "which of two queue libraries supports retries with backoff" runs two research subagents, one per library, and merges one answer with a source URL and a confidence per claim.

## Diagnose

A bug whose cause is unknown runs these steps before its flow. Its text: [diagnose.md](../plugins/cedarloom/skills/workflow/diagnose.md).

1. **Reproduce**: one command that shows the symptom and fails, fast enough to rerun after every step. Where none can be built (missing data, an account, hardware), the session names the blocker and asks; where nobody answers, the question goes to the task's issue and the task waits.
2. **Narrow**: the session reads the code path the command runs. When the command passed at an earlier commit, `git bisect run` finds the commit that broke it, and `git bisect reset` follows. Temporary debug output comes only where neither settles it.
3. **Name the cause** in one sentence, with file and line, that explains every observation. A change that hides the symptom without an explained cause is no fix. Without such a cause, the session reports the hypotheses ruled out and the evidence still needed, proposes no fix, cleans up and stops.
4. **Fix** the cause and rerun the command: it passes.
5. **Regression test** where the project's test rules call for one, usually the command as a test, seen failing on the old code.
6. **Clean up**: the diff holds the fix and its test, and no debug line or temporary file.

A critical bug also shrinks the reproduction to the inputs and steps the failure needs, ranks three or more hypotheses with a prediction each before the first code change, and for a performance bug runs a baseline before the fix and a run after it on the same machine.

Production access, production data or instrumentation in a production system needs the user's explicit yes first. A safe default never stands in for it: where nobody answers, the question goes to the task's issue, else the report, and that step waits.

Example: a test that fails since last week gets `git bisect run node --test test/parse.test.mjs`, which names the commit; the cause is an off-by-one at the cited line, and the fix keeps the test as its regression test.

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
- GitHub texts are written as field values and filled by one script ([GitHub texts](plugins.md#github-texts)). A project's own template wins.
- Questions go where the task brief sends them, else into one issue per task in the project's tracker, else the report ([Questions and away](questions.md)).
- The report says done only on passed checks ([Working rules](working-rules.md#6-verify-in-proportion)).
