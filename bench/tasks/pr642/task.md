# host-capacity: remove the unused per-project worker cap

`plugins/cl-orchestration/skills/coordinate/host-capacity.mts` still accepts a per-project cap (`projects.<name>.maxWorkers` in `host.json`). The watcher counts workers against `maxWorkers` for the whole machine, and no doc lists the per-project key, so it looks unused.

- [ ] Check whether anything still reads the per-project cap; if not, remove it with its tests and any schema entry.

