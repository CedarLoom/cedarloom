# Research

- Research is for outside dependencies and hard exploration. A question the code answers needs none: read the code.
- No branch and no repository edits. Notes go to a scratch directory outside the repository unless the user asks for them in it, with one exception: a result a later task builds on goes into the repository as a named note file, which the implementation task reads and its issue or pull request names.
- A repository note names the feature it serves and is deleted in the pull request that finishes that feature.
- Two or more independent items: one subagent per item in parallel (`cl-workflow:research`, on the `light` role; Codex: a general subagent briefed as below), each researching directly without further subagents, then one merged answer.
- Research on an item stops once the evidence that settles it is in; what is still open goes into the answer.
- Before a critical change builds on the answer, a fresh verifier (`cl-workflow:verify`) checks each claim against its cited source and its confidence. An answer that records such a check of its current text skips it.
- A debated topic names what is disputed.
- Benchmarks and evaluations: independent or vendor-run, version, harness, model and effort, task count, runs per arm, deltas next to the spread, advertised claims next to measured ones.
- A question that needs running code: a throwaway spike.
  - It answers one question, written down before its first line, and stops once that question is answered.
  - It lives in the scratch directory; one that needs the project's code runs in a copy of the repository there.
  - It never merges. The answer and its evidence (the command and its output) go into the notes, and the change itself starts fresh, with the tests and error handling the spike skipped.
- Subagent brief: the question in one sentence, the decision it feeds and the evidence that settles it, what is already known, the sources to trust, the return format (answer, source URL per claim, confidence), and the scope limit (read-only, no further subagents, stop on an item once the evidence that settles it is in).
