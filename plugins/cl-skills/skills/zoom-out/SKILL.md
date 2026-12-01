---
name: zoom-out
description: "Checks a plan, a design or an idea from one level up, against the project's docs and code: a simpler route, reuse of what exists, the right layer. Reports findings and changes no file."
disable-model-invocation: true
argument-hint: "<plan or design path, or an idea>"
metadata:
  when: "On request, before work starts: to check a plan, a design or an idea for a simpler route."
  writes: "Nothing: findings in the conversation."
---

# Zoom out

A read-only check of `$ARGUMENTS` before anyone builds it: the path of a plan or design file (plan mode) or an idea in words (idea mode). With neither, ask what to check. The user is present, so a question goes to them in the conversation.

1. Where the agent `cl-workflow:zoom-out` is available, start it with the mode and the path or the idea's text, never a diff, and relay its findings unchanged. A run cut off at its turn limit is void, never clean: say so.
2. Where it is not, run the check yourself with read and search tools only: the project's root docs first (README, the agent instructions, the architecture and decision docs they name), then the code the plan or idea touches, then the checks of the mode in [checks.md](checks.md), which also ranks the findings. The terms and their tests are in [design.md](design.md).
3. Report the findings, most severe first, then what you did not check. Change no file, the plan included: the user decides what happens with each finding.
