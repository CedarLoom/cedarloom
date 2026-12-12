---
name: tune
description: "Prints the measures of the watcher's tasks, headed by tokens per merged change, and proposes three changes at most, each with its measure and run count, for you to decide."
disable-model-invocation: true
metadata:
  when: "On request, for example once a week, and before and after a change to the workflow, its rules or the watcher, to compare the numbers."
  writes: "Nothing: the measures and the proposals in the conversation."
---

# Tune

1. Run `node <skill-folder>/tune.mts --since 7d`, where `<skill-folder>` is this skill's folder (Claude Code: `${CLAUDE_SKILL_DIR}`). It prints the week's measures as JSON. Run it again with `--since 14d --until 7d` for the week before. On a nonzero exit, report its message and stop.
2. Show the user both weeks side by side, `tokensPerMerge` first. `runs.tokensUnread` jobs are missing from the tokens.
3. Propose at most three changes, each one line: the change and where it goes, the measure it should move, how many runs show the problem, and your confidence. A measure's runs are its own count: `merges` for the per-merge measures, `medianHours.claimToPr` and `claimToMerge`; `runs.withOwner` for `prToOwner` and `ownerToMerge`; `runs.tasks` for `firstTryRate`; `runs.jobs` for `ownerStops`; `heldStarts` for the held starts. A measure resting on fewer than 5 runs supports no proposal; say so instead.
   - Removing a harness layer (a rule, hook, skill step or check) that the bench shows does not pay is not counted in the three. Name the bench run it rests on (the CedarLoom repository's `bench/README.md` says where its results live); without one, the removal counts in the three.
4. Ask the user to decide each proposal. Change nothing: each accepted proposal becomes its own task, which the user starts.
