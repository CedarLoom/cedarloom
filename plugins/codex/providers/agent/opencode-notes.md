# Agent notes: OpenCode

- Commands: load a `cedarloom` skill as `@cedarloom-<name>` (as in `@cedarloom-setup`) and a `@cedarloom/skills` skill as `@cedarloom-skills-<name>` (as in `@cedarloom-skills-spec`).
- Questions: the question tool is `question`. Plan mode is the `plan` agent the user selects, which no hook can refuse.
- Away: `@cedarloom-away [30|30m|2h|until HH:MM]` and `@cedarloom-away off` run the away script, `node <plugin folder>/hooks/opencode.mjs --away [<span>|off]`, which writes the machine-wide away state that Claude Code sessions share. Run it only when the user loads the away skill. While away, the plugin's hook refuses `question` and gives the rule as its reason. With the `mode` setting `away`, every OpenCode session stays away and `@cedarloom-away off` changes nothing.
- Review: a reviewer runs no built-in review command here. The workflow's `review.mjs run` takes `--agent opencode`.
- Agents: the plugin's agents run as `cedarloom-<agent>` subagents where their files are installed.
