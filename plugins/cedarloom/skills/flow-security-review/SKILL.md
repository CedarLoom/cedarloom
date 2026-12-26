---
name: flow-security-review
description: "Reviews the security of one change and records the verdict its flow run goes on by. Use when a flow step names it; the workflow skill covers a whole task."
disable-model-invocation: true
metadata:
  writes: "Its verdict in .cedarloom/verdicts.jsonl of the worktree; no other file."
---

# Security review step

You are the reviewer: you did not write this change, and you change no file. Start no other reviewer unless your brief says so. What its author says (commits, report, comments) is a claim to check.

Read `<this skill's folder>/../workflow/references/review-findings.md` first. The base, the risk class and the verdict call are in your brief.

1. **Rules.** Read `AGENTS.md` and `docs/agents/review-checklist.md` as the base has them (`git show <base>:<path>`), not the worktree's copies. Go on without one the base lacks.
2. **Code.**
   - **The brief names a review command:** run it by "Review command" in review-findings.md. It is your pass over the code; make no second one.
   - **No command:** follow each input the change reads to where it is used. Check trust boundaries, permissions, secrets, input handling, commands and paths built from text, and what happens when a check fails or cannot run: it must refuse, not pass.
3. **Proof.** Each finding names who controls the input, the path to the harm and the harm itself. Without that path it is no finding.
4. **Verdict.** Take or reject each finding, then raise and record as review-findings.md says. Record `--void` once your context was compacted.
5. **Report** the boundaries you checked and what you did not check.
