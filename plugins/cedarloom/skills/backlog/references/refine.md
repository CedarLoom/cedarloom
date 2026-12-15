# Refine and prioritize

## Issue quality

Rewrite an issue only when it is kept and the rewrite is approved. The new body holds:

- the problem, the current behavior and the desired outcome;
- scope and non-goals, acceptance criteria, the verification approach;
- the evidence and links from [verify.md](verify.md) and [graph.md](graph.md); a dependency is a `blocked-by` action, not body text;
- for a bug, the reproduction and environment where known.

Keep the original intent and the useful history: start from the current text, quote or link what you replace, and store the prior title and body in the ledger before the edit. Invent no requirement and prescribe no implementation the issue did not settle.

- Split an oversized issue into deliverables that each have value alone; merge fragments when one issue costs less to track.
- Mark research spikes apart from implementation work.
- A vague, unactionable or abandoned proposal gets a decision card or an approved clarification comment, not a silent close.

## Ready

Add the ready label (`readyIssues.label`, `cl:ready` by default) only once both checks pass on the body the issue will have:

1. `node <workflow>/scripts/text.mts ready <body file>` prints no problem.
2. One spec check: a subagent on the grade `standard` (the plugin's `core/models.json`, or the user config's `grades`) reads the body alone. It replies only `{ "scores": { "goal": n, "checks": n, "scope": n, "context": n }, "confidence": n }`, each score 1 to 5, confidence 0 to 100 that a worker builds the right change from the body alone. `goal`: one outcome a reader can state back. `checks`: each Done when check fails today and passes once the goal holds. `scope`: what stays out is named. `context`: no open decision or missing fact. Save the reply's JSON object alone in `.cedarloom/backlog/` and run `bl spec <reply file>`. Exit 2 (a malformed reply): ask the subagent once more; a second exit 2 counts as a rewrite.

Exit 1 asks for one rewrite: of the criteria it names, or of the whole body when only the confidence is low. The rewrite is an approved `edit`, then both checks again. A shortfall left after it goes to the user on a decision card, never into a second rewrite. The spec check is a trial: it stays only while it flags weak specs and passes strong ones.

## Priority

- Rank correctness, security, data integrity, regressions and critical blockers first, then product value, reliability, maintenance and strategic fit. Weigh reach, impact, confidence, effort, urgency, risk and dependencies.
- Use qualitative levels unless reliable data exists; no false precision.
- Keep priority apart from readiness and status.
- Follow the repository's own labels, milestones and project fields. A new label, a reassignment or a moved milestone commitment is a decision for the user, never a silent change.
- Security reports follow the repository's security policy: no vulnerability detail goes into a public issue.
- No relabeling or rewriting for style alone.

## Gaps

Name the missing prerequisites, unresolved regressions, uncovered acceptance criteria, documentation gaps and important technical debt the review exposed. Search the existing issues first and prefer updating one. Propose a new issue only for concrete, valuable, actionable work with evidence, never to make up for closed ones. Proposals go into the report for the user to file; `bl` creates no issues.
