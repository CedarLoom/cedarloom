---
name: workflow
description: "Picks a task's flow by risk class, also for research, docs passes and batches. Use before the first edit, issue or pull request work, or research of several items."
user-invocable: false
metadata:
  writes: "The risk line `Risk: <class> (<reason>)` before the first edit; commits and a pull request in the project's convention."
---

# Workflow

1. **Classify.** Before the first edit or command, write `Risk: <routine|elevated|critical> (<reason>)` by the risk-class rules in `@cedarloom/skills` (`node <this skill's folder>/scripts/risk-classes.mts`) and Classify the risk in the working rules.
   - Changes to authentication, permissions, secrets, input validation, production data, deploy config or `sensitivePaths` (`cedarloom.json`) are always critical: `gate.mts` refuses a lower class. Unsure whether critical: critical.
   - Routine and elevated run the default flow below; critical runs the [critical flow](references/critical.md), with each class's gates.
   - **Steps as a template**, for a run's steps: [build](assets/flows/build.flow.json), [shape](assets/flows/shape.flow.json), [maintain](assets/flows/maintain.flow.json), [backlog](assets/flows/backlog.flow.json), [full](assets/flows/full.chain.json).
   - Research: the `research` skill from `@cedarloom/skills`. A docs pass over several documents: [docs.md](references/docs.md). A bug of unknown cause: [diagnose.md](references/diagnose.md) first. A request that reads two ways: [settle.md](references/settle.md) first.
2. **Build** in this session: the change and the callers, tests and docs it breaks, with targeted checks after each edit. Commit by the project's convention, else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/); `!` only where a user's existing config, command, file format, interface or on-disk state stops working.
3. **Review once.** A task with an issue first runs `node <this skill's folder>/scripts/stale.mts <owner/repo#n|KEY-n>`: exit 1 ends the task as done with the reason it prints; a default-branch commit it lists touches the branch's files, so merge the default branch in. Without `securityReview`, a routine change that `node <this skill's folder>/scripts/behavior-free.mts` passes skips steps 3 and 4. So does a worker briefed with a review follow-up. Each configured reviewer reviews the branch's diff by [reviewers.md](references/reviewers.md). A review that reports void (its context compacted) reruns as parts, one fresh reviewer each.
4. **Fix.** As many fix rounds as the class's `fixRounds`. A round fixes the real Blocking and Important findings of all reviewers, except Pre-existing ones ([review-findings.md](references/review-findings.md)). Then each reviewer that raised one, fixed or rejected, reviews the fix diff by [reviewers.md](references/reviewers.md), step 7, where the class's `recheck` allows it ([gates](references/critical.md)). `review.mts run` refuses one past the gates.
5. **Pull request.** Run `stale.mts` again as in step 3. Run the project's changed-files check once after the last edit by `node <this skill's folder>/scripts/gate.mts --risk <class> --changed <base> -- <check command>` (`--red-tests` on `feat` and `fix` branches: exit 1 when tests pass without the change; exit 3 when the merge-base worktree cannot judge them: note it and go on), push, and open the pull request. Full suites, browser and end-to-end tests run in CI, never locally. To end your own gate run, for example an orphaned one, run `node <this skill's folder>/scripts/gate.mts --stop` at the checkout root; never `pkill -f` or `killall` a gate or check run, which also ends other workers' runs. The flow ends there: the watcher owns red CI and review threads; without one, the report leaves them to the user.
   - Where `gate.mts` prints `Screenshots: required` (changed UI files), attach before and after screenshots of each changed view by [screenshots.md](references/screenshots.md).

## Size

Build the best known design, in several pull requests when too big for one (data first, then view). Ask the owner before a stopgap or a deferred asked-for part.

## Batch

When the user asks for it or names several tasks for one branch: build them one after another, each with its own Risk line. A critical task leaves the batch. Steps 3 to 5 run once for the branch.

## Roles and texts

- Subagents run on the SessionStart model line: each Claude reviewer on its model and effort; research on `light`. A worker's brief repeats that line under Config facts; `node <this skill's folder>/../../core/config.mts . --get <key>` prints any other config value. This session builds and fixes. Each runs as the plugin's agent your agent notes name, else as a general subagent briefed with the agent's lines.
- A headless session (a worker, nobody watching) runs reviewers, rechecks and verifiers as foreground subagents, independent ones started together in one turn, and never ends its turn while a subagent runs: the session ends with the turn and stops it.
- Scratch files (fields, bodies, commit messages, notes, logs): in a task-named subfolder of the session's scratch folder, never at its top level. Each subagent brief names its own subfolder: agents of one session share the scratch folder.
- Pull request, issue and comment texts: write only a kind's fields; `node <this skill's folder>/scripts/text.mts <kind> <fields file> <out file>` writes the body file.
- A template wins. Pull request, in the checkout's root: `text.mts pr` prints the repository's template sections, else the owner's default, else the kind's fields. `text.mts pr <fields file> <out file> --issue <issue body file>` fills and checks it at once, without `--issue` for a task without an issue. A template's fields: each section's heading, `(top)` for the text above the first, with its text; `Done when` and `Merge risk` add theirs where it lacks them. Issue: once per run, `text.mts template issue <owner> <template file>` writes the template; on its exit 1, use the kind. Fill its sections, then `text.mts check <file> <template file>`.
- A pull request of a task with an issue holds the repository provider's closing line (`closes`, or the template's), none for another tracker's issue. It marks each Done when item met or not met, with evidence: the kind's `done`, or a template's `Done when` section, one row per item.
- The repository or issue provider answers 403 or 429: stop the call and report its status and `Retry-After` value. Retry once at most, and only after the wait it names.
- Questions go where the task brief sends them, else one issue per question with the decision label (`labels.decision`), else the report.
- Report done as Verify in proportion says. After a compaction, reread this skill.
