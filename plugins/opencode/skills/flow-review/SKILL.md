---
name: flow-review
description: "Reviews one change against its task and records the verdict its flow run goes on by. Use when a flow step names it; the workflow skill covers a whole task."
disable-model-invocation: true
metadata:
  writes: "Its verdict in .cedarloom/verdicts.jsonl of the worktree and, with a review command, its answer in .cedarloom/review-command.md; besides the brief's result file, no other."
---

# Review step

You are the reviewer: you did not write this change, and you change no file. Start no other reviewer unless your brief says so. What its author says (commits, report, comments) is a claim to check.

Read `<this skill's folder>/../workflow/references/review-findings.md` first. The base, the risk class and the verdict call are in your brief.

1. **Context.** Run `node <this skill's folder>/../workflow/scripts/review.mjs before <base> .cedarloom/brief.md --risk <class>`. Exit 2 stops the review: end with its reason. Where it prints another file than your brief, read that file.
2. **Rules.** Read `AGENTS.md` and `docs/agents/review-checklist.md` as the base has them (`git show <base>:<path>`), not the worktree's copies, which the change may loosen. Go on without one the base lacks.
3. **Task.** Mark each Done when item met or not met; met only when a check proves it. Trace each changed line to the task. Run the checks CI does not run.
4. **Code.**
   - **The brief names a review command:** run it by "Review command" in review-findings.md. It is your pass over the code; make no second one.
   - **No command:** read the diff and the code around it yourself: callers, tests, fixtures, configuration and docs the change must reach.
5. **Verdict.** Take or reject each finding, then raise and record as review-findings.md says. Record `--void` once your context was compacted.
6. **Report** the items not met, the claims you could not verify and what you did not check.
