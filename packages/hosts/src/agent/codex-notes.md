# Agent notes: Codex

- Commands: type a `cedarloom` skill as `$cedarloom:<name>` (as in `$cedarloom:setup`) and a `@cedarloom/skills` skill as `$cedarloom-skills:<name>` (as in `$cedarloom-skills:spec`); Codex 0.174 requires the plugin prefix for plugin skills.
- Questions: Codex has no question tool or plan mode for a hook to refuse.
- Away: `$cedarloom:away [30|30m|2h|until HH:MM]` and `$cedarloom:away off` set the machine-wide away state that Claude Code sessions share, through the plugin's prompt hook, which adds its line. While away, each prompt carries the away line: ask nothing, chat-text interviews included, and write each open question with your recommendation where the away line sends it. This is an instruction: no hook enforces it. With the `mode` setting `away`, every Codex session stays away and `$cedarloom:away off` changes nothing.
- Review: Codex has no built-in review command; a Claude reviewer reviews without one. The workflow's `review.mts run` takes `--agent codex`.
- Agents: the plugin's agents run as the `cedarloom-<agent>` roles where their files are installed.
