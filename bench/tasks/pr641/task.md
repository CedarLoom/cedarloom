# fix(cl-repo): smaller setup review findings from #625

**Goal:** Fix the smaller review findings left from the setup reshape in CedarLoom/cedarloom#625: setup texts, its warning detection, one eval and one docs line.

**Why:** The review of CedarLoom/cedarloom#625 raised these after its last fix round. Each is small and none blocks the merge, so they were moved here.

**Done when:**
- Each item under Approach is fixed or closed with a reason.
- The plugin tests and the changed-files check pass.

**Size:** M

**Approach:**

- [ ] `docs/plugins.md`, Working rules: say that a session gets `AGENTS.md` only where `CLAUDE.md` imports it, and that subagents get project rules from their brief.
- [ ] `plugins/cl-repo/evals/skills/setup/fresh-plan/case.yaml`: apply the key allowlist to the committed `cedarloom.json` only, not to the machine config.
- [ ] `plugins/cl-repo/rules/project.md`: offer the Repo rules and Tests lines only where those sections exist, or give a fallback.
- [ ] `plugins/cl-repo/skills/setup/config.md`, Repo config: say what happens when an answer differs from a value the file already sets; `sensitivePaths` stays additive.
- [ ] `plugins/cl-repo/skills/setup/warnings.mts`: support character classes in ruleset patterns, or report the ruleset as unknown coverage instead of protection.
- [ ] `plugins/cl-repo/skills/setup/warnings.mts`: match GitHub's `**` semantics: `**/` is zero or more folders, and a trailing `**` does not cross a slash.
- [ ] `plugins/cl-repo/skills/setup/warnings.mts`: treat `current_user_can_bypass` `exempt` like `always`, so an exempt ruleset is not counted as protection.
- [ ] `plugins/cl-repo/skills/setup/release.md`, npm: with per-package releases, publish each released path from its own tag, and only the released packages.

**Links:**

- CedarLoom/cedarloom#625: the pull request whose review raised these findings.

