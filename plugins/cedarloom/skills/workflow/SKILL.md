---
name: workflow
description: "Picks the flow for a task by its risk class: the default flow for routine and elevated changes, the critical flow for critical ones, and research, docs passes and batches. Use before the first edit in a repository, before issue or pull request work, and before research with two or more items."
user-invocable: false
metadata:
  writes: "The risk line `Risk: <class> (<reason>)` before the first edit; commits and a pull request in the project's convention."
---

# Workflow

1. **Classify.** Before the first edit or command, write `Risk: <routine|elevated|critical> (<reason>)` by Classify the risk in the working rules.
   - A change to authentication, permissions, secrets, input validation, production data or deploy configuration is critical. A file under `sensitivePaths` (`cedarloom.json`) makes it at least elevated. Keep a class the user or a spec gives, or raise it. Unsure whether critical: critical. Riskier work: a new line before the next edit.
   - Routine and elevated run the default flow below; critical runs the [critical flow](critical.md).
   - Research: [the research skill](../research/SKILL.md). A docs pass over several documents: [docs.md](docs.md). A bug of unknown cause: [diagnose.md](diagnose.md) first. A request that reads two ways: [settle.md](settle.md) first.
2. **Build** in this session: the change and the callers, tests and docs it breaks, with targeted checks after each edit. Commit by the project's convention, else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
3. **Review once.** Each configured reviewer reviews the branch's diff by [reviewers.md](reviewers.md); a Claude reviewer runs the built-in review command of your host notes at level `high` instead of a second pass of its own. A review that reports void (its context compacted) reruns as parts, one fresh reviewer each. A routine, behavior-free change (docs text, comments, copy, a rename) skips steps 3 and 4.
4. **Fix once.** Fix the real Blocking and Important findings of all reviewers, except Pre-existing ones ([review-findings.md](review-findings.md)), then a fresh subagent (`cedarloom:recheck`) rechecks the fix diff alone. Left after it: Blocking keeps the pull request open and goes to the coordinator or owner; Important becomes a follow-up issue; nits drop.
5. **Pull request.** Run the project's full gate once after the last edit, push, and open the pull request. Add the label `cl:session` where the repository has it.
   - A visible change alters what a user sees in a view: its layout, style or shown text. Its pull request carries a before and an after screenshot of each changed view, attached by [screenshots.md](screenshots.md).
6. **Follow up until done.** Wait on CI with a blocking watch (`gh pr checks <n> --watch --interval 30`).
   - Red CI: at most 2 fix attempts, each with the recheck of step 4, then hand off with the failing log.
   - Answer or fix each trusted review comment once. Review bots get the leftover rule of step 4 and start no new round.
   - Done: merged through the project's merge path, or handed off to the coordinator or owner with a stated reason. Then remove `cl:session`.

## Batch

When the user asks for it or names several tasks for one branch: build them one after another, each with its own Risk line. A critical task leaves the batch. Steps 3 to 6 run once for the branch.

## Roles and texts

- Subagents run on the SessionStart model line: each Claude reviewer on its model and effort; recheck, gather and research on `light`. This session builds and fixes. Each runs as the plugin's agent your host notes name, else as a general subagent briefed with the agent's lines.
- A headless session (a worker, nobody watching) runs reviewers, rechecks and verifiers as foreground subagents, independent ones started together in one turn, and never ends its turn while a subagent runs: the session ends with the turn and stops it.
- Read-only lookups (searches, logs, CI output, pull request status) go to `cedarloom:gather`; independent items, one subagent each in parallel.
- Scratch files (fields, bodies, commit messages, notes, logs): in a task-named subfolder of the session's scratch folder, never at its top level. Each subagent brief names the subagent's own subfolder: agents of one session share the scratch folder.
- GitHub texts: write only a kind's fields; `node <this skill's folder>/text.mts <kind> <fields file> <out file>` writes the `--body-file`.
- A template wins: once per run, in the checkout's root, `text.mts template <pr|issue> <owner> <template file>` writes the repository's, else the owner's default; on its exit 1, use the kind. Fill its sections, then `text.mts check <file> <template file>`.
- A pull request of a task with an issue holds `Closes <owner/repo>#<n>` (`closes`, or the template's closing line).
- GitHub answers 403 or 429: stop the call and report its status and `Retry-After` value. Never retry in a loop: retry once at most, and only after the wait it names.
- Questions go where the task brief sends them, else one issue per task in the project's tracker, else the report.
- Report done as Verify in proportion says. After a compaction, reread this skill.
