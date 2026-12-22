# Agent notes: Claude Code

- Commands: `/cedarloom:<name>` (core), `/cedarloom-skills:<name>` (`@cedarloom/skills`), or bare `/<name>`.
- Questions: the question tool is AskUserQuestion; plan mode is EnterPlanMode.
- Away: `/cedarloom:away [30|30m|2h|until HH:MM]` takes every session of this plugin install on this machine away; `/cedarloom:away off` comes back. While away, or where nobody answers, the plugin's hook refuses AskUserQuestion and EnterPlanMode and gives the rule as its reason. It reads the state at each call, so a change during the session holds at once. `off` in an interactive session also ends the away the mode started that session in; clearing, compaction and a fork keep the state.
- Review: the built-in review commands are `/code-review <level> [<target>]` and `/security-review`, which takes no argument and compares the branch with origin's default branch. Name `/code-review high` in each Claude reviewer's brief, and `/security-review` for critical work only. `/skill-doctor` audits unused skills and their context cost. The workflow's `review.mjs run` takes `--agent claude`.
- Agents: the plugin's agents run as `cedarloom:<agent>` subagents.
