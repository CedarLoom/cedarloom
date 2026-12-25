# CedarLoom integration for research

Load this reference only when session context includes `CedarLoom: active`. These steps extend [SKILL.md](../SKILL.md) with CedarLoom workflow, agent, and model-role hooks.

- **Non-research items (`workflow`):** An item of another kind in the task runs by its own flow of the `cedarloom:workflow` skill.
- **Parallel research (`light` role):** Run parallel independent items as the CedarLoom `research` subagent (`cedarloom:research`, as your agent notes name it: `node <the cedarloom:workflow skill's folder>/../../hooks/config.mts --notes --agent <claude|codex|antigravity|opencode|copilot>`, else the session holds them) on the `light` model role.
- **Model roles:** `node <the cedarloom:workflow skill's folder>/../../hooks/config.mts . --roles --agent <claude|codex|antigravity|opencode|copilot>`; where that fails (CedarLoom 0.62.0), use the session's `CedarLoom model roles:` line, else the agent's default model.
- **Shared scratch folder:** Place scratch files and spikes in a task-named subfolder of the session's scratch folder, never at its top level. Name each subagent's own subfolder in its brief because agents of one session share the scratch folder.
- **Critical claim check (`verify`):** Before a critical change builds on the answer, run a fresh `cedarloom:verify` subagent on the verifier model role to check each claim against its cited source and confidence. Skip this check when the answer already records a `cedarloom:verify` check of its current text.
