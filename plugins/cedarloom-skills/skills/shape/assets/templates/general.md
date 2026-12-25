# General checklist

Check each item across every goal. Settle what the codebase, docs, or clear best practice already answer; ask what needs the owner's choice.

- **Goal clarity:** State the concrete outcome of each goal, who benefits, and what success looks like.
- **Multi-goal priorities and interactions:** Order goals by priority, surface where goals reinforce or conflict with each other, and note what can ship independently.
- **Scope (in and out):** Name what is included now and what explicitly stays out.
- **Constraints:** Identify compatibility, security, performance, platform, timeline, or repository rules that bound the work.
- **User-visible behavior:** Cover CLI, API, UI, defaults, error messages, and migration impact for existing callers.
- **Edge cases:** Check empty or missing inputs, invalid states, concurrency, non-interactive runs, and boundary conditions.
- **Risk class and verification:** Classify risk as `low`, `medium`, `high`, or `critical` with its reason, and name the observable checks that prove the work done.
