# cedarloom ready-check

## `cedarloom ready-check <file> [--red-first]`

Runs the plugin's `text.mts ready` on the issue body file and forwards its output and exit code: 0 when ready, 1 on spec failures, 2 on usage or file errors.

- With `--red-first`, once the text rules pass, runs each `Check:` command in a detached worktree of `origin/HEAD` and exits 1 when every check already passes or one exceeds 60 seconds.
