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
2. Where it is not, run the check yourself with read and search tools only: the project's root docs first (README, the agent instructions, the architecture and decision docs they name), then the code the plan or idea touches, then the checks of the mode. The terms and their tests are in [design.md](design.md).
3. Report the findings, most severe first, then what you did not check. Change no file, the plan included: the user decides what happens with each finding.

## Idea

- Need: who lacks it today, and what they do instead.
- Cover: a module, platform API or library that does most of it, searched for in the guide's reuse order before you judge.
- Complexity: the new state, dependency, seam or second way to do one thing it would add.

## Plan

- The objective, the problem the plan solves and not its steps, in one sentence from the plan's own text. If it cannot be stated, report one line that names what is missing, and stop.
- The plan removes the root cause it names, fits the root docs and recorded decisions, and holds nothing speculative and no optimization without a measured bottleneck.
- Altitude, layer and reuse by the guide, with a search per unit the plan adds.
- Each thing is done the way the codebase already does that kind of thing, or the plan says why not.

## Findings

- **Blocking** in two cases only: an objective that cannot be stated, and a reuse candidate that covers most of the plan or idea, with the search as evidence.
- Everything else is **Important** or **Minor**, each with the plan section or the file and line, and the simpler alternative.
- Nothing found: the one line `Zoom-out: clean`.
