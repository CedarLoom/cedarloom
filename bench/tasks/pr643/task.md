# fix: count panes in worktree subfolders as the worker's

## Summary

`panes()` in `adapter/herdr.mts` matches a pane only when its `cwd` or `foreground_cwd` is exactly the worktree root. A pane whose two folders are both below the root is not counted as the worker's.

## Impact

`status` can read a live worker as ended, `stop` can leave it running, and `cleanup` can skip its running-worker refusal. The commit and change checks still apply.

## Expected and actual

- **Expected:** A pane whose folder is the worktree or a folder inside it counts as the job's pane.
- **Actual:** Only the exact worktree path matches.

## Evidence

- `adapter/herdr.mts` line 91 at 65ff188: the `panes` filter compares with `===`.
- Raised by CodeRabbit on CedarLoom/cedarloom-herdr#1.

## Fix

- Match a folder equal to the worktree or starting with the worktree and a `/`.
- Add a status assertion with a pane in a subfolder.

