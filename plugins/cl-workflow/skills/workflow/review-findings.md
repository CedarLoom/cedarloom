# Review findings

How to treat a finding of any review: the workflow's reviewer, re-check or verifier, a review bot, a person's review thread.

- A finding is real only with a failure scenario: the inputs or state and the wrong result, or the written rule it breaks, shown at file and line or by a check. A nit, a style or wording preference, a "consider" suggestion or a risk without a scenario is not real.
- A real finding gets a fix. One that is not real, or that the head already fixes, gets a one-line answer with the evidence and no change.
- Answer every review thread. Where you may resolve threads, resolve a review bot's thread once it is fixed (the reply names the commit) or answered as not real (the reply gives the evidence). A person's thread stays open for that person.
- A finding whose fix needs the user's decision (scope or product direction, taste, priorities, accepting a risk, a path only the user changes, anything public beyond the change) is neither fixed nor resolved. Ask it as a question of Decide or ask, and take the safer, reversible reading meanwhile where one exists.
