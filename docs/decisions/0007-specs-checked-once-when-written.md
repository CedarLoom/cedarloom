# 0007: Specs checked once when written, and one completion check

## Context

A worker builds from its issue alone, so the issue is its spec ([0004](0004-github-work-queue-one-worker-per-issue.md)). A weak spec costs a whole worker run.

The critical flow checks a spec with a fresh verifier before each build ([The critical flow](../workflow.md#the-critical-flow)). That separate check cost about a tenth of output tokens.

74 merged issues show what a good spec looks like. Of the issues up to 200 words, 63% merged on the first try; none of the 11 over 300 words did. Issues with an Approach section merged on the first try in 33% of cases, issues without one in 58%.

## Decision

- **Template.** A spec has a Goal (at most 40 words), a Why (at most 60 words, optional), Done when (1 to 6 items, 1 to 8 at size L, each with a command check), a Size of S, M or L, Not in scope and Links. It holds at most 200 words and no Approach section. The exception is a ticket whose owner accepts how it gets built (`autonomy.approvePlans`): its last part, `## How it will be built`, holds at most 150 words of its own.
- **Check when written.** The deterministic `text.mts ready` checks a spec against the template. It gates every ready label and every pick of a ready issue.
- **Model check on trial.** The backlog skill runs one cheap check on the grade `standard`. It stays only if it flags at least 6 of 9 weak graded issues and fewer than 2 of 9 strong ones.
- **No spec check before the build.** The written spec stays, and one completion check after the build judges the change against it.

## Consequences

- Code checks a spec once, when it is written, not on each build that reads it.
- An issue the gate refuses starts no worker. Its author fixes the text.
- The critical flow drops its spec check step.
- Work that fits no size up to L splits into several issues before it is marked ready.
- The model check costs tokens only in the backlog skill, and only while its trial runs or after it passes.

## Rejected options

- **A spec check before each build.** It costs about a tenth of output tokens and repeats on every build of an unchanged spec.
- **Longer specs with an Approach.** The merged issues show fewer first-try merges with an Approach and over 300 words.
- **A model check as the gate.** The deterministic check gives the same answer each time and costs no tokens. A model check must first earn its place in the trial.
- **No check when written.** A weak spec would then show only as a failed or reworked worker run.
