# Reviewers

The configured reviewers are on the SessionStart model line. A host without that line reads them from `node <this skill's folder>/config.mts . --json` (`models.review`).

1. **Brief.** Each reviewer gets the same brief: the task, its acceptance rows where it has them, the rules (`AGENTS.md`), the diff range, the repository's path and the findings format below.
2. **Run each.** Independent reviewers run in parallel; in a headless session, as foreground subagents started in one turn.
   - A reviewer the model line names by a candidate on this session's host, or as a review agent: a fresh `cedarloom:review` subagent on that model and effort, its brief with the built-in review commands of your host notes. A host without the plugin's agents: a general subagent briefed with the agent's lines.
   - Any other reviewer: write the brief, then the diff of the range, to `review.txt` in a new, empty folder that `mktemp -d` makes, below `$TMPDIR`, where the watcher counts a worker's reviewer tokens. Take its `run` line from `--json`: a command's, or that of the candidate the model line names. Its findings are its output. The folder keeps the repository's own tool settings out of the run but is no sandbox: a `command` runs with the user's permissions, read-only only as far as its command line makes it.
     - A command's `run` line is one shell line that pipes `review.txt` into `sh -c`. Run it in that folder exactly as printed. Never add a redirection to it or to the command: a `$(cat)` in the command then reads the session's stdin and hangs.
     - A candidate's `run` line is a list of arguments. Run it in that folder as one process with `review.txt` as its stdin.
3. **Cannot run.** A reviewer's tool is missing, logged out or out of quota, or its run exits non-zero: stop the flow and ask, naming the reviewer and its error. No other reviewer stands in for it.
4. **Findings format.** One entry per finding: id (`<reviewer>-<n>`), file and line, severity (Blocking, Important or Minor), the tag Pre-existing where it applies ([review-findings.md](review-findings.md)), evidence, proposed change.
5. **Merge.** This session drops duplicates (the same defect at the same file and line), keeping the first reviewer's. It checks each finding at its file and line ([review-findings.md](review-findings.md)), then takes or rejects it with a one-line reason. The fix round fixes the taken ones.
6. **Report.** The report and the pull request body (the `pr` kind's `review` field) list the findings taken and rejected per reviewer.
7. **Fix round.** The reviewer's brief names the fix range and its taken findings, each to be marked fixed or not fixed with evidence at its file and line. Its rules base, for the rules and the review checklist, is the first review's base, not the fix range's start. A new finding counts only on a line the fix changed.
