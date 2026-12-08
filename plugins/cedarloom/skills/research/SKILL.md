---
name: research
description: "Runs one task as research through the workflow skill's research flow."
disable-model-invocation: true
argument-hint: "<task>"
metadata:
  when: "On request, for a question or a list of items you want researched without the agent guessing the task's kind."
  writes: "Notes outside the repository, or a named note file in it for a result a later task builds on."
---

# Research

Typed as the `research` command with the task. No task given and none open in the conversation: ask for it, or without terminal questions stop and say it is missing.

1. Where the skill `cedarloom:workflow` is not installed or its load is refused, say so and stop.
2. Load the skill `cedarloom:workflow` and follow its research playbook; an item of another kind in the task runs by its own flow.
