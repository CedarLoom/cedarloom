# Duplicates, conflicts and dependencies

Return to [SKILL.md](../SKILL.md) for pass order and controls.

Build the graph over the whole scope before planning any close.

1. Index every issue by its restated problem (`verify.md`), component and symptom, not by title.
2. Find exact, near, semantic and partial duplicates, repeated symptoms of one cause, overlapping acceptance criteria, umbrella issues, and alternative solutions to one problem.
3. Tell a duplicate apart from a dependency, from related but independent work, and from tasks kept apart on purpose (one per platform or release).
4. Record each edge in the ledger: `duplicate`, `overlaps`, `blocks`, `depends on`, `supersedes`, `conflicts with`, `alternative to`, `parent of`.

## Canonical issue

- Choose the canonical issue by clarity, history, active work, useful discussion and completeness, not by age.
- Before a source closes, the canonical issue holds every unique requirement, piece of evidence, constraint, acceptance criterion and link of the sources, each credited to its source issue, and any disagreement still open. Verify that in the plan: the canonical `edit` comes first, and the duplicate `close` names it in `duplicateOf`. Move the source's `blocked-by` relationships to the canonical issue first too (its blockers and the issues it blocks): a closed blocker no longer holds its dependents.
- Where separate delivery has value, keep issues apart instead of merging them: a parent with a task list, and a `blocked-by` action for each ordering edge between them. Never fold unrelated work into one large issue.
- Trackers do not merge issue histories: consolidation is an edit, explicit links and duplicate closes.

## Conflicts

Contradicting requirements, competing architectures, incompatible APIs, inconsistent platform assumptions, performance against security goals, duplicated planned infrastructure, circular dependencies, mutually exclusive directions.

- For each conflict, write a decision card (`challenge.md`) with concrete evidence, alternatives and trade-offs, and your recommendation. Never pick a competing design silently.
- Once decided, plan consistent edits across every affected issue, recording the rationale.

## Dependencies

Name prerequisites, ordering, work that can run in parallel and each circular blocker. Map each `blocks` and `depends on` edge to a `blocked-by` action on the waiting issue (`apply.md`) where the tracker CLI supports native dependencies (`gh`, `glab`, `az`, `acli`); on trackers without native CLI dependency flags (`tea`, `fj`, or pasted exports), record the dependency as explicit links in the issue body and state that in the report. `bl` sets no parent/sub-issue hierarchy: write a parent's task list as links in its body and report it clearly. Never claim metadata changed that was not verified.
