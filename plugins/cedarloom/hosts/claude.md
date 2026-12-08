# Host notes: Claude Code

- Commands: type a plugin skill as `/cedarloom:<name>`, as in `/cedarloom:setup`.
- Questions: the question tool is AskUserQuestion; plan mode is EnterPlanMode.
- Away: `/cedarloom:away [30|30m|2h|until HH:MM]` takes every session of this plugin install on this machine away; `/cedarloom:away off` comes back. While away, or where nobody answers, the plugin's hook refuses AskUserQuestion and EnterPlanMode and gives the rule as its reason. It reads the state at each call, so a change during the session holds at once.
- Review: the built-in review commands are `/code-review <level> [<target>]` and `/security-review`, which takes no argument and compares the branch with origin's default branch. Name both in a Claude reviewer's brief.
