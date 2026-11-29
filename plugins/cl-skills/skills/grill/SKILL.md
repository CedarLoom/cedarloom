---
name: grill
description: "Interviews the user about a plan, an idea or an open question in rounds, each question with a recommendation, until goal, scope, acceptance criteria and risks are settled. Builds nothing."
disable-model-invocation: true
argument-hint: "<plan, idea or open question>"
metadata:
  when: "On request, before work starts on a plan, an idea or a question whose goal, scope or risks are still open."
  writes: "Nothing: the settled points in the conversation. A file only when you name one."
---

# Grill

Subject: $ARGUMENTS (Codex: the text after the skill name). A path: read that file whole. No subject given and none open in the conversation: ask for it, or without terminal questions stop and say it is missing.

Interview the user about the subject by [settle.md](settle.md), from its first step to its report.

- The report goes into the conversation; write it to a file only when the user names one. Edit no other file and run no command that changes anything. Open questions stay in the report, also where a session rule says to file them in a tracker.
- The interview builds nothing: after the report, stop.

Terms the guide uses:
- Question tool: the host's tool that asks the user (`AskUserQuestion` in Claude Code). Where it is not among your tools (a host without one, or a run that removed it), ask each round in the conversation as numbered questions with options, and wait for the reply.
- Terminal questions: questions a user at the terminal answers now. A run with nobody to answer has none, and neither has a session that refuses the question tool (a call to it comes back refused, or a session rule says it is refused): take the guide's last line then, and never put the refused questions into plain text instead.
