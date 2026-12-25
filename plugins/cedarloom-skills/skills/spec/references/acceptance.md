# Acceptance table

Every non-trivial spec defines an acceptance table before implementation starts. A ready issue with concrete `Done when` items and `Check:` commands serves the same role.

## Columns

Each requirement gets one row with four fields:

| Column | What it names |
| --- | --- |
| Requirement | The caller-visible behavior or constraint that must hold. |
| Instrument | The check that proves it (unit test, integration test, CLI command, or screenshot). |
| Wrong implementation rejected | A plausible broken or incomplete change that this check catches and fails on. |
| Where observed | The exact test name, command output, exit code, file, or view that shows pass or fail. |

## Rules

- Every check must be able to fail before the change and pass after it. A check that passes on an unimplemented stub or broken code proves nothing.
- Assert caller-visible behavior against explicit expectations rather than mirroring internal implementation details.
- List every place the change must reach alongside the table: callers, tests, fixtures, configuration, generated files, and docs that state changed facts.
- Name the new tests required by the project's test rules, or explicitly state why no new test is needed.
- A spec provided by a user, command or automation counts as ready for implementation when it carries this table (or equivalent `Done when` items with runnable checks).
