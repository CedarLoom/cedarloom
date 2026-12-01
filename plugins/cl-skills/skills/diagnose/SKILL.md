---
name: diagnose
description: "Finds the cause of a bug from its symptom: reproduces it with one command, narrows it to a cause with file and line, and fixes it only after the user approves the fix."
disable-model-invocation: true
argument-hint: "<symptom>"
metadata:
  when: "On request, for a bug, a failing check or a slowdown whose cause is unknown."
  writes: "Temporary reproduction and debug files, removed before the end; the fix and its regression test only after you approve them."
---

# Diagnose

Finds the cause of one bug and changes no project file until the user approves the fix. No symptom given: ask for it, or where nobody can answer, stop and say it is missing.

1. Follow [diagnose.md](diagnose.md) through its step 3, with its deep steps and its gates. Up to here, write only temporary reproduction and debug files.
2. Report the reproduction command, the cause and the fix you propose, and ask for approval. Declined, or nobody can answer: put the reproduction's text in the report, remove those files and stop.
3. Approved: its steps 4 to 6, then the report its last gate names.

The guide serves a workflow with terms this plugin does not bring. Here they mean:
- Depth and risk class: always deep, so the "Deep, or risk class critical" steps apply.
- Terminal questions: questions to the user in the conversation. Where nobody can answer (a headless run), the question goes in the report and that step waits.
- The task's issue: the report in the conversation. This skill comments on no issue.
- The test rule: the project's rule for adding tests; without one, a test only when it fails with the fix reverted.
- A safe-default rule: any instruction to go on with a recommended default.
