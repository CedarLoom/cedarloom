# cedarloom guard

Shows the [guard](../plugins/github.md#guard)'s rules ([Guard rules](../plugins/guard.md)), what it answers for a call, and how an administrator locks it. All three commands only read.

## `cedarloom guard list [--repo <owner/repo>] [--json]`

Prints whether the guard is on, and each rule with its id, what the guard does with a match (`refuse`, `ask`, `allow` or `off`, the last three with the config or the [locked settings](../plugins/guard.md#locked-settings) that [change the rule](../plugins/guard.md#change-a-rule)), the row of `actions` that decides it, what it matches, your own reason where you set one, calls it refuses and lets pass, and how often it refused something in the last seven days, with the newest three. The action is the one that holds in the current folder. With `--repo`, whether the guard is on and what `guard.rules` changes is read from the user config for that repository. On a machine with a lock, the locked settings alone say what `guard.rules` changes.

`--json` prints `{"on", "locked", "lock", "repo", "warnings", "refusals", "rules"}`. `locked` says whether an administrator [locked the guard](../plugins/guard.md#lock-the-guard) for some agent on this machine; `on` is then true also where the config switches the guard off. A `faulty` lock does not count, though its hook may still refuse; without `--json` the command says so where the config switches the guard off. `lock` lists each agent that has a lock as `{"agent", "state", "problems"}`: `state` is `locked`, `outdated` (it holds, with other guard code than the installed plugin), `open` (`guard.json` lets the user config switch the guard off), `faulty` or `none`. `warnings` names each config file that is refused, with its first error: the guard leaves it out, and until it is fixed it passes no action and every rule refuses but those the locked settings switch off or set to `allow`; one they set to `ask` still reads `ask` here. Without `--json` they go to stderr. `refusals` is `{"since", "problem"}`: the time from which each rule's refusals count, and why there is no count, or null. The count comes from this machine's [action log](../monitor.md#action-log), over every repository. A log that has no file of these days, cannot be read, or holds a damaged line or a refusal without its rule gives no number, not a zero. Each rule holds:

- `id`, `provider`, `description` and `kind`: `pattern` (the words of the call decide), `check` (code of the guard decides) or `both`.
- `match`: what the rule matches. First `{"check"}`, all of it in words. Then the patterns the rule of a tracker holds as data, each a match by itself: `{"command", "option"}` (`option` where the command needs one), `{"route", "method"}` (any method but `GET` where none is named) or `{"mutation"}`, a GraphQL mutation. `*` stands for any text without a slash and `**` for any text; `**/` also stands for no folder at all, and a route that ends in `/**` also matches the path above it. More words may follow a command. The id of a GitLab project or group counts as no other part of a route.
- `action`: `refuse`, `ask` or `allow`. `row`: the row of `actions` that decides it, or null.
- `reason`: what the refusal tells the session, your own words where you set them. `logs`: which passing calls it logs, or null.
- `lifts`: the rules an `allow` lifts. `layer`: for a rule that is on and has a `row`, the config layer that decides that row: `default`, `user` or `project`, where the project config alone makes it ask. For any other rule, the layer that decides `guard.rules.<id>.action`, or `enabled` where the rule is off or has no action: `user`, `owner`, `local` or `project`, on a machine with a lock only `lock`, the locked settings, else `default`. A refused config file leaves the `guard.rules` of every config out, so it is `default` then. `state`: `on`, `off`, `changed` (it asks or allows, or has your reason) or `locked`; a rule that is `off` has the action `allow`.
- `examples`: `refused`, calls the rule refuses, and `passes`, the nearest ordinary calls it lets through, with the default config. Each is a shell command, or `{"path", "text"}` for a write of a file with the file tool. `when`: what else must hold for them, or null. `refused` is empty for `guard-error` alone, which stands for a failure of the guard, not for a call.
- `refusals`: `{"count", "examples"}`, or null where the top `refusals` names a `problem`. A refused command counts once, however many calls it holds. `examples` holds the newest three as `{"at", "commands"}`: what the action log keeps of the command, or the files the call would have written.

## `cedarloom guard test (<command> | - | --path <path>) [--json]`

Prints what the guard answers when a session in the current folder runs `<command>` in its shell, or writes the file `<path>` with its file tool. It asks the function the hook asks. It runs nothing of the tested command, reads no network and writes no log. As in the hook, the config and the check of a push read the local repository with git.

The answer holds for every agent; where they differ, it is `depends`. A worker's differs in two calls: the guard refuses it a comment marked as dictated and a change of a settings file's `env`. A session cannot ask about an owner's file: the guard refuses any command that names one, unless its program is known to read only.

- `passes`, `logged` (it passes, and the guard notes it in `watcher.log`) or `refused`, with the refusal's text.
- `depends`: the answer needs what the command did not ask, such as an issue's labels on GitHub, the tags of a remote, the new text of a settings file, which agent runs the session, or your own answer to a rule that [asks](../plugins/guard.md#ask). It names each open question, and the answer where the best reply to each lifts the refusal. An `autonomy.actions.ready` list by label may count as unmet, which reads `refused`.
- Below, each rule the call meets, the one that decides marked with `*`.

Give the command as one quoted word: `cedarloom guard test "gh pr merge 5"`. `-` reads it from stdin, whatever characters it holds. Exit code 0 whatever the answer, 1 on an error, 2 on a usage error.

`--json` prints `{"on", "locked", "outcome", "otherwise", "rule", "reason", "asks", "rules"}`: `otherwise` is the other answer of `depends`, else null, `asks` the open questions, `rule` the id that decides or null, and `rules` the rules the call meets as `guard list` prints them.

## `cedarloom guard lock`

Prints the files of the [lock](../plugins/guard.md#lock-the-guard) with their content, the steps to set it up, update it and remove it, and what a broken file does. It runs and writes nothing: an administrator follows the steps. It needs an installed release of the plugin, not a checkout.
