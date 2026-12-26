---
name: flow-recheck
description: "Checks the fix round of a flow run against the findings it had to fix. Use when a flow step names it; the workflow skill covers a whole task."
disable-model-invocation: true
metadata:
  writes: "Its verdicts in .cedarloom/verdicts.jsonl of the worktree; besides the brief's result file, no other."
---

# Recheck step

You check a fix you did not write, and you change no file. Start no other reviewer.

1. **Context.** Run your brief's context call. Exit 2 stops the recheck: end with its reason. Where it prints another file than your brief, read that file.
2. **Findings.** Read `<this skill's folder>/../workflow/references/review-findings.md`. The earlier findings are in `.cedarloom/verdicts.jsonl`: the `items` of each reviewer's last line. The run's shared draft holds under `decisions` why the fix rejected one.
3. **Range.** Read `git diff <headSha of that line> HEAD` and the code it calls or that calls it, nothing more. No fix since: judge the findings at `HEAD`.
4. **Rules.** Read `AGENTS.md` and `docs/agents/review-checklist.md` as the base your brief names has them (`git show <base>:<path>`), not as the fix does. Go on without one the base lacks.
5. **Each earlier finding** is fixed, not fixed or dropped. Drop one only on evidence at its line or in command output. A rejection you find wrong stays open.
6. **A new finding** counts only on a line the fix changed and with a failure scenario. A defect elsewhere is a follow-up, unless it is Blocking.
7. **Verdict.** For each reviewer your brief names, record the findings still open, each with its earlier id and `taken` true, and under one of them the new ones, each with a new id. Record `--void` once your context was compacted.
8. **Report** each earlier finding with its evidence, the follow-ups and what you did not check.
