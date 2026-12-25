---
name: spec
description: "Settles a task with the user and writes its spec: goal, scope, risk, steps, acceptance."
disable-model-invocation: true
argument-hint: "<task, or the path of a spec to revise>"
metadata:
  writes: "One spec file outside the repository; nothing inside the repository."
---

# Spec

Specifies one task and edits nothing in the repository. No task given: ask for it, or in a non-interactive session stop and state it is missing.

When CedarLoom is active (`CedarLoom: active` in the session context or `CEDARLOOM_ACTIVE=1`), first read [cedarloom.md](references/cedarloom.md); its risk floors apply to every `Risk:` line below.

Before the first command or source read, write an initial `Risk:` line by [risk-classes.md](references/risk-classes.md). A low or medium task whose diff fits in one sentence needs no spec: stop after that line.

1. **Questions.** While someone can answer, settle open decisions in rounds by [settle.md](references/settle.md), each round one bulk text. Without anyone to answer, take the safer reversible default for each open question and list every assumption so running `spec` with the spec's path revises it later.
2. **Explore** read-only: `AGENTS.md`, any linked issue, the relevant code, and every place the change must reach (callers, tests, fixtures, configuration, generated files, and docs that state changed facts). Run only commands that modify nothing.
3. **Settle** goal, scope (in and out), the `Risk:` line (the initial one reassessed after exploring, by [risk-classes.md](references/risk-classes.md)), and the acceptance table ([acceptance.md](references/acceptance.md)): per requirement the instrument, the wrong implementation it rejects, and where the result is observed.
4. **Write** one spec file outside the repository (a task-named subfolder in the session's scratch folder, else in the system's temporary folder): the task in one sentence, the `Risk:` line, the steps in order with their files, the acceptance table, the new tests the project's test rules require (or none and why), and any open questions with recommendations.
5. **End** with the spec path and the questions still open. When the user has the spec filed or written into a ticket, read `<skill folder>/../refine/SKILL.md` (Claude Code: `<skill folder>` is `${CLAUDE_SKILL_DIR}`) and follow it, which also sets the risk label; without that file, the ticket keeps the `Risk:` line alone.
