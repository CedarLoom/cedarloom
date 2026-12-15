# Critical flow

The default flow of [SKILL.md](../SKILL.md) with these steps in place of its steps 2 to 4. Each reviewer on this session's agent runs at effort `high`, or its own when higher, as the SessionStart model line says; the recheck runs on the `verifier` of that line by the same rule.

1. **Acceptance table.** A ready issue's Done when is the acceptance table: list every place the change must reach and build against its rows. Without a ready issue, or with an unclear request, settle goal, scope and risks ([settle.md](settle.md)) and write a spec outside the repository: the steps, every place the change must reach, and an acceptance table. Per requirement the table names the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed. A spec the task brings (the `spec` command, a bot, the user) counts when it has that table.
2. **Build** in this session against the table, one acceptance row at a time, with targeted checks after each edit. State the way back (revert, restore, a flag the project already has) before a step that cannot be undone, and get the user's yes for it.
3. **Completion check.** Each configured reviewer reviews the branch once ([reviewers.md](reviewers.md)). Every brief adds the acceptance rows, each to be marked met or not met, and a security pass over trust boundaries, permissions, secrets and input handling. A Claude reviewer runs the built-in review commands of your agent notes on the branch's diff, the review command at level `high` and the security review command.
4. **Rounds.** A Blocking or Important finding not tagged Pre-existing ([review-findings.md](review-findings.md)) starts a round: one fix by this session, then a scoped recheck of the fix diff (`cedarloom:recheck`). As many rounds as `FLOW.gates.critical.fixRounds` (`<this skill's folder>/../../core/flow.mts`). Findings left after the last round go to the owner; the pull request stays open.

Then the default flow's step 5.
