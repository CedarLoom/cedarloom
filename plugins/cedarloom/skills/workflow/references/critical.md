# Critical flow

The standard flow of [SKILL.md](../SKILL.md) with these steps in place of its steps 2 to 4. Each reviewer on this session's agent runs at effort `high`, or its own when higher, as the model roles line (SKILL.md, step 1) says; the recheck runs on the `verifier` of that line by the same rule.

**Gates**, for every risk class: its line under `CedarLoom gates:`, in Config facts of a worker's brief, else as step 1 of SKILL.md prints it.

- `review` 0 skips steps 3 and 4 of SKILL.md; `fixRounds` is the number of fix rounds.
- `recheck`: `never`, no recheck; `blocking`, only after a round that fixed a Blocking finding or rejected a finding or review bot comment, of any severity; `always`, after each round.
- `spec` adds step 1 below, and `securityReview` the security pass of step 3, also to the standard flow.

1. **Acceptance table**, where the class's `spec` is on (Gates, above). A ready issue's Done when is the acceptance table: list every place the change must reach and build against its rows. Without a ready issue, or with an unclear request, the `spec` text settles the task (`node <this skill's folder>/scripts/skill-file.mts spec` prints its path) and writes the spec with that table. A spec the task brings (a bot, the user) counts when its table names, per requirement, the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed.
2. **Build** in this session against the table, one acceptance row at a time, with targeted checks after each edit. State the way back (revert, restore, a flag the project already has) before a step that cannot be undone, and get the user's yes for it.
3. **Completion check**, where the class's `review` is 1. Each configured reviewer reviews the branch once (`reviewers.md`). Every brief adds the acceptance rows, each to be marked met or not met, and, where `securityReview` is on, a security pass over trust boundaries, permissions, secrets and input handling. Where the gates line ends with `reviewCommand on`, a Claude reviewer runs the built-in review commands of your agent notes on the branch's diff, the review command at level `high`, and the security review command where `securityReview` is on.
4. **Rounds.** A Blocking or Important finding not tagged Pre-existing (`review-findings.md`) starts a round: one fix by this session, then a scoped recheck of the fix diff (`cedarloom:recheck`) where `recheck` allows it. As many rounds as the class's `fixRounds`. Findings left after the last round go to the owner; the pull request stays open.

Then the standard flow's step 5.
