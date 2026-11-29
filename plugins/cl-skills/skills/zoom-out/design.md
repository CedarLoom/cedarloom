<!-- copy of plugins/cl-workflow/skills/workflow/design.md: edit the source, then run node .github/scripts/skills-doc.mjs -->
# Design check

Four questions for a plan or an idea before it is built, each with a test to run against the docs and the code.

## Altitude

The level a change is made at: one call site, one unit, the interface between units, or the product's behavior. The right level is the lowest one where a single edit makes the behavior hold everywhere it must.

- Too low: the same edit at several call sites, or a special case where a rule changed. Test: search for the pattern the plan edits; several hits that need the same edit belong one level up, in the unit they share.
- Too high: a new abstraction, option or framework for one caller. Test: count the callers that exist today; with one, the direct change wins.

## Layers

A layer is a group of units with one kind of job (input handling, domain rules, storage, presentation) that depends in one direction.

- A change belongs to the layer that owns the knowledge it needs: input is validated where it enters, and a domain rule sits with the domain, not in a handler or a view.
- Test: list what the new code must know. Knowledge of two layers in one unit means the wrong place, or a split.
- A lower layer that starts to import a higher one reverses the direction: name the import.

## Seams

A seam is a place where behavior can change without an edit to the callers: a function signature, a module's exports, a file format, a protocol.

- A change behind an existing seam beats a new seam, which is a promise to every later caller.
- Test for a new seam: two real implementations or two real callers today. With one of each, write it inline.
- A change to a seam reaches every caller and every stored value: the plan lists them, or it is incomplete.

## Reuse

Search before building, in this order, and stop at the first that covers the need:

1. The project's own code.
2. The language's standard library and the platform.
3. An installed dependency.
4. A maintained package with a license the project accepts.
5. New code.

- The evidence is the search: the query, where it ran, and the hits by file and line or URL. "Nothing found" names its queries too.
- A candidate covers most of a plan when its use removes more than half of the plan's steps. The plan then becomes that use plus the gap.
- Extending a unit beats a second one beside it: two ways to do one thing cost every reader.
