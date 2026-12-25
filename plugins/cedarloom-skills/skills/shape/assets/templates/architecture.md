# Architecture checklist

Check each item across every goal. Settle what existing patterns and constraints dictate; ask when trade-offs or boundaries need the owner's choice.

- **Module boundaries:** Identify which modules own each responsibility and where clean seams sit.
- **Interfaces and contracts:** Define public functions, CLI flags, schemas, exit codes, and error contracts between callers and callees.
- **Data and config model:** Specify state shapes, config precedence, storage locations, defaults, and validation at entry points.
- **Dependencies:** Verify runtime and dev dependencies, external tool assumptions, standalone fallbacks, and import boundaries.
- **Trade-offs:** Name the concrete alternatives considered, why the chosen option wins, and what it gives up.
- **Failure modes:** Identify what can fail, how errors propagate without silent swallowing, and how callers recover.
- **Reversibility:** Distinguish two-way doors from one-way doors, rollout and rollback paths, and the blast radius of a wrong change.
