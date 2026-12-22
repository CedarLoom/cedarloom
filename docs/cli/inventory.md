# cedarloom inventory

## `cedarloom inventory [<hash> | --session <id> | --job <id> | --bench <started>] [--hash-projects] [--json]`

Prints an [inventory](../monitor.md#inventory): the agent with its version, model, effort and hashed account, and the plugins, skills, agents, hooks and MCP servers that were active, by name, version and scope. It holds no URL, command, argument, environment value or path.

- Without an argument it is the newest session's; `<hash>` names one, `--session` a session by its id, `--job` a watcher's job, and `--bench` a bench run by its `started` time.
- `--hash-projects` replaces the names that come from no public marketplace and not from the agent itself with a hash.
- `--json` prints the stored file with its `hash`.
- It exits 1 for a hash that no file has, and for a session, job or run that recorded none.

## `cedarloom inventory diff <hash> <hash> [--json]`

Prints what the second inventory adds (`+`), lacks (`-`) and holds otherwise (`~`), such as a plugin's version.

- `--json` prints `a`, `b`, `added`, `removed` and `changed`, each item with its `kind`, `name` and `from`, its scope, marketplace or plugin, and a changed one with the `field`, `before` and `after`.
