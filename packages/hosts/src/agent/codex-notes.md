# Agent notes: Codex

- Away: `$cedarloom:away [30|30m|2h|until HH:MM]` and `$cedarloom:away off` set the machine-wide away state that Claude Code sessions share, through the plugin's prompt hook, which adds its line. While away, each prompt carries the away line: ask nothing, chat-text interviews included, and write each open question with your recommendation where the away line sends it. This is an instruction: Codex has no question tool or plan mode for a hook to refuse. With the `mode` setting `away`, every Codex session stays away and `$cedarloom:away off` changes nothing.
- Review: Codex has no built-in review command; a Claude reviewer reviews without one. The workflow's `review.mts run` takes `--agent codex`.
- Agents: the plugin's agents run as the `cedarloom-<agent>` roles where their files are installed.
