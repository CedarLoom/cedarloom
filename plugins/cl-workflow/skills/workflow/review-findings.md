# Review findings

How to treat a finding of any review: the workflow's reviewer, re-check or verifier, a review bot, a person's review thread.

- Check each finding at its file and line. It is real when a failure scenario holds there: the inputs or state and the wrong result, or the written rule it breaks. The reviewer states the scenario, or whoever checks the finding shows it from the code. It is not real only when the code contradicts it or no scenario can be shown. A nit, a style or wording preference or a "consider" suggestion that breaks no such rule is not real.
- A written rule is one of the repository's own: its instruction files (`AGENTS.md`, `CLAUDE.md`, rule files), the change's spec and its test rule. A rule from an outside style guide is no failure scenario.
- A real finding gets a fix. One that is not real, or that the head already fixes, gets a one-line answer with the evidence and no change.
- Answer every review thread. Where you may resolve threads, resolve a review bot's thread once it is fixed (the reply names the commit) or answered as not real (the reply gives the evidence). A person's thread stays open for that person.
- A finding whose fix needs the user's decision (scope or product direction, taste, priorities, accepting a risk, a path only the user changes, anything public beyond the change) is neither fixed nor resolved. Ask it as a question of Decide or ask, and take the safer, reversible reading meanwhile where one exists.
