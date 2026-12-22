# Agent notes: Antigravity

- Commands: type a plugin skill as bare `/<name>`, as in `/setup` or `/spec` (Antigravity lists skills without a plugin prefix).
- Questions: the question tool is ask_question. Plan mode is a prompt prefix that no hook can refuse.
- Away: `/away [30|30m|2h|until HH:MM]` and `/away off` run the away script, `node <plugin folder>/hooks/antigravity.mts --away [<span>|off]`, which writes the machine-wide away state that Claude Code sessions share. Run it only for a typed `/away`. While away, the plugin's hook refuses ask_question and gives the rule as its reason; plan mode is not refused, so use none. With the `mode` setting `away`, every Antigravity session stays away and `/away off` changes nothing.
- Review: Antigravity has no built-in review command; a Claude reviewer reviews without one. The workflow's `review.mts run` takes `--agent antigravity`.
- Agents: the plugin's agents run as its `<agent>` subagents.
