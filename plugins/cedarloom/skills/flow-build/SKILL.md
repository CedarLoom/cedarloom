---
name: flow-build
description: "Builds one change and hands it to the next step of a flow run. Use when a flow step names it; the workflow skill covers a whole task."
disable-model-invocation: true
metadata:
  writes: "Commits in the worktree and the fields of the pull request."
---

# Build step

Build the task your brief gives, in this session. The run's later steps review, fix and open the pull request.

1. **Task.** Write `Risk: <class> (<reason>)` with the brief's class before the first edit. The Done when list is the acceptance table: name every place the change must reach. A bug of unknown cause: follow `<this skill's folder>/../workflow/references/diagnose.md` first.
2. **Build** the best known design: the change with the callers, tests and docs it breaks. Run targeted checks after each edit. For critical work, build one row at a time, and state the way back before a step that cannot be undone. A stopgap, or an asked-for part left out, is a question for the owner.
3. **Commit** by the project's convention, else Conventional Commits 1.0.0. `!` only where a user's existing config, command, file format, interface or on-disk state stops working.
4. **Check.** After the last edit, run the check command your brief gives. On a `feat` or `fix` branch add `--red-tests`: exit 1 means the tests pass without the change; exit 3 means nothing could judge them, so note it and go on. Full suites, browser and end-to-end tests run only in CI. End your own gate run with `gate.mts --stop`, never `pkill -f` or `killall`.
5. **Screenshots.** Where the check prints `Screenshots: required`, follow `<this skill's folder>/../workflow/references/screenshots.md`.
6. **Report** each Done when item as met, not met or not checked, with its proof or reason. "Done" needs a check that ran and passed; an item proven by a named test that only CI runs, in a check of this pull request, is `met, CI runs "<test name>" in <file>`.
