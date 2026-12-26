# CedarLoom integration

Load this reference only when the session reports `CedarLoom: active` (or `CEDARLOOM_ACTIVE=1`, a CedarLoom SessionStart line, or `cedarloom` on `PATH`). Standalone runs follow [SKILL.md](../SKILL.md) alone.

- **Plan:** the owner approves the plan file before `file` runs; a run nobody can answer (away mode, a scheduled run) stops after `plan`.
- **Issues:** write each with the fields of step 4 of `<the restructure skill's folder>/../refine/SKILL.md` and check it with `cedarloom ready-check <file>`. File after the plan is approved.
- **Risk class:** a move across modules is at least `high`. It is `critical`, on its own branch, when it moves authentication, permission, secret or input validation code, or touches a file at or under a `sensitivePaths` entry or the watcher's built-in sensitive paths (`gate.mjs` refuses a lower class there); a moved sensitive file needs its new path on that list in the same pull request.
- **Build:** run each issue under `cedarloom:workflow` with its class's review, fix rounds and recheck; the workflow decides when a pull request may merge.
- **Subagents:** read-only mapping of independent components runs on the `light` model role. Model roles: `node <the cedarloom:workflow skill's folder>/../../hooks/config.mjs . --roles --agent <claude|codex|antigravity|opencode|copilot>`; where that fails (CedarLoom 0.62.0), use the session's `CedarLoom model roles:` line, else the agent's default model.
