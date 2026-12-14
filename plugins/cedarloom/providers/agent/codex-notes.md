# Agent notes: Codex

- Commands: type a plugin skill as `$cedarloom:<name>`, as in `$cedarloom:setup`.
- Questions: Codex has no question tool or plan mode for a hook to refuse.
- Away: the session-start line says when this session starts away. While away, ask nothing, chat-text interviews included, and write each open question with your recommendation where the away line sends it. This is an instruction: no hook enforces it. A change of the away state during the session does not reach it, and `$cedarloom:away` cannot set the state here: set it in Claude Code, Antigravity or OpenCode.
- Review: Codex has no built-in review command; a Claude reviewer reviews without one. The workflow's `review.mts run` takes `--agent codex`.
- Agents: the plugin's agents run as the `cedarloom-<agent>` roles where their files are installed.
