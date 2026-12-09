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

## Priority

- Rank correctness, security, data integrity, regressions and critical blockers first, then product value, reliability, maintenance and strategic fit. Weigh reach, impact, confidence, effort, urgency, risk and dependencies.
- Use qualitative levels unless reliable data exists; no false precision.
- Keep priority apart from readiness and status.
- Follow the repository's own labels, milestones and project fields. A new label, a reassignment or a moved milestone commitment is a decision for the user, never a silent change.
- Security reports follow the repository's security policy: no vulnerability detail goes into a public issue.
- No relabeling or rewriting for style alone.

## Gaps

Name the missing prerequisites, unresolved regressions, uncovered acceptance criteria, documentation gaps and important technical debt the review exposed. Search the existing issues first and prefer updating one. Propose a new issue only for concrete, valuable, actionable work with evidence, never to make up for closed ones. Proposals go into the report for the user to file; `bl` creates no issues.
