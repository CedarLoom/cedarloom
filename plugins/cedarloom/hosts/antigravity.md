# Host notes: Antigravity

- Commands: type a plugin skill as `/<name>`, as in `/setup`.
- Questions: the question tool is ask_question. Plan mode is a prompt prefix that no hook can refuse.
- Away: `/away [30|30m|2h|until HH:MM]` and `/away off` run the away script, `node <plugin folder>/hooks/antigravity.mts --away [<span>|off]`, which writes the machine-wide away state that Claude Code sessions share. Run it only for a typed `/away`. While away, the plugin's hook refuses ask_question and gives the rule as its reason; plan mode is not refused, so use none. A `mode` setting of `away` keeps every Antigravity session away: off ends only the machine-wide away.
- Review: Antigravity has no built-in review command; a Claude reviewer reviews without one.
