# Docs pass

READMEs, docs sites, changelogs, skill texts and product copy, several documents checked against the code. Commit, and open a pull request when the project uses them (steps 5 and 6 of [SKILL.md](SKILL.md)). The review of step 3 runs when the pass touches code (including whatever the repository's `AGENTS.md` counts as code).

1. **Inventory.** List each document in scope, its generator when it has one (edit the source, then regenerate), and the facts it states.
2. **Two analysts, one editor.** Claude (a subagent) and Codex (`codex exec --sandbox read-only`) each get the same brief: the documents, the code they describe, the repository's `AGENTS.md` and its writing rules.
   - They read separately and return findings only, one format for both (id, document and line, kind, current text, evidence, proposed change).
   - A finding is a statement the code, config or an official source contradicts (with file and line or URL), a missing current feature, stale names or versions, copy that misses its reader, or text that records who decided, when, or a tracker reference.
   - With copy or marketing skills installed (product marketing, copywriting, copy editing, SEO audit), pass their paths to both for the copy findings.
   - Codex missing: a second Claude subagent.
   - Neither edits.
3. **Decide.** The main session alone verifies each finding at its cited file and line or URL, takes or rejects it with a one-line reason, and makes every edit.
4. **Check.** The repository's docs build, text checks and generated-file checks. Report the findings taken and rejected, per analyst.
