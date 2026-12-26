---
name: ponytail
description: Builds or fixes in Ponytail's mode, read from the pinned Ponytail release.
---

# Work in Ponytail's mode

1. Run `cedarloom ext run ponytail skill-ponytail`. It prints Ponytail's rules from the pinned release, whose files it checks by hash first, as JSON with one string per line. If it fails, end the step with its message as the reason: never work from another copy or from memory.
2. Do the step by these rules, at their default level. The step's own lines win where the two differ, as on what to commit and what to write in the result file.
