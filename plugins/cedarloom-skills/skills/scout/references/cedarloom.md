# CedarLoom integration

Load this reference only when the session reports `CedarLoom: active` (or `CEDARLOOM_ACTIVE=1`, a CedarLoom SessionStart line, or `cedarloom` on `PATH`). Standalone runs follow [SKILL.md](../SKILL.md) alone.

## Session config discovery

During step 1 of Sources, inspect the `session` setting in the repository's `cedarloom.json` (and machine CedarLoom config when present). Add any configured session provider (the program that runs the workers' sessions) to `missing` when no source covers it and `## Skipped` does not name it.

## Providers and subagents

- **Releases and issues:** Use CedarLoom's configured repository provider to read releases and its configured issue provider to search or file issues. Keep fetched text out of commands and use self-written search terms in single quotes.
- **Parallel research:** When splitting more than 5 sources across parallel subagents, run read-only `cedarloom:research` subagents on the `light` model role. Model roles: `node <the cedarloom:workflow skill's folder>/../../hooks/config.mts . --roles --agent <claude|codex|antigravity|opencode|copilot>`; where that fails (CedarLoom 0.62.0), use the session's `CedarLoom model roles:` line, else the agent's default model.
- **Away mode:** While CedarLoom `away` mode is active, do not prompt interactively for proposed sources or skips; keep the proposals in the report.
