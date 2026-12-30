# cedarloom try

## `cedarloom try <owner/repo#n> [--json]`

Runs a pull request on your own computer, opens its page and cleans up after it. The repository's entry in your user config names the commands ([`try`](../watcher/config.md#owners-and-repos)):

```json
{ "repos": { "me/site": { "try": [["pnpm", "install"], ["pnpm", "dev", "--port", "{port}"]] } } }
```

- Where GitHub or GitLab lists a successful deployment of the pull request's newest commit with an `https` address, it shows the newest such link and runs nothing: it needs no commands then, asks nothing and opens no page. On GitLab it looks at the project's newest 100 successful deployments. Where the deployments cannot be read, it says so on stderr and goes on without a link.
- Each command is a program and its arguments, run without a shell in the folder of the pull request. They run in their order, each to its end, and a failed one ends the run. The last one may keep running, as a server does. `{port}` becomes one free port in all of them.
- It shows the title, the author, the commit and the commands, says that they run as you outside any sandbox, and asks. Only `y` or `yes` starts them: **the code of the pull request can then read and change whatever you can**.
- It refuses a pull request from a fork, and a commit other than the one it showed: where the branch moved on in the meantime, nothing runs.
- The commit goes into a folder of its own in `~/.local/state/cedarloom/try` (under `$XDG_STATE_HOME` when set): a new repository with that one commit, without submodules, and no worktree of your clone.
- The commands get the reduced environment of [extensions](ext.md): `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR` and `TZ`, so no token of your shell. `GIT_TERMINAL_PROMPT=0` keeps git from asking, and `CEDARLOOM_TRY` marks the processes the stop ends.
- Once the port answers, it opens `http://localhost:<port>` in your browser. Without `{port}` in a command it opens nothing.
- `Ctrl-C` stops it, and so does closing the terminal. It asks the running command to end, ends every process the commands started after at most 5 seconds, and deletes the folder. The end of the last command does the same. What a command starts elsewhere, such as a container in the background, runs on. After a power cut or a `SIGKILL` of its script, end what is left and delete the folder by hand.
- `--json` prints JSON lines, as [`cedarloom ext run`](ext.md) does for a long-running action: `{"ask", "target", "title", "author", "commit", "commands"}`, then `{"progress", "url"}` once the port answers and, last, `{"output": {"done": text}}`. With a preview it prints only `{"progress", "url"}` with that link and the `output` line. Confirm with the full commit as one JSON line, `"<commit>"`; any other reply runs nothing. What the commands print goes to stderr. The end of its standard input stops it.
- The [app](https://cedarloom.github.io/cedarloom/app/web-ui#pull-requests) runs it with `--json` behind Try this change, on the page of a pull request and of its task.
- A stop exits 0. A refusal, a reply that is no yes and a failed command exit 1, wrong arguments exit 2.
- The [guard](../plugins/guard.md) refuses the command to sessions (`cedarloom-try`), and `try` is a setting only you change. A `cedarloom.json` that sets it is refused.
- It runs on macOS and Linux, WSL included. On native Windows it refuses.
