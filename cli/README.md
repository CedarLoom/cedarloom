# cedarloom

The `cedarloom` command starts, stops and steers CedarLoom's [watcher](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher.md) and edits your machine config, from any terminal. It works with the CedarLoom plugin you installed in Claude Code: it runs the plugin's scripts from its install folder and has no code of its own for the watcher or the config. It sets up no repository: that stays the `/cedarloom:setup` skill.

## Install

```sh
npm install --global @cedarloom/cli
```

It needs Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later, and the plugin `cedarloom@cedarloom` installed for the user (scope "user"). It finds it in Claude Code's `installed_plugins.json`, in `$CLAUDE_CODE_PLUGIN_CACHE_DIR` when set, else in `${CLAUDE_CONFIG_DIR:-~/.claude}/plugins`; a command that needs the plugin while it is not installed says how to install it. The command and the plugin share one version: when they differ, each command warns.

## Commands

| Command | What it does |
|---|---|
| `cedarloom start` | Starts the watcher in the background; it refuses while one runs. |
| `cedarloom stop` | Stops the watcher and every worker it started ([Start and stop](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher.md#start-and-stop)). |
| `cedarloom status` | Whether the watcher runs, when its last poll ended, its log file, and the versions of the command and the plugin. |
| `cedarloom logs [-f] [-n <lines>]` | Prints the last lines of the watcher's log (`-n`, 50 by default) and, with `-f`, follows it until interrupted. Without a log yet it says so. |
| `cedarloom list` | The workers, coordinators and weekly runs the watcher has not handled yet: repository, pull request, alerts or issues, runtime and status. |
| `cedarloom poll` | Wakes the watcher for a poll now, at the earliest a minute after its last poll ended. |
| `cedarloom watch add <owner>` | Watches every repository of a GitHub user or organization (`watch.owners`). |
| `cedarloom watch add <owner/repo> [<path>]` | Watches a repository: with the path of its clone (`watch.repos`), or, when its owner is watched, takes it out of `watch.exclude`. |
| `cedarloom watch remove <owner \| owner/repo>` | Stops watching an owner, or a repository: out of `watch.repos`, and into `watch.exclude` when its owner is watched. |
| `cedarloom pause <owner/repo>` | Starts and merges nothing more in a watched repository until `resume` ([Pause](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher.md#pause)). |
| `cedarloom resume <owner/repo>` | Ends the pause. |
| `cedarloom merge on \| off <owner/repo>` | Sets `merge` in the repository's section of the machine config. |
| `cedarloom update` | Updates the marketplace and the plugin for the user, stopping a running watcher first and starting it again with the new version. While `list` shows a worker, coordinator or weekly run as `running` or `needs-you`, it refuses, lists them and exits 1: run it again once they end, or `cedarloom stop` first to stop them. Update the command itself with npm. |
| `cedarloom config show` | The config for the current folder, as the loader resolves it: the files it read, each model role with its layer, the features, the mode and the watcher's settings. |
| `cedarloom config compare` | Compares each host's CedarLoom setup (Claude Code, Codex, Antigravity) with CedarLoom's suggestions and prints one JSON document, `{"rows": [...]}`. Each row has the `host` (`claude-code`, `codex`, `antigravity`), the `key`, the `suggested` and the `actual` value, the `state` (`match`, `differs`, or `missing` where a value is not set or not read) and, unless it matches, the `fix`: a command, or the setting to change. A host without the plugin is one row, `installed`, `missing`, with the install command. An installed host has `installed`, `version` (against the latest release, read with `gh`), `source` (Claude Code and Codex: the marketplace, suggested `CedarLoom/cedarloom#stable`), `enabled`, `hooks` (Claude Code: not turned off by `disableAllHooks` in the user settings; Codex: each CedarLoom hook trusted in `/hooks`), each `features.<name>`, `models.build`, `models.light`, `models.review` and `verifier`, as that host runs them. The suggestions are the loader's defaults, the actual config is the one the loader resolves for the current folder. It writes nothing and exits 1 only when the loader refuses the config. |
| `cedarloom config set <key> <value>` | Sets a key of the machine config. The key is a dotted path (`watch.cleanupTime`); an `owner/repo` name keeps its dots, under `repos` up to the next key of a repository's section (`repos.acme/site.github.io.level`), under `watch.repos` to the end. The value is JSON (`2`, `true`, `["a"]`) or else text; `null` removes the key. |
| `cedarloom doctor [--json]` | Checks the installed plugin and its version, the gh login, the Claude Code version against the plugin's minimum (`engines.claude-code`), the cswap accounts (one with `usageStatus` `relogin_required` or `no_credentials` fails; skipped while cswap is not on the PATH or `host.json` sets `usage.enabled` to `false`), free disk in the home folder against the watcher's 20 GiB floor, the machine config, a ruleset in each repository the machine config names, and the watcher. Exits 1 when a check fails. It writes nothing and runs no model. `--json` prints one JSON document, `{"checks": [...]}`: each check with a stable `id` (`plugin`, `gh`, `cswap`, `disk`, `claude-code`, `config`, `ruleset:<owner/repo>`, `watcher`), a `status` (`pass`, `fail` or `skipped`) and its `text`, with the same exit status. |
| `cedarloom todo [--json \| --script <file>]` | Lists the open steps only you can take, one line each with the reason it is open, from live state: a gh login, a released plugin version that is not installed (`cedarloom update`), a watcher that is not running, a green pull request with merge state `CLEAN` that the watcher leaves to you (labelled `needs-owner`, from a fork, a release-please one, or in a repository where `merge` is off, by the machine config and the `cedarloom.json` of its default branch), with its page, and a `needs-owner` pull request it cannot merge (a conflict, review threads), which you take by hand. It covers the watched repositories (`watch.repos`, and the repositories of `watch.owners` as the watcher picks them). `--json` prints `{"steps": [...]}`: each step with its `kind`, `target` (`owner/repo#number`, empty for this machine), `reason`, and its `command` (an argv) or `page` (a URL to take it by hand). `--script <file>` writes one bash script: each step runs `cedarloom todo --check <kind> [<target>]` again, skips when it is no longer open, asks y/N before it runs the command, and reports a failure without stopping the run; the steps to take by hand are printed at its end, and it exits 1 when a step failed. A repository or check that cannot be read prints a warning and exits 1 with the other steps. |

Every command that changes the machine config (`watch`, `pause`, `resume`, `merge`, `config set`) writes only the machine config, `$XDG_CONFIG_HOME/cedarloom/cedarloom.json` (`~/.config` when the variable is unset or not absolute). It checks the result with the plugin's config loader, the one the watcher uses, and writes nothing that the loader refuses; it writes through a temporary file, then wakes a running watcher so it reads the change on its next poll.

`todo` writes only the script file you name. `list`, `logs` and `status` read the watcher's own state files; the command keeps none.
