# Refine and prioritize

Return to [SKILL.md](../SKILL.md) for pass order and controls.

## Issue quality

Rewrite an issue only when it is kept and the rewrite is approved. The new body holds:

- the problem, current behavior and desired outcome (`**Goal:**`);
- scope and non-goals (`**Not in scope:**`), and the `**Done when:**`, `**Risk:**` and `**Size:**` lines as `bl ready-check` requires them (at most 200 words, 1 to 6 `**Done when:**` items (up to 8 for size `L`), no open question, every issue number with its repository);
- the evidence and links from `verify.md` and `graph.md`; record ordering dependencies as `blocked-by` actions where the tracker supports them;
- for a bug, reproduction steps and environment where known.

Keep the original intent and useful history: start from the current text, quote or link what you replace, and store the prior title and body in the ledger before the edit. Invent no requirement and prescribe no implementation the issue did not settle.

- Aim for size `M`: merge fragments of one area or the same files into one issue. An `L` issue with independent deliverables may get a proposed split with `refine split`; never split on your own or force one.
- Mark research spikes apart from implementation work.
- A vague, unactionable or abandoned proposal gets a decision card or an approved clarification comment, not a silent close.

## Risk label

An issue whose body gets a `**Risk:**` line also gets the one label of that class (`cl:risk:<class>`, or the prefix of CedarLoom's config).

1. Read the issue's labels and the repository's labels into JSON files (for example `gh issue view <n> -R <repo> --json labels`, `gh label list -R <repo> --limit 1000 --json name`) and run `bl risk-label <body file> --ticket <file> --repo-labels <file> --issue <ref> --tracker <name>` (the CLI's name; leave it out with CedarLoom active).
2. Show its label in the dry run beside the `edit`. A plan takes no risk label: after the approved edit is done, read the labels again and rerun `bl risk-label`, as some writes replace the whole list, then run each `run:` command yourself as printed, before any ready label.
3. It never lowers a class: put a `propose only` line on a decision card, and run its `user:` command only on the user's yes.
4. A refused command: stop there, report that exact command and each one after it for the user, and go on. Never write the label another way.
5. No label in the repository: the `**Risk:**` line stands alone; say so in one line and create no label.

## Ready

Add the repository's ready label (for example `ready`, or the label configured by CedarLoom when active) only once both checks pass on the body the issue will have:

1. Write the candidate body to a file inside `.cedarloom/backlog/` (or a temporary file outside the repository) and run `bl ready-check <body file>`. It exits 0 only when the body passes the ready rules, and prints each rule it breaks.
2. Run one spec check: a read-only reviewer subagent reads the body alone and replies with only `{ "scores": { "goal": n, "checks": n, "scope": n, "context": n }, "confidence": n }`, each score 1 to 5 and confidence 0 to 100 that an implementer can build the right change from the body alone. `goal`: one outcome a reader can state back. `checks`: each Done when check fails today and passes once the goal holds. `scope`: what stays out is named. `context`: no open decision or missing fact. Save the reply's JSON object in `.cedarloom/backlog/` and run `bl spec <reply file>`. On exit 2 (malformed reply), ask once more; a second exit 2 counts as a rewrite.

Exit 1 from `bl spec` asks for one rewrite of the criteria it names, or of the whole body when only confidence is under 70. The rewrite is an approved `edit`, then both checks run again. Any shortfall remaining after one rewrite goes to the user on a decision card, never into a second rewrite.

## Priority

- Rank correctness, security, data integrity, regressions and critical blockers first, then product value, reliability, maintenance and strategic fit. Weigh reach, impact, confidence, effort, urgency, risk and dependencies.
- Use qualitative levels unless reliable data exists; no false precision.
- Keep priority apart from readiness and status.
- Follow the repository's own labels, milestones and project fields. A new label, a reassignment or a moved milestone commitment is a decision for the user, never a silent change.
- Security reports follow the repository's security policy: never put vulnerability details in a public issue.
- No relabeling or rewriting for style alone.

## Gaps

Name missing prerequisites, unresolved regressions, uncovered acceptance criteria, documentation gaps and important technical debt exposed by the review. Search existing issues first and prefer updating one. Propose a new issue only for concrete, valuable, actionable work with evidence, never to make up for closed ones. Proposals go into the report for the user to file; `bl` creates no issues.
