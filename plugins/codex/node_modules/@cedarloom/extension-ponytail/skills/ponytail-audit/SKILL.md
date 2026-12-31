---
name: ponytail-audit
description: Audits a repository with Ponytail's audit, read from the pinned Ponytail release, and hands its findings over as plan items.
---

# Audit with Ponytail's audit

1. Run `cedarloom ext run ponytail skill-ponytail-audit`. It prints the audit from the pinned release, whose files it checks by hash first, as JSON with one string per line. If it fails, end the step with its message as the reason: never audit from another copy or from memory.
2. Follow it on the whole repository. Change nothing, and write nothing to the repository's host: no issue, comment, label or edit.
3. Hand the findings over in the result file as `"drafts"`, in place of its report: at most 10 entries, the most important first, and an empty list where you found nothing. The watcher files them as one plan issue, whose items the owner accepts or drops.

## The security findings

All of them go into one entry, the first: `{"security": <how many there are>, "body": "<each with its file, its case and its fix>"}`. The plan shows their number alone, and the entry stays on this machine. A finding that is partly about security belongs here. No other entry, and not the summary, says more about them than their number: no file, component or detail.

## Every other finding

One entry each:

- `key`: `<kind>:<path>`, the same in each later audit, so never a wording: the kind is `bug`, `risk`, `scale`, `test`, `speed` or `lean`.
- `title`: the issue's title, at most 200 characters.
- `why`, `impact`, `evidence`: one line of at most 500 characters each: the problem with its case, what happens if it stays, and a file and line or a command with its output.
- `removal`: true when the fix deletes a feature, something a person or a program can use today, else false. Dead code that nothing reaches is no feature. The body of a removal says what its users lose.
- `risk`: the risk class of the fix, by the worst outcome if it is wrong. `low`: nothing runs differently, as in docs, comments, tests and dead code. `medium`: behavior of one part changes, easy to undo. `high`: it can break the build, the release or another part, or changes shared behavior or a dependency. `critical`: it can harm people, security, data or money, or cannot be undone. In doubt the higher one.
- `body`: the issue as a worker builds it without a question, at most 150 words: a line `**Goal:** <the result>`, then `**Done when:**` with 1 to 6 list items that each end in ``Check: `<a command that proves it>` ``, then a line `**Size:** S`, `M` or `L`. No line ends in a question mark.

The entries are as public as the repository: no path of this machine, and each login in backticks.

The summary is one line: what you audited, how many findings there are and how many of them are about security.
