# config set: repository names with a dot as one key segment

## Goal

`cedarloom config set` reaches the section of a repository whose name has a dot, such as `CedarLoom/cedarloom.github.io`.

## Today

`cli/src/cedarloom.mts` splits the key on every dot (the `shortcut:` comment at the `config set` parse), so `repos.CedarLoom/cedarloom.github.io.level` becomes the path `repos`, `CedarLoom/cedarloom`, `github`, `io`, `level`.

## Done when

- A key segment that holds a `/` is read as one `owner/repo` name, including its dots, up to the key that follows it under `repos` (and `watch.repos`).
- `cedarloom config set repos.CedarLoom/cedarloom.github.io.level b` sets `level` in that repository's section; the config loader's check still runs before the write.
- The `shortcut:` comment goes.
- One test in `cli/test/` with that key, which fails when the change is reverted.

Risk: routine.
Size: S

