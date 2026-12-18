# Git and child processes

Each item names what goes wrong and, where the plugins have it, the code that already avoids it; reuse that code instead of writing a new runner.

## Child processes

- **No shell.** Pass an argv to `spawn` or `execFile`, never a command string: through a shell, a branch name or a path becomes a command (`sh` in `plugins/cedarloom/watcher/policy.mjs`, which spawns the program name it is given and sets no `killSignal`: pair it with the program lookup and the timeout below).
- **Windows console windows.** Every spawn that opens a console sets `windowsHide: true`.
- **Program lookup.** Spawn a program by its file, never by its bare name: Windows looks for a bare name in the child's working folder, often a project, before PATH. `gitProgram` in `plugins/*/core/git.mts` finds git in the absolute folders of PATH only.
- **Stopping a process tree.** Windows has no POSIX signals: `kill()` ends the program at once and leaves its children running. End the tree with `taskkill /T /F` from System32, and only while the child has not exited, since Windows may give its process ID to another process.
- **A child that hangs or ignores SIGTERM** keeps the hook or script waiting: give each call a `timeout` and `killSignal: 'SIGKILL'` (`sh` in `plugins/cedarloom/watcher/policy.mjs`).
- **Environment.** Pass the child only the variables it needs. Windows names ignore case (`PATH` is `Path` there); elsewhere `path` is another variable. On Windows a child also needs the system, profile and temp folders: without `SystemRoot` it can fail to load system components (https://docs.python.org/3/library/subprocess.html#popen-constructor).

## Git

- **The caller's `GIT_*` variables** point git at another repository (`GIT_DIR` is set when a plugin script runs inside a git hook) or add configuration: drop them, and turn off prompts so git fails instead of waiting. `childEnv` in `plugins/cedarloom/watcher/policy.mjs` drops the repository variables, and the `GIT_CONFIG_*` ones only inside a hook.
- **Configuration of the repository or the user** can run hooks, an fsmonitor, maintenance or any transport, and a server can offer bundles or stall a transfer. `-c` flags win over every configuration file (`-c core.fsmonitor=false` in `plugins/cedarloom/core/git.mts`); they also check every object and end a stalled transfer. Hooks defined as `hook.<name>` (git 2.54) run even when `core.hooksPath` points at the null device: turn each off through `GIT_CONFIG_*`. A setting no `-c` neutralizes, as a filter, an ssh command, a credential helper or a URL rewrite, is refused in the repository's own config (`hookFreeGit` in the same file), and `-c protocol.ext.allow=never` blocks the `ext::` transport. `-c core.commitGraph=false` makes git read each commit itself, as it takes a commit's tree from a commit-graph file without checking it, and a worker can write that file; on a long history, a `merge-base` that finds no ancestor then walks it all, without the graph's generation numbers.
- **A git directory a worker shares** can have its history and objects rewritten: grafts, a commit-graph, a shallow file or a forged object change what `merge-base` and `diff` report, and no git option turns all of them off. A decision that must hold against the worker reads GitHub, not the clone (`landedFiles` in `plugins/cedarloom/watcher/poll.mts`).
- **Text from git, a server or another program** shown in a terminal can move the cursor or rewrite a line: escape control and bidirectional characters first (`escaped` in `plugins/cedarloom/watcher/policy.mjs`).

## Files

- **Case and device names.** macOS and Windows file systems join names that differ only in case, and Windows opens a device for a name such as `con` or `nul`. Name files in one case and behind a prefix.
- **Links and FIFOs.** An open follows a symbolic link and waits on a FIFO. Reads that must do neither open with `O_NOFOLLOW` and `O_NONBLOCK` (`plugins/cedarloom/providers/session/plain.mts`). Windows has neither flag, and making a link there takes admin rights or developer mode.
- **Check, then use.** CodeQL's [`js/file-system-race`](https://codeql.github.com/codeql-query-help/javascript/js-file-system-race/) flags a check of a path (`existsSync`, `statSync`, `accessSync`) followed by a read, write or open of that path. No local step runs CodeQL, so this fails only in CI. Open the file and handle its error instead: read in a `try` and catch `ENOENT` (`plugins/cedarloom/monitor/report.mts`), check an opened file with `fstatSync` on its descriptor (`readSmall` in `plugins/cedarloom/providers/session/salvage.mts`), and create a new file with the `wx` flag.
- **Flushing a folder** fails on Windows, which cannot open one; NTFS journals the rename instead.
