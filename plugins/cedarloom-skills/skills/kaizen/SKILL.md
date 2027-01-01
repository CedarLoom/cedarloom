---
name: kaizen
description: "Summarizes recent local sessions, ranks mishap causes and proposes improvements to decide on."
disable-model-invocation: true
metadata:
  writes: "After the user decides: updates the Status line of each decided mishap cause file in the mishap folder. Proposals stay in the conversation; no change to rules, skills, settings, memory or code."
---

# Kaizen

`<skill-folder>` is this skill's folder (Claude Code: `${CLAUDE_SKILL_DIR}`). Change nothing for a proposal: each accepted change becomes its own task started by the user.

## 1. Detect mode

Run `node <skill-folder>/scripts/mishap.mjs mode --json`.

- If `mode` is `"cedarloom"` (or a SessionStart context line reports `CedarLoom: active`), load [references/cedarloom.md](references/cedarloom.md) and run CedarLoom Measures, then [Mishaps](#3-mishaps), then CedarLoom Improve when `improve` is `true`.
- Otherwise (standalone mode), run [Session History](#2-session-history), then [Mishaps](#3-mishaps).

## 2. Session History

1. Run `node <skill-folder>/scripts/mishap.mjs history --since 7d --json` for the current week. Run `node <skill-folder>/scripts/mishap.mjs history --since 14d --until 7d --json` for the previous week. On a nonzero exit or empty window, report the message and continue with [Mishaps](#3-mishaps).
2. Show both weeks side by side: total tokens, sessions, tool calls, per-agent totals, and the top tools by calls.
3. Propose at most three changes, each one line: the change and where it goes, the metric it should improve, how many sessions or tool calls show the pattern, and confidence. When fewer than 5 sessions exist in the window, state the small sample instead of proposing changes from history alone.
4. Ask the user to decide each proposal.

## 3. Mishaps

1. Run `node <skill-folder>/scripts/mishap.mjs top 5 --status returned,new,proposed`. It prints the mishap folder, then five causes with Seen count, slug and status: first the returned ones (done, and seen again on the version that holds the repair or a later one, so the repair did not work), then the most seen undecided ones. If none exist, say so and skip to step 5.
2. Read each cause file (`<slug>.md` in that folder). For each cause, present: title, Seen count, kind, cost, and one proposal: the change, where it lives or runs, and confidence. For a returned cause, say what the shipped repair missed. For a cause seen once, take the smallest change that removes it. For one that keeps coming back, take the first of these that is possible, and say why each one before it is not:
   1. a design in which the mistake cannot happen;
   2. a type that rejects it;
   3. a lint rule or guard whose message names the fix;
   4. a test;
   5. a written rule, only when none of the others can catch it.

   Propose a check (2 to 4) only after it failed on a real past case from the log: try it in a scratch folder on the state that case had, and name the case and the output. Without that proof it is an idea, not a proposal: say what is missing.
3. Ask the user to decide each proposal: accept, decline, or later.
4. Record each decision with `node <skill-folder>/scripts/mishap.mjs status <slug> <status>`, which sets only the Status line with today's UTC date: `accepted` or `declined` for a decision, `proposed` for later, and `done <version>` once shipped, with the first released version that holds the repair (keeping its accepted date).
5. Run `node <skill-folder>/scripts/mishap.mjs top 5 --status accepted` and ask which accepted changes have shipped. Record shipped ones with `node <skill-folder>/scripts/mishap.mjs status <slug> done <version>`.
