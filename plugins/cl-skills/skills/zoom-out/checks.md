<!-- copy of plugins/cl-workflow/skills/workflow/zoom-out.md: edit the source, then run node .github/scripts/skills-doc.mjs -->
# Zoom-out checks

The checks of the design check, per mode, and how its findings are ranked. "The guide" is the design guide the check reads with them.

## Idea

1. Need: who lacks it today, and what they do instead. No answer means it need not exist now.
2. Cover: search in the guide's reuse order for a module, platform API or library that does most of it, before you judge.
3. Complexity: the new state, dependency, seam or second way to do one thing it would add.

## Plan

1. Objective: the problem it solves, not its steps, in one sentence from its own text. If you cannot, report one line that names what is missing, and stop.
2. Root cause: the plan removes the cause it names, not a symptom after it.
3. Fit: nothing contradicts the root docs or a recorded decision.
4. Nothing speculative: every step serves the objective, with no option or abstraction for a need nobody has yet.
5. No optimization without a measured bottleneck the plan cites.
6. Altitude and layer by the guide.
7. Reuse: per unit the plan adds, the search for what covers it.
8. Patterns: the plan does each thing the way the codebase already does that kind of thing, or says why not.

## Findings

- **Blocking** in two cases only: an objective that cannot be stated, and a reuse candidate that covers most of the plan or idea, with the search as evidence (query, where it ran, hits by file and line or URL).
- Everything else is **Important** or **Minor**, each with the plan section or the file and line, and the simpler alternative.
- Nothing found: the one line `Zoom-out: clean`.
- A run that ends before every check is done is void, never clean: say which checks are left.
