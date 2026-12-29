---
name: flow-fix
description: "Fixes the findings the reviews of a flow run took. Use when a flow step names it; the workflow skill covers a whole task."
disable-model-invocation: true
metadata:
  writes: "One fix commit in the worktree."
---

# Fix step

Fix what the run's reviews found, in one round, and nothing else.

1. **Findings.** Read `<this skill's folder>/../workflow/references/review-findings.md`. The findings are in `.cedarloom/verdicts.jsonl`: of each reviewer's last line, the `items` with `taken` true and severity Blocking or Important.
2. **Check** each at its file and line before you act.
   - Real: fix the cause once, in the code its callers share, with the tests and docs the fix breaks.
   - Not real, or fixed already: change nothing and keep the evidence for step 5.
   - It needs the owner's decision: ask it, and take the safer, reversible reading meanwhile.
3. **Check the fix.** Write `Risk: <class> (<reason>)` with the brief's class before the first edit. Run targeted checks after each edit, then the project's changed-files check once: `node <this skill's folder>/../workflow/scripts/gate.mjs --risk <class> --changed <base branch> -- <check command>`. Never weaken a check to pass it.
4. **Commit** the round as one commit, by the project's convention.
5. **Report** each finding by its id: fixed, with the commit, or rejected, with the evidence at its line. Add each rejection to `decisions` in the run's shared draft, where the recheck reads it.
