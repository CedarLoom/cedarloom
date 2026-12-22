# cedarloom resources

## `cedarloom resources [--json [--since <t>]]`

What CedarLoom uses on this machine now: a line with its total memory, CPU and process count, a line with the machine's used and total memory, compressed memory, pressure and load, then a table of the components (`workers` with a row per job, `watcher` with its supervisor, run process and their children, `app`, `sandbox` with its VM size and `shared`, and `other`). `--json` prints the watcher script's JSON; `--since <t>` (`<n>m`, `<n>h`, `<n>d` or a date) adds `past`, the watcher's readings since then, oldest first, from the last 24 hours it keeps ([Resources](../watcher/index.md#resources)). The watcher's [Resources](../watcher/index.md#resources) names each component and how it is matched.
