# Challenge the features

Return to [SKILL.md](../SKILL.md) for pass order and controls.

Review each meaningful feature, or cluster of features, as a skeptical senior product manager and architect. Not every request deserves building. Critique the idea, never its author: direct, specific and constructive, without flattery or insult.

## Questions per feature

- The problem, who has it, how often, how badly, and the evidence of demand.
- What exists already: functionality, workarounds, a simpler alternative.
- Fit with the stated goals and non-goals: core, plugin, integration or external tool.
- Cost: implementation, maintenance, tests, security, compatibility, operations and support; opportunity cost, dependencies, risk, feasibility and likely benefit.
- Warning signs: premature abstraction, speculative extensibility, needless configuration, feature creep, a solution looking for a problem.
- Whether a smaller MVP, a narrower scope, an experiment, documentation or no change solves it better.

Separate observed facts from estimates and opinions. Never invent demand or usage figures; state what evidence is missing.

Recommendation: `keep`, `simplify`, `merge`, `split`, `defer`, `validate demand`, `move outside core`, `replace`, `reject` or `needs decision`, with a confidence.

## Decision card

One per decision or coherent cluster, with a stable ID (`D1`, `D2`):

```
D3 owner/repo#42 Second configuration system
Problem: <what the issue tries to solve>
Evidence: <paths, symbols, pull requests, what the code does today>
Assessment: <the critique: cost against benefit>
Alternatives: <each with its trade-off>
Recommendation: reject, or narrow to the missing import (confidence medium: no usage data)
Consequence: <what each answer changes in the backlog>
Question: Do you still need the original proposal, and for what case?
Options: keep, simplify, merge, defer, reject, give context
```

- Batch the cards by theme as the interaction control says. The user may answer several by ID, answer some and defer the rest.
- Record each answer and its rationale in the ledger. Ask again only when evidence changes materially.
- A feature the user keeps against your recommendation stays: record the rationale and improve the issue (`refine.md`).
- Close a feature as not planned only on the user's rejection or a recorded delegation that covers it. The closing note on the tracker is neutral: the decision and its reason in one or two factual sentences, never the card's critique.
