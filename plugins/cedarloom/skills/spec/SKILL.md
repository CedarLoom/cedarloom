---
name: spec
description: "Settles one task with you and writes the spec the workflow builds against: goal, scope, risk class, the steps, an acceptance table and the open questions."
disable-model-invocation: true
argument-hint: "<task, or the path of a spec to revise>"
metadata:
  when: "On request, for work whose goal, scope or risk is open; headless as the prompt line of the spec command with the task."
  writes: "One spec file outside the repository; without terminal questions, the open questions in one issue in the tracker the project names. Nothing in the repository."
---

# Spec

Specifies one task and edits nothing in the repository. No task given: ask for it, or without terminal questions stop and say it is missing. A routine task whose diff fits in one sentence needs no spec: write its Risk line ([workflow skill](../workflow/SKILL.md), step 1) and stop.

1. **Questions.** While terminal questions are allowed, settle in rounds ([settle.md](../workflow/settle.md)). While away, say once how your host notes bring the session back, then follow the questions line of the workflow skill; the spec lists each question settled by recommendation, so the `spec` command with the spec's path revises it with the user later.
2. **Explore** read-only: `AGENTS.md`, the task's issue when one is named, the code, and every place the change must reach (callers, tests, fixtures, configuration, generated files, the docs that state the changed facts). Run only commands that change nothing.
3. **Settle** goal, scope (in and out), the Risk line, and the acceptance table of the [critical flow](../workflow/critical.md): per requirement the instrument, the wrong implementation it rejects, and where the result is observed.
4. **Write** one spec file outside the repository (a subfolder named after the task in the session's scratch directory, else in the system's temporary folder): the task in one sentence, the Risk line, the steps in order with their files, the acceptance table, the new tests the project's test rules call for (or none and why), the open questions with your recommendation, and last the line `Spec check: none`.
5. **End** with the spec path, the questions still open, and the check it needs: the spec check of the critical flow, which runs when a critical build starts from this spec.
