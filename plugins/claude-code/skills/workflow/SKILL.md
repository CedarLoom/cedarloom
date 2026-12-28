---
name: workflow
description: "Picks a task's flow by risk class and works by it, also for research, docs passes and batches. Use when the user wants a task done by the CedarLoom flow, before its first edit."
disable-model-invocation: true
metadata:
  writes: "The risk line `Risk: <class> (<reason>)` before the first edit; commits and a pull request in the project's convention."
---

# Workflow

1. **Classify.** Before the first edit or command, write `Risk: <low|medium|high|critical> (<reason>)` by the risk classes `node <this skill's folder>/scripts/risk-classes.mjs` prints. On exit 1, every change is critical: report the missing package.
   - **Model roles and gates lines:** your brief's Config facts, else `node <this skill's folder>/../../hooks/config.mjs . --roles --agent <claude|codex|antigravity|opencode|copilot>`.
   - A change under `sensitivePaths` (`cedarloom.json`) is always critical: `gate.mjs` refuses a lower class.
   - Low, medium and high run the standard flow below; critical runs the [critical flow](references/critical.md).
   - Templates: [implement-review](assets/flows/implement-review.flow.json), [implement](assets/flows/implement.flow.json), [refine](assets/flows/refine.flow.json), [shape](assets/flows/shape.flow.json), [maintain](assets/flows/maintain.flow.json), [backlog](assets/flows/backlog.flow.json), [triage](assets/flows/triage.flow.json), [analyze](assets/flows/analyze.flow.json), [fix-pull-request](assets/flows/fix-pull-request.flow.json), [full](assets/flows/full.chain.json).
   - Research: run `node <this skill's folder>/scripts/skill-file.mjs research` now, read the file it prints and follow it. A docs pass over several documents: [docs.md](references/docs.md). A bug of unknown cause: [diagnose.md](references/diagnose.md) first. A request that reads two ways: the same with `spec` first.
2. **Build** in this session. A new branch starts from the newest default branch of `origin`, fetched first. Build the change and the callers, tests and docs it breaks, with targeted checks after each edit. Commit by the project's convention, else [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/); `!` only where a user's existing config, command, file format, interface or on-disk state stops working.
3. **Review once.** A task with an issue first runs `node <this skill's folder>/scripts/stale.mjs <owner/repo#n|KEY-n>`: exit 1 ends the task as done with the reason it prints; a default-branch commit it lists touches the branch's files, so merge the default branch in. Without `securityReview`, a low or medium change that `node <this skill's folder>/scripts/behavior-free.mjs` passes skips steps 3 and 4. So does a worker briefed with a review follow-up. Each configured reviewer reviews the branch's diff by [reviewers.md](references/reviewers.md). A review that reports void (its context compacted) reruns as parts, one fresh reviewer each.
4. **Fix.** As many fix rounds as the class's `fixRounds`. A round fixes the real Blocking and Important findings of all reviewers, except Pre-existing ones ([review-findings.md](references/review-findings.md)). Then each reviewer that raised one, fixed or rejected, reviews the fix diff by [reviewers.md](references/reviewers.md), step 6, where the class's `recheck` allows it ([gates](references/critical.md)). `review.mjs run` refuses one past the gates.
5. **Pull request.** Run `stale.mjs` again as in step 3. Run the project's changed-files check once after the last edit by `node <this skill's folder>/scripts/gate.mjs --risk <class> --changed <base> -- <check command>` (`--red-tests` on `feat` and `fix` branches: exit 1 when tests pass without the change; exit 3 when the merge-base worktree cannot judge them: note it and go on), push, and open the pull request. Full suites, browser and end-to-end tests run only in CI. End your own gate run with `gate.mjs --stop`, never `pkill -f` or `killall`. The flow ends there: the watcher owns red CI and review threads, else the report leaves them to the user.
   - Where `gate.mjs` prints `Screenshots: required` (changed UI files), attach before and after screenshots of each changed view by [screenshots.md](references/screenshots.md).

## Size

Build the best known design, in several pull requests when too big for one (data first, then view). Ask the owner before a stopgap or a deferred asked-for part.

## Batch

When the user asks for it or names several tasks for one branch: build them one after another, each with its own Risk line. A critical task leaves the batch. Steps 3 to 5 run once for the branch.

## Roles and texts

- Subagents run on the model roles line: each Claude reviewer on its model and effort; research on `light`. `node <this skill's folder>/../../hooks/config.mjs . --get <key>` prints any other config value. This session builds and fixes. Before the first, read your agent notes, which `node <this skill's folder>/../../hooks/config.mjs --notes --agent <claude|codex|antigravity|opencode|copilot>` prints: each runs as the plugin's agent they name, else a general subagent with its lines.
- A headless session (a worker, nobody watching) runs reviewers, rechecks and verifiers as foreground subagents, independent ones started together in one turn, and never ends its turn while one runs, which would stop it.
- Scratch files: in a task-named subfolder of the session's scratch folder, never its top level; each subagent brief names its own, as agents of one session share the folder.
- Pull request, issue and comment texts: write only a kind's fields. A pull request's title and summary start with the problem and its effect, not a list of edits; in the title, after the convention's prefix. `node <this skill's folder>/scripts/text.mjs <kind> <fields file> <out file>` writes the body file.
- A template wins. Pull request, in the checkout's root: `text.mjs pr` prints the repository's template sections, else the owner's default, else the kind's fields. `text.mjs pr <fields file> <out file> --issue <issue body file>` fills and checks it at once, without `--issue` for a task without an issue. A template's fields: each section's heading, `(top)` for the text above the first, with its text; `Done when` and `Merge risk` add theirs where it lacks them. Issue: once per run, `text.mjs template issue <owner> <template file>` writes the template; on its exit 1, use the kind. Fill its sections, then `text.mjs check <file> <template file>`.
- A pull request of a task with an issue holds the repository provider's closing line (`closes`, or the template's), none for another tracker's issue. Elsewhere in its text no closing word (close, fix, resolve) stands before an issue reference: GitHub would close that issue. It marks each Done when item met, not met or not checked, with evidence or the reason (the watcher merges none with a row not met or not checked; an item proven by a named test that only CI runs, in a check of this pull request, is `met, CI runs "<test name>" in <file>`): the kind's `done`, or a template's `Done when` section, one row per item.
- The repository or issue provider answers 403 or 429: stop the call and report its status and `Retry-After`. Retry once at most, after that wait.
- Questions go where the task brief sends them, else one issue per question with the decision label (`labels.decision`), else the report.
- After a compaction, read this text again, a worker in `.cedarloom/brief.md`.
