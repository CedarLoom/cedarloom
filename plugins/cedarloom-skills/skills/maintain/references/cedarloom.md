# CedarLoom integration

Load this reference only when the session reports `CedarLoom: active` (or `CEDARLOOM_ACTIVE=1`, a CedarLoom SessionStart line, or `cedarloom` on `PATH`). Standalone runs follow [SKILL.md](../SKILL.md) alone.

## Workflow handoff for approved changes

- Run each approved change under `cedarloom:workflow`: treat a refactor across modules as at least `high`, batch several small items on one branch, and run a `critical` item on its own.
- For approved `dependencies` groups, run each group as one pull request under `cedarloom:workflow` (at least `high`, since it changes a dependency).
- Keep the verdict lifecycle (`approved` -> `fixed` with its passing check) recorded in the local knowledge base after each change lands.

## Parallel subagents and away mode

- When fanning out independent components or categories to read-only subagents, use the `light` model role (`cedarloom:research`). Model roles: `node <the cedarloom:workflow skill's folder>/../../hooks/config.mjs . --roles --agent <claude|codex|antigravity|opencode|copilot>`; where that fails (CedarLoom 0.62.0), use the session's `CedarLoom model roles:` line, else the agent's default model.
- **Agent notes:** `node <the cedarloom:workflow skill's folder>/../../hooks/config.mjs --notes --agent <claude|codex|antigravity|opencode|copilot>` prints them; where that fails, the session already holds them.
- While CedarLoom `away` mode is active, run `audit-only` without prompting for missing settings.

## Forge settings

CedarLoom's guard refuses a session's writes to repository and organization settings, rulesets, environments and secrets, so the `forge` category never applies a setting itself there, even after a yes. It opens the pull request with the settings as code, and the pull request body names the command or the apply workflow the user runs.
