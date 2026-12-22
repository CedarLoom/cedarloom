# cedarloom doctor

## `cedarloom doctor [--json]`

Checks the plugin's install, its setup on this machine and each agent's hooks, then adds advice.

- It checks:
  - the plugin's install in the plugin agent (`pluginAgent`), which its line names, and its version; a missing install of a host the user config's `agents` name, with its CLI on PATH, names `cedarloom update` as the fix; in Claude Code it fails while `claude plugin list --json` names an error that keeps the plugin from loading, such as a cedarloom-skills release outside the plugin's range, and names it;
  - the repository host login of the user config's repository provider, and the login of each issue provider on another host, those of `providers.issueMap` too;
  - the Claude Code version against the plugin's minimum (`claudeCode` in its `release.json`);
  - the cswap accounts through the plugin's accounts provider (one with `usageStatus` `relogin_required` or `no_credentials` fails; skipped while `accounts.claude` is `signed-in`, cswap is not on the PATH, or `host.json` sets `usage.enabled` to `false`);
  - free disk in the home folder against the watcher's 20 GiB floor;
  - the user config;
  - the guard: whether it failed to run in the last 7 days, from `guard-failure.json` in the watcher's state folder, which the guard writes on this host as it refuses a call it could not check (a sandboxed worker's stays in its sandbox); the watcher logs the newest as an error and sends it as a notice, once per cause a day;
  - the heartbeat: a `note` line while the user config sets no `notify.heartbeat`; else the time of the watcher's last ping and whether it was sent, from `heartbeat.json` in its state folder, which fails when it was not sent, with `watcher.log` saying why and is skipped before the first ([Heartbeat](../watcher/scheduled.md#heartbeat));
  - the repository and issue providers of the user config, and of each repository whose `repos` entry names its own, each marked `(experimental)` where it is ([Config](../watcher/config.md#keys)); a repository's line fails when the loader refuses its config, and the first line when the installed plugin's loader prints no providers;
  - when the user config sets `workers.antigravityToken`, a passing line marking container-sandboxed Antigravity workers `(experimental, untested live)` ([Sandbox](../providers/sandbox.md#the-container-sandboxes));
  - each agent's usage lines with their source (Claude's per cswap account from the plugin's accounts provider while `accounts.claude` resolves to `cswap`, which fails when they cannot be read, as the watcher then holds Claude starts; else the user config's `usage.lines` or the default; skipped while `host.json` sets `usage.enabled` to `false`);
  - a `note` line naming each worker agent (`claude`, `codex`, `antigravity`) that the plugin's usage reader finds signed in (an active account read ok) but the user config's `agents` lacks, where no graded role runs, with the `config set agents` command that adds it (none while `usage.enabled` is `false`);
  - a ruleset in each repository the user config names that the watcher polls (a watch entry, or a `repos` section of a watched owner's repository; none for one switched off with `enabled: false`), read for all of them at once (a `note` line where a private repository answers with GitHub's 403 upgrade message: GitHub Free shows no rulesets of a private repository; one its host answers 404 for fails with the config keys that name it and the `cedarloom config set ... enabled false` command that stops watching it);
  - the watcher;
  - the hooks of each agent with the plugin that the user config's `agents` lists, and of the plugin agent; another agent's hooks get a `skip` line.
- It runs these reads at once, and prints its lines in a fixed order once all are read.
- For the hooks, an agent fails where `config compare` finds the plugin or its hooks off or untrusted there (its `enabled` and `hooks` rows).
- Doctor then runs each hook the agent starts at a session's startup and before its shell tool once, those of one event at once and the startup's first, from the agent's hook file, with planted input, a temporary state folder and a temporary `CLAUDE_PLUGIN_DATA`.
- A hook fails that does not start, exits non-zero, prints output that is no JSON object or writes a `cedarloom: ` warning line to stderr; so does a hook file with no hook.
- While the feature `guard` is on, the guard must refuse the planted `gh pr merge 1 --squash`; while `rules` is on, the startup must add the working rules.
- Then it adds one `note` line of advice per finding about the skills and plugins of Claude Code and Codex, the subagents of Claude Code and the MCP servers of the current folder's `.mcp.json`, in user scope and in the current folder, each with its evidence:
  - `loaded twice: <skill>` (an enabled plugin's skill and a skill folder of the same name for one agent);
  - `stale plugin record: <plugin>@<marketplace>` (its marketplace no longer lists it, or the marketplace or its folder is gone);
  - `no lock entry: <skill>` (a global skill folder without an entry in `~/.agents/.skill-lock.json`: nothing updates it);
  - `record bloat: <plugin>@<marketplace>` (its `local` and `project` records whose project folder is gone, with the count and the folders they sat under);
  - `unused for 30 days: <name>` (a skill, subagent or MCP server with no use in the plugin's usage scan whose file is older than 30 days; the scan runs only while `monitor.scripts` is on and the plugin is installed in the plugin agent, else one `skip` line says use is unknown; doctor keeps a scan's rows in `usage-scan.json` in the watcher's state folder with the UTC day and the plugin version, and reuses them that day while the plugin keeps that version, even once the scan would no longer run).
- It also adds one `note` line per project under `${CLAUDE_CONFIG_DIR:-~/.claude}/projects` whose `memory/MEMORY.md` passes 200 lines or 25 KB, the part Claude Code loads at session start: `auto memory does not fully load: <repository or folder>`, with the lines and bytes that do not load, named by the one repository the usage scan gives the folder's sessions of the last 30 days, else by the folder name.
- Last, it adds one `note` line per third-party skill in `~/.agents/.skill-lock.json` (its `local` ones aside) and per plugin of Claude Code and Codex, CedarLoom's own aside, with its [CedarLoom Directory](https://cedarloom.github.io/directory/) rating: `Directory: <name> (<kind>[ in <agent>], <owner/repo/path>): score <score>, flags <flags>` (or `no flags`), with `installed commit <sha> is not the rated <sha>` where the plugin's installed commit differs from the one the Directory rated, or `unrated` where the Directory has no record of it, its index entry is not in the Directory's format, or it has no GitHub source.
- Doctor identifies an item as the Directory does, by its repository and path, else by its marketplace and name.
- It reads the Directory's public `index.json` and the record of each installed item the index lists, and caches for a day under `${XDG_CACHE_HOME:-~/.cache}/cedarloom/directory` only the fields it reads from each, once they pass its format checks.
- An index entry counts only with a Directory id, a kind of `skill`, `plugin` or `extension`, and a numeric score; doctor refuses an index with no such entry, and a record with a flag that is not a lowercase, hyphenated name.
- It sends no local file contents, though a record request names an installed item.
- A flag is advice and fails no check; a `skip` line says when the Directory, an item's record or a file that lists installed items could not be read.
- Doctor refuses a record download over 1 MiB and an index over 32 MiB, before reading the rest of its body.
- A skill's lock entry keeps no commit, so a skill gets no commit note.
- A plugin's agents count with their plugin; an agent file outside a plugin records no source and gets no line.
- Exits 1 when a check fails; advice alone exits 0.
- It writes no state but the Directory cache and the day's usage scan, and runs no model.
- `--json` prints one JSON document, `{"checks": [...]}`: each check with a stable `id` (`plugin`, `login`, `login:<issue provider>` (each issue provider on another host than the repository provider's, those of `providers.issueMap` too), `cswap`, `disk`, `claude-code`, `config`, `usage-lines:<agent>` (`usage-lines` while skipped), `agents` for the signed-in agent note, `ruleset:<owner/repo>`, `watcher`, `hooks:<agent>` (`hooks` when config compare fails), `skills:<kind>:...`, `memory:<folder>` and `directory:skill:<name>` and `directory:plugin:<claude-code or codex>:<plugin>@<marketplace>` (`directory` while the index or a file that lists installed items is not read) for the advice; `ruleset:<owner/repo>` is advice too where GitHub Free hides a private repository's rulesets), a `status` (`pass`, `fail`, `skipped` or `advice`) and its `text`, and a Directory line also its `directory`: `{"source": "<owner/repo/path>" or null, "installedCommit": <sha or null>, "rating": {"id", "score", "flags", "ratedCommit"} or null}`; with the same exit status.
