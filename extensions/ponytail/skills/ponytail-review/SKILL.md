---
name: ponytail-review
description: Reviews a change with Ponytail's review, read from the pinned Ponytail release, and records its verdict.
---

# Review with Ponytail's review

1. Run `cedarloom ext run ponytail skill-ponytail-review`. It prints the review from the pinned release, whose files it checks by hash first, as JSON with one string per line. If it fails, end the step with its message as the reason: never review from another copy or from memory.
2. Follow it on the change the step names, yourself: start no other reviewer. It is about the change alone: a defect that was there before and that the change does not touch is no finding.
3. Its groups are the severities of the verdict: **Must fix** is `Blocking`, **Should fix** is `Important`, **Nice to have** is `Minor`. Its report is not posted, so write no other.
4. Write the findings to a JSON file in a new temporary folder outside the worktree, a list that is empty where you found nothing: `[{"id": "<its id>", "severity": "Blocking" | "Important" | "Minor", "file": "<path in the repository>", "line": <number or null>, "text": "<the defect in one line of at most 200 characters>", "taken": true}]`. Then record the verdict with the command the step gives, with that file.
