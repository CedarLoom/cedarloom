# Critical flow

The default flow of [SKILL.md](../SKILL.md) with these steps in place of its steps 2 to 4. Each reviewer on this session's agent runs at effort `high`, or its own when higher, as the SessionStart model line says; the recheck runs on the `verifier` of that line by the same rule.

**Gates**, for every risk class: its line under `CedarLoom gates:`, in Config facts of a worker's brief, else at session start, else from `node <this skill's folder>/../../hooks/config.mts . --get flow.gates`.

- `review` 0 skips steps 3 and 4 of SKILL.md; `fixRounds` is the number of fix rounds.
- `recheck`: `never`, no recheck; `blocking`, only after a round that fixed a Blocking finding or rejected a finding or review bot comment, of any severity; `always`, after each round.
- `spec` adds step 1 below, and `securityReview` the security review command of step 3, also to the default flow.

1. **Acceptance table**, where the class's `spec` is on (Gates, above). A ready issue's Done when is the acceptance table: list every place the change must reach and build against its rows. Without a ready issue, or with an unclear request, settle goal, scope and risks (`settle.md`) and write a spec outside the repository: the steps, every place the change must reach, and an acceptance table. Per requirement the table names the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed. A spec the task brings (the `spec` command, a bot, the user) counts when it has that table.
2. **Build** in this session against the table, one acceptance row at a time, with targeted checks after each edit. State the way back (revert, restore, a flag the project already has) before a step that cannot be undone, and get the user's yes for it.
3. **Completion check**, where the class's `review` is 1. Each configured reviewer reviews the branch once (`reviewers.md`). Every brief adds the acceptance rows, each to be marked met or not met, and a security pass over trust boundaries, permissions, secrets and input handling. A Claude reviewer runs the built-in review commands of your agent notes on the branch's diff, the review command at level `high`, and the security review command where `securityReview` is on.
4. **Rounds.** A Blocking or Important finding not tagged Pre-existing (`review-findings.md`) starts a round: one fix by this session, then a scoped recheck of the fix diff (`cedarloom:recheck`) where `recheck` allows it. As many rounds as the class's `fixRounds`. Findings left after the last round go to the owner; the pull request stays open.

Then the default flow's step 5.
