---
name: research
description: "Researches a question or items, citing a source and a confidence per claim."
disable-model-invocation: true
argument-hint: "<task>"
metadata:
  writes: "Notes outside the repository, or a named note file in it for a result a later task builds on."
---

# Research

The task comes with the `research` command or the user's request. No task given and none open in the conversation: ask for it, or without terminal questions stop and say it is missing.

When session context includes `CedarLoom: active`, read [references/cedarloom.md](references/cedarloom.md) for CedarLoom integration.

- Research is for outside dependencies and hard exploration. A question the code answers needs none: read the code.
- Cite a primary source (file and line, or official URL) and a confidence (high, medium or low) per claim; below high, state what would raise it. Mark unsupported external claims unverified.
- A claim that a feature, command or option is missing quotes the search it rests on: the command that searched the tool's help text, and its output.
- No branch and no repository edits. Notes go to a scratch directory outside the repository unless the user asks for them in it, with one exception: a result a later task builds on goes into the repository as a named note file, which the implementation task reads and its issue or pull request names.
- A repository note names the feature it serves and is deleted in the pull request that finishes that feature.
- Two or more independent items: run one read-only subagent per item in parallel, each researching directly without further subagents, then merge into one answer.
- Stop researching an item once the evidence that settles it is in; record what remains open in the answer.
- Before a critical change builds on the answer, check each claim in a fresh context against its cited source and confidence. Skip the check when the answer already records one for its current text.
- A debated topic names what is disputed.
- Benchmarks and evaluations: independent or vendor-run, version, harness, model and effort, task count, runs per arm, deltas next to the spread, advertised claims next to measured ones.
- A question that needs running code: run a throwaway spike.
  - Write down the single question before the first line and stop once answered.
  - Keep the spike in its item's scratch subfolder; if it needs the project's code, run in a copy of the repository there.
  - Never merge a spike. Record the answer and evidence (command and output) in the notes, then start any real change fresh with full tests and error handling.
- Subagent brief: its own scratch subfolder (named after the item), the question in one sentence, the decision it feeds and the evidence that settles it, what is already known, the sources to trust, the return format (answer, source URL per claim, confidence), and the scope limit (read-only, no further subagents, stop once the evidence settles the item).
