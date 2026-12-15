# Docs pass

READMEs, docs sites, changelogs, skill texts and product copy, several documents checked against the code. Commit, and open a pull request when the project uses them (step 5 of [SKILL.md](../SKILL.md)). The review of step 3 runs when the pass touches code (including whatever the repository's `AGENTS.md` counts as code).

1. **Inventory.** List each document in scope, its generator when it has one (edit the source, then regenerate), and the facts it states. List each topic of those documents with its quick and its in-depth document, or "none".
2. **Analysts, one editor.** The configured reviewers are the analysts, run and stopped as steps 2 and 3 of [reviewers.md](reviewers.md) say, a Claude analyst as a general subagent on its model and effort; with one reviewer, two instances of it run. Each gets the same brief: the documents, the code they describe, the repository's `AGENTS.md` and its writing rules.
   - They read separately and return findings only, one format for all (id, document and line, kind, current text, evidence, proposed change).
   - A finding is a statement the code, config or an official source contradicts (with file and line or URL), a missing current feature, stale names or versions, copy that misses its reader, or text that records who decided, when, or a tracker reference.
   - A finding is also a listed topic that lacks one level or both, or two levels that state a fact differently. Where the project keeps an agent table to link, so is agent-specific text in a page for every agent. Such text is a command prefix, tool name or agent claim.
   - The quick level explains the concepts first, one screen per concept, and links to the in-depth level. The in-depth level states every rule, setting, default, limit and failure case, and links back.
   - With copy or marketing skills installed (product marketing, copywriting, copy editing, SEO audit), pass their paths to each for the copy findings.
   - None edits.
3. **Decide.** The main session alone verifies each finding at its cited file and line or URL, takes or rejects it with a one-line reason, and makes every edit. It writes a missing level only when the pass's scope includes that topic, else leaves it open.
4. **Check.** The repository's docs build, text checks and generated-file checks. Report the findings taken, rejected and left open, per analyst.
