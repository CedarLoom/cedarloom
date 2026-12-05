# Software change

## Steps

- **Review before pushing** standard, deep or risky work (draft first: [draft.md](draft.md)).
  - First a scope line: the branch or diff range and the issue it implements, when one exists.
  - A review miss (a bug found after merge, a revert) of one kind in two pull requests, visible in their diffs: one line in the repository's `docs/agents/review-checklist.md`, its trigger (files or diff pattern) and what to check.
  - Passes: standard one correctness pass, fixes made once, follow-ups listed in the pull request, else in the done report; deep the rounds in [deep.md](deep.md), plus a security pass when risky; quick none.
  - Claude Code: the review agent runs `/code-review` and, for risky changes and a change whose `Review:` line asks for it, `/security-review`; its brief names the scope line's range, whether the change is risky, and the level, `high` at standard and `xhigh` at deep unless a spec's `Review:` line names another.
  - Codex, or no `origin`: a correctness pass and, for risky changes and a change whose `Review:` line asks for it, a security pass by subagents over the changed assets, trust boundaries and failure modes (authentication, permissions, secrets and input handling among them).
  - Docs-only changes skip this unless risky.
- **Pull request**, when the project uses them: the body from step 3 of [SKILL.md](SKILL.md). After pushing, wait for the checks (step 5 of [SKILL.md](SKILL.md)). Real [review comments](review-findings.md) and failing checks: fixes on the same branch, committed by project convention. Under an orchestration spec, review findings come only in the bot's follow-up, never from the pull request's comments.

## Phases

Standard and deep, except a change that only deletes: this session is the phase orchestrator.

- It runs each phase as a subagent with a fresh context and keeps the decision after each phase and the questions to the user, which a subagent cannot ask ([Claude Code withholds the question tool from subagents](https://code.claude.com/docs/en/sub-agents#available-tools)).
- Standard depth, below risk `critical` by [models.md](models.md): Plan, on the session's model, and Implement in a session on the model and effort of Implement's task (`implement`, or `docs` below), run in this session itself, following their steps below; Plan check, Test, Review and Implement in a session on another model or effort stay subagents. Every other change runs every phase as a subagent.
- Where the plugin's agent named for a phase below is available (Claude Code), the phase runs as that agent, which sets its tools and effort.
- Each phase runs on the model and effort of its task in the model map ([models.md](models.md)) at the change's depth and risk class, passed in the call: the task named with the phase below, a remediation `fix`, a re-review `recheck`.
- Implement of a change that only renames, edits docs or edits tests runs on the `docs` task.
- The lookup takes the risk class of [models.md](models.md); a spec's Flow line wins over the map.
- A call overrides the map's effort only where the spec or the user names one.
- A phase whose model the account refuses reruns once on `opus`, and the report says so.
- Codex, or no plugin: a general subagent, briefed with the phase step below and its [agent](../../agents/) rule lines.

1. **Plan** (`cl-workflow:plan`, task `plan`): the read-only exploration of step 2 of [SKILL.md](SKILL.md). It returns the plan with an acceptance table as step 1 of [deep.md](deep.md) defines it (deep: that whole spec) and the open questions, each with a recommendation. The session saves the plan outside the repository and names its path in every later phase. A plan the task already has (step 2 of [SKILL.md](SKILL.md)) replaces this phase.
2. **Plan check** (`cl-workflow:verify`, task `verify`): a subagent that did not write the plan checks it against the code and the task by [its plan checks](../../agents/verify.md). Deep or risky work: `cl-workflow:zoom-out` (task `zoom-out`) then reads the plan file, no diff, by [its checks](zoom-out.md), and its Blocking and Important findings join the check's. Findings go back to Plan; on a plan the task brought, to its author (in the session while terminal questions are allowed, else by the questions line of [SKILL.md](SKILL.md)), and the session revises that plan itself only by recommendations that are safe and reversible. The revision's changed and unchecked parts get one more check by the same checkers; findings left after it, or a zoom-out cut off at its turn limit, go to the user with the plan. A passed check sets the line `Plan check: passed (verify[, zoom-out])` in the plan file; any later edit removes it. Each checker skips a plan whose line names it or that names another independent check of its current text (a bot's spec read by a fresh session).
3. **Implement** (`cl-workflow:implement`, task `implement`): the existing tests of the touched code, the change with the tests the [test rule](SKILL.md#verify) calls for, written first, fast checks after each edit, commits; it stops and reports stuck on the signals of step 6 of [the implement agent](../../agents/implement.md).
4. **Test** (`cl-workflow:test`, task `test`): the long checks of step 5 of [SKILL.md](SKILL.md), by a subagent that did not write the code, which then tries to break the change against the acceptance table, runs each new or changed test on the base commit (step 5 of [the test agent](../../agents/test.md)), and returns failures and key lines.
5. **Review** (`cl-workflow:review`, task `review`): a subagent that did not write the code gets the task, its acceptance table, the decisions that apply and the diff, and receives the implementer's statements as claims to verify. It runs the acceptance rows that CI does not run, and checks the diff against the plan (deep: the spec review of step 4 of [deep.md](deep.md)), then the review before pushing (above).

After each phase the session goes on, loops back with the report (a failed check or a finding to fix goes back to implement, a plan the code contradicts back to plan), or stops and reports (deep: the drift rule and the round limit of [deep.md](deep.md); the rule for rounds: [deep.md](deep.md#review-rounds)).

An implement phase that reports stuck reruns once at a higher effort on the same model (an effort below high to high; xhigh only where the spec or the user asks for it); a second stuck report, or a first one with no step left, stops and goes to the user.
