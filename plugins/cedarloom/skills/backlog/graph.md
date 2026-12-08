# Duplicates, conflicts and dependencies

Build the graph over the whole scope before planning any close.

1. Index every issue by its restated problem ([verify.md](verify.md)), component and symptom, not by title.
2. Find exact, near, semantic and partial duplicates, repeated symptoms of one cause, overlapping acceptance criteria, umbrella issues, and alternative solutions to one problem.
3. Tell a duplicate apart from a dependency, from related but independent work, and from tasks kept apart on purpose (one per platform or release).
4. Record each edge in the ledger: `duplicate`, `overlaps`, `blocks`, `depends on`, `supersedes`, `conflicts with`, `alternative to`, `parent of`.

## Canonical issue

- Choose it by clarity, history, active work, useful discussion and completeness, not by age.
- Before a source closes, the canonical issue holds every unique requirement, piece of evidence, constraint, acceptance criterion and link of the sources, each credited to its source issue, and any disagreement still open. Verify that in the plan: the canonical edit comes first, the duplicate close names it in `duplicateOf`. The source's blocked-by relationships move to the canonical issue first too, its blockers and the issues it blocks, each a `blocked-by` action: a closed blocker no longer holds its dependents.
- Where separate delivery has value, keep the issues apart instead of merging them: a parent with a task list, and a `blocked-by` action for each order between them. Never fold unrelated work into one large issue.
- GitHub merges no issue histories: consolidation is an edit, links and closes.

## Conflicts

Contradicting requirements, competing architectures, incompatible APIs, inconsistent platform assumptions, performance against security goals, duplicated planned infrastructure, circular dependencies, mutually exclusive directions.

- For each, a decision card ([challenge.md](challenge.md)) with the concrete evidence, the alternatives and their trade-offs, and your recommendation. Never pick a competing design silently.
- Once decided, plan consistent edits of every affected issue, with the rationale.

## Dependencies

Name the prerequisites, the order, the work that can run in parallel and each circular blocker. Map each `blocks` and `depends on` edge to a `blocked-by` action on the waiting issue ([apply.md](apply.md)), never to a text link: the watcher holds a ready issue only while GitHub's blocked-by relationship names an open blocker. `bl` sets no sub-issue relationship: write a parent's task list as links in its body and say so in the report. The report names each relationship set or removed. Never claim metadata changed that was not.
