# Files a flow step's worker writes

All in `.cedarloom/` of the worktree. Commit none.

## result.json

`{"summary": "<one line: what you did>", "reason": null}`, with any other field the step's text asks for. A step you could not do: a `reason` and no summary, which fails it.

- `question`: `{"text": "<question>", "options": {"A": {"label": "<1 to 5 words, no ID>"}, "B": {"label": "..."}}, "recommended": "A", "why": "<reason>"}` (2 to 4 options keyed `A` to `D`).
- `default`: a string, the answer you built to a question you may decide yourself.
- `done`: the full SHA of `origin/HEAD` at which every done check already passed.

## pull-request.json

`{"title": "<title>", "fields": {<field>: <text>}}`. The watcher fills the repository's template from it in its own clone; fields it refuses fail the step.

- **Title:** the problem the change ends and its effect, by the project's commit convention, or the title the task names.
- **Fields:** those `node <this file's folder>/../skills/workflow/scripts/text.mjs pr` prints: each section's heading with its text. The summary starts with the problem and its effect, not a list of edits.
- **Closing lines:** each one your brief names, on a line of its own.
- **Done when:** one list row per item of the issue, never a table, in its order: met, not met or not checked, with the evidence or the reason. Not checked holds the merge. An item that a named test proves which only CI runs, in a check of this pull request, is `met, CI runs "<test name>" in <file>`; one that asks for a full suite names the CI job that runs it, as ``the CI job `<name>` ``. Keep the item's words. A check that is skipped here, or a file or test that is not in the pull request's head, proves nothing and holds the merge; name a test with its file. An issue without items: one row per thing you took done to mean. A batch: the items of every issue, in the order the brief names the issues.
- **Merge risk:** its lines, as the command prints them.
- **Check:** `node <this file's folder>/../skills/workflow/scripts/text.mjs pr .cedarloom/pull-request.json <out file> --issue <issue body file>`, with an `<out file>` outside the worktree, without `--issue` for a batch or a task without an issue.

## screenshots/

At most 10 PNG or JPEG files of at most 5 MB each, named with letters, digits, `-` and `_`. Name each in the before and after rows of the pull request's text as `![<what it shows>](.cedarloom/screenshots/<name>.png)`. The watcher uploads them with the pull request where its host takes them, and writes `N/A` with the reason for one it refuses.

## draft.json

`{"ticket": {"title", "body", "risk"}, "parts": [{"id", "title", "body", "blockedBy", "repository"}], "decisions": ["..."]}`. Leave out each key you have no text for, never write an empty one, and give a `ticket` its whole `body`. A draft the run cannot read is not taken, and a failed step leaves the previous draft unchanged.
