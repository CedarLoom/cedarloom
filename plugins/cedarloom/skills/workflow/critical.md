# Critical flow

The default flow of [SKILL.md](SKILL.md) with these steps in place of its steps 2 to 4. Each reviewer on this session's host runs at effort `high`, or its own when higher, as the SessionStart model line says; verify and recheck run on the `verifier` of that line by the same rule.

1. **Spec.** Settle goal, scope and risks ([settle.md](settle.md)) and write a spec outside the repository: the steps, every place the change must reach, and an acceptance table. Per requirement the table names the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed. A spec the task brings (the `spec` command, a bot, the user) counts when it has that table.
2. **Spec check.** One fresh verifier (`cedarloom:verify`) checks the spec against the code and the task. Fix its findings once; findings left go to the user with the spec. A pass sets the spec's line `Spec check: passed (verify)`; a later edit removes it, and a spec with the line skips this step.
3. **Build** in this session against the spec, one acceptance row at a time, with targeted checks after each edit. State the way back (revert, restore, a flag the project already has) before a step that cannot be undone, and get the user's yes for it.
4. **Review** by each configured reviewer ([reviewers.md](reviewers.md)). Every brief adds the acceptance rows CI does not run and a security pass over trust boundaries, permissions, secrets and input handling. A Claude reviewer runs the built-in review commands of your host notes on the branch's diff, the review command at level `high` and the security review command.
5. **Rounds.** A Blocking or Important finding starts a round: one fix by this session, then a scoped recheck of the fix diff (`cedarloom:recheck`). At most 2 rounds. Findings left after round 2 go to the owner; the pull request stays open.

Then the default flow's steps 5 and 6.
