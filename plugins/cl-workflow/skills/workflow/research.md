# Research

- Research is for outside dependencies and hard exploration. A question the code answers needs none: read the code.
- No branch and no repository edits. Notes go to a scratch directory outside the repository unless the user asks for them in it, with one exception: a result a later task builds on goes into the repository as a named note file, which the implementation task reads and its issue or pull request names.
- A repository note names the feature it serves and is deleted in the pull request that finishes that feature.
- Deep research ([SKILL.md](SKILL.md) step 1), or two or more independent items: one subagent per item in parallel (the plugin's `cl-workflow:research` agent where available, with the `research` task's model and effort ([models.md](models.md)) passed in the call; Codex: a general subagent briefed as below), each researching directly without further subagents, then one merged answer. A session that itself runs on `fable` works the items one after another instead ([fable.md](fable.md)).
- Research not run as the `cl-workflow:research` agent: research on an item stops once the evidence that settles it is in; what is still open goes into the answer.
- Standard and deep: before the answer is handed on or a task builds on it, a subagent that did not write it checks each claim against its cited source and its confidence (Claude Code: `cl-workflow:verify`, on the `verify` task). An answer that records such a check of its current text skips it.
- Every external claim carries an official source URL or the mark "unverified". Debated or uncertain topics get a confidence level and name what is disputed.
- Benchmarks and evaluations: independent or vendor-run, version, harness, model and effort, task count, runs per arm, deltas next to the spread, advertised claims next to measured ones.
- A question that needs running code: a throwaway spike.
  - It answers one question, written down before its first line, and stops once that question is answered.
  - It lives in the scratch directory; one that needs the project's code runs in a copy of the repository there.
  - It never merges. The answer and its evidence (the command and its output) go into the notes, and the change itself starts fresh from its plan, with the tests and error handling the spike skipped.
- Subagent brief: the question in one sentence, the decision it feeds and the evidence that settles it, what is already known, the sources to trust, the return format (answer, source URL per claim, confidence), and the scope limit (read-only, no further subagents, stop on an item once the evidence that settles it is in).
