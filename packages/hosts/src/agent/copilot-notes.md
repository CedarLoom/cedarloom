# Agent notes: Copilot CLI

- Commands: type a plugin skill as `/<name>`, as in `/setup`; where Copilot has a command of that name (`/refine`, `/research`), as `/cedarloom-skills/<name>`.
- Questions: the question tool is ask_user. Plan mode is a mode the user selects, which no hook can refuse.
- Away: `/away [30|30m|2h|until HH:MM]` and `/away off` run the away script, `node <plugin folder>/hooks/copilot.mts --away [<span>|off]`, which writes the machine-wide away state that Claude Code sessions share. Run it only for a typed `/away`. While away, the plugin's hook refuses ask_user and gives the rule as its reason. With the `mode` setting `away`, every Copilot session stays away and `/away off` changes nothing.
- Review: a reviewer runs no built-in review command here. The workflow's `review.mts run` takes `--agent copilot`.
- Agents: the plugin's agents run as `cedarloom-<agent>` subagents.
