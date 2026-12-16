---
name: workflow
description: "Picks a task's flow by risk class, also for research, docs passes and batches. Use before the first edit, issue or pull request work, or research of several items."
user-invocable: false
metadata:
  writes: "The risk line `Risk: <class> (<reason>)` before the first edit; commits and a pull request in the project's convention."
---

# Workflow

1. **Classify.** Before the first edit or command, write `Risk: <routine|elevated|critical> (<reason>)` by Classify the risk in the working rules.
   - A change to authentication, permissions, secrets, input validation, production data or deploy configuration is critical. A file under `sensitivePaths` (`cedarloom.json`) makes it critical: `gate.mts` refuses a lower class. Keep a class the user or a spec gives, or raise it. Unsure whether critical: critical. Riskier work: a new line before the next edit.
   - Routine and elevated run the default flow below; critical runs the [critical flow](references/critical.md).
   - **Gates.** The class's gates are on the `CedarLoom gates:` line: under Config facts in a worker's brief, else at session start, else `node <this skill's folder>/../../core/config.mts . --get flow.gates`. `review` 0 skips steps 3 and 4; `spec` adds step 1 and `securityReview` the security review of the [critical flow](references/critical.md).
   - Research: [the research skill](../research/SKILL.md). A docs pass over several documents: [docs.md](references/docs.md). A bug of unknown cause: [diagnose.md](references/diagnose.md) first. A request that reads two ways: [settle.md](references/settle.md) first.
2. **Build** in this session: the change and the callers, tests and docs it breaks, with targeted checks after each edit. Commit by the project's convention, else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
3. **Review once.** A task with an issue first runs `node <this skill's folder>/scripts/stale.mts <owner/repo#n>`: exit 1 ends the task as done with the reason it prints; a default-branch commit it lists touches the branch's files, so merge the default branch in. Each configured reviewer reviews the branch's diff by [reviewers.md](references/reviewers.md). A review that reports void (its context compacted) reruns as parts, one fresh reviewer each. A routine, behavior-free change (docs text, comments, copy, a rename) skips steps 3 and 4.
4. **Fix.** As many fix rounds as the class's `fixRounds`. A round fixes the real Blocking and Important findings of all reviewers, except Pre-existing ones ([review-findings.md](references/review-findings.md)). Then each reviewer that raised one reviews the fix diff by [reviewers.md](references/reviewers.md), step 7, where the class's `recheck` allows it: `never`, none; `blocking`, only after the round fixed a Blocking finding; `always`, after each round. `review.mts run` refuses a round or recheck past the gates.
5. **Pull request.** Run `stale.mts` again as in step 3. Run the project's changed-files check once after the last edit by `node <this skill's folder>/scripts/gate.mts --risk <class> --changed <base> -- <check command>` (`--red-tests` on `feat` and `fix` branches: exit 1 when tests pass without the change; exit 3 when the merge-base worktree cannot judge them, as the branch's check passed, so note it and go on), push, and open the pull request. Full suites, browser and end-to-end tests run in CI, never locally: CI's checks gate the merge. The flow ends there: the watcher owns red CI and review threads; without one, the report leaves them to the user.
   - Where `gate.mts` prints `Screenshots: required` (changed UI files), attach before and after screenshots of each changed view by [screenshots.md](references/screenshots.md).

## Size

Build the best known design, in several pull requests when too big for one (data first, then view). Ask the owner before a stopgap or a deferred asked-for part.

## Batch

When the user asks for it or names several tasks for one branch: build them one after another, each with its own Risk line. A critical task leaves the batch. Steps 3 to 5 run once for the branch.

## Roles and texts

- Subagents run on the SessionStart model line: each Claude reviewer on its model and effort; research on `light`. A worker's brief repeats that line under Config facts; `node <this skill's folder>/../../core/config.mts . --get <key>` prints any other config value. This session builds and fixes. Each runs as the plugin's agent your agent notes name, else as a general subagent briefed with the agent's lines.
- A headless session (a worker, nobody watching) runs reviewers, rechecks and verifiers as foreground subagents, independent ones started together in one turn, and never ends its turn while a subagent runs: the session ends with the turn and stops it.
- Scratch files (fields, bodies, commit messages, notes, logs): in a task-named subfolder of the session's scratch folder, never at its top level. Each subagent brief names the subagent's own subfolder: agents of one session share the scratch folder.
- Pull request, issue and comment texts: write only a kind's fields; `node <this skill's folder>/scripts/text.mts <kind> <fields file> <out file>` writes the body file.
- A template wins. Pull request, in the checkout's root: `text.mts pr` prints the repository's template sections, else the owner's default, else the kind's fields. `text.mts pr <fields file> <out file> --issue <issue body file>` fills and checks it at once, without `--issue` for a task without an issue. A template's fields: each section's heading, `(top)` for the text above the first, with its text; `Done when` and `Merge risk` add theirs where it lacks them. Issue: once per run, `text.mts template issue <owner> <template file>` writes the template; on its exit 1, use the kind. Fill its sections, then `text.mts check <file> <template file>`.
- A pull request of a task with an issue holds the repository provider's closing line (`closes`, or the template's closing line). It marks each Done when item of the issue met or not met, with evidence: the kind's `done`, or a template's `Done when` section, one row per item.
- The repository or issue provider answers 403 or 429: stop the call and report its status and `Retry-After` value. Never retry in a loop: retry once at most, and only after the wait it names.
- Questions go where the task brief sends them, else one issue per task in the project's tracker, else the report.
- Report done as Verify in proportion says. After a compaction, reread this skill.
