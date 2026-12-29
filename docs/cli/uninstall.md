# cedarloom uninstall

## `cedarloom uninstall [--purge]`

Removes CedarLoom from this computer. It lists what it will remove and what stays, asks one yes in your terminal, and ends with the `npm` line that removes the command itself.

It removes, in this order:

1. The watcher, with the launchd agent or systemd user unit that starts it ([Start and stop](../watcher/index.md#start-and-stop)).
2. The plugins `cedarloom` and `cedarloom-skills` in Claude Code, Codex, Antigravity and Copilot CLI, by each agent's own commands, and the marketplace `cedarloom` in those that keep one.
3. The review agents, `cedarloom-*.toml`, that [`cedarloom setup`](setup.md) and [`cedarloom update`](update.md) put in Codex's own agents folder. Your other agents there stay.

Your config, the records and the watcher's clones with the [commits of failed runs](../watcher/index.md#commits-of-a-failed-run) stay. `--purge` deletes these folders too, after the same one yes, once every plugin is gone:

- the config folder `$XDG_CONFIG_HOME/cedarloom`;
- the state folder, with the records, the extensions and the workers' worktrees, also what they hold and never pushed;
- the data folder `$XDG_DATA_HOME/cedarloom`, with the watcher's clones and the commits kept there.

Where they are without these variables: [State](../architecture.md#state). Nothing brings them back. Of a folder that is a link, only the link goes. `--purge` refuses a state folder that holds your home folder, and a mishap log elsewhere (`monitor.folder`) stays.

- **A running worker** stops the command before it asks, and so does one that is paused or waits for your answer: it names each and removes nothing. Wait for them, or stop them with [`cedarloom stop`](stop.md). A worker that starts while you answer stops it too, and the watcher starts again. With `--purge`, a task you [took](take.md) also stops it, as its worktree would go.
- **An agent's session** cannot run it: the command refuses, and the [guard](../plugins/guard.md) refuses the call (`guard-switch`). Without a terminal it prints the list, removes nothing and exits 1.
- **A step that fails** is named at the end, with exit status 1. The other agents go on, but the agent whose plugin runs the watcher (`pluginAgent`) keeps its plugins, and `--purge` deletes nothing. Fix the step, then run the command again.
- **A service of another state folder** stays, and nothing is removed, as its watcher needs the plugin too. End that one first with `cedarloom stop` in its environment.
- **Without the plugin** in the plugin agent it goes on only where no watcher, service or worker of it is left; else it names the install command, as only the plugin can end them.
- **Yours to remove**, which it names where it finds them: the clone OpenCode loads the plugin from, with its entry in `opencode.json` or `opencode.jsonc` and its agents; a plugin in an agent whose program is not on `PATH`; and a Claude Code `statusLine` that runs `cedarloom statusline`.
- What CedarLoom wrote into your repositories stays, for example `AGENTS.md`, `cedarloom.json` and the `.cedarloom` folder. So do the labels and settings on the host.

## Uninstall without the command

Only the command ends the watcher and its service: if you ever ran `cedarloom start`, use it as above. Else remove the plugin in Claude Code; removing the marketplace uninstalls it:

```text
/plugin marketplace remove cedarloom
```
