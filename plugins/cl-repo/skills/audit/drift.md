# Lens: drift

This lens walks from each code claim in the docs to the code. The wording and structure of the docs are the docs lens.

Scope: the docs path after `drift`; none given: `docs/`, ADRs, `GLOSSARY.md`, `AGENTS.md` and `README.md`. At most 10 documents per run, in the order of step 1; `Not checked` names the count left and the next path.

## Per document

1. Read it in full and list the files, symbols, fields and behavior it names.
2. Find the code of each: by the path the document gives, else by search (`git grep -l --untracked`: file names only, untracked source files included; open only the files the Rules allow).
3. Read that code. Each divergence is a candidate that cites the doc line and the code line, or the search that found nothing.

A document that names no code is listed under `Not checked` and skipped. One pass: no second round, no fixes.

## Patterns

| Pattern | The doc | Action |
| --- | --- | --- |
| absent | Describes a file, feature or behavior the code does not have. | rewrite or flag |
| renamed or missing | Names a field or symbol the code spells differently or lacks. | rewrite or flag |
| fixed value | Describes logic where the code holds a constant. | rewrite or flag |
| other approach | Names a pattern or library other than the one the code uses. Cite the one it uses. | rewrite or flag |

`rewrite` when the doc should follow the code; `flag` when the doc may be the side that is right (an ADR, a recorded decision, a planned change) or it is unclear which side is.

Behavior no doc mentions is a finding only when the target text asks for it, with the action `flag` and confidence low.
