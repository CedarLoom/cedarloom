# cedarloom sign-in

## `cedarloom sign-in <agent> --confirm [--json]`

Signs in to an agent's own system account, the one its sessions and workers use without an extension's accounts provider, by running the agent's own command. The app's Accounts page runs it for **Sign in**.

| Agent | Command | Run by CedarLoom |
|---|---|---|
| `claude` | `claude auth login` | yes, and it takes a code |
| `codex` | `codex login` | yes, without a code: the browser hands the sign-in back to this machine |
| `antigravity` | `agy`, which asks as it starts | no, run it in a terminal |
| `opencode` | `opencode auth login` | no, run it in a terminal |
| `copilot` | `copilot login` | no, run it in a terminal |

- `--confirm` is your confirmation; without it the command refuses. The guard refuses the command, and the agents' own sign-in commands, in an agent's session (`agent-sign-in`, [Guard](../plugins/guard.md)).
- It prints JSON lines as they come, as [`cedarloom ext run`](ext.md) does for a long-running action: `{"progress": text}` with the sign-in link, `{"ask": text}` where the agent takes a code and, last, `{"output": {"done": text}}`. Type the code as one JSON line: `"abc#123"`.
- The code goes to the agent's command on its standard input only. What that command prints can hold a code or a token, so CedarLoom shows nothing of it but the link: an error names the command and its exit status. [`cedarloom history`](history.md) records the agent and the outcome.
- The link must lead to the agent's own sign-in page over https. A command that prints none within 60 seconds is stopped, as is one that does not end within 60 seconds of the code or within 14 minutes in all. A command without a code is also stopped when the standard input of `cedarloom sign-in` ends.
- Stopping it (`Ctrl-C`, or **Stop** in the app) ends the agent's command and what it started.
- An agent without a command CedarLoom can run, one that is not on `PATH` and a sign-in that failed exit 1; wrong arguments exit 2.
