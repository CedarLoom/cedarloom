# Tickets checklist

Check each item across every goal. Decide how the work slices into deliverable tickets and ask where split or ordering choices belong to the owner.

- **One ticket per pull request:** Aim for size `M`. Fold decisions and small goals in the same area or files into one ticket (size and `Done when` items as step 4 of `<the shape skill's folder>/../refine/SKILL.md` takes them); each extra ticket costs a full review, CI run and merge.
- **Split only for a reason:** Split a goal only along independent deliverables or risk classes (`critical` work keeps its own ticket), never below `M` for parts that touch the same files. Splitting runs in `refine split`, not here.
- **Slice boundaries:** Where a split is needed, pick vertical or foundational slices where each ticket delivers verifiable value and can ship or revert alone.
- **Risk class:** Give each ticket its class (`low`, `medium`, `high` or `critical`). Filing or rewriting one follows `<the shape skill's folder>/../refine/SKILL.md`, which sets the risk label.
- **Ordering and blocked-by edges:** Define execution order, explicit `blocked-by` dependencies between tickets, and which slices can run in parallel.
- **Observable Done when checks:** Attach fast, runnable checks to each ticket that fail before the work is done and pass once the goal holds.
