# cedarloom update

## `cedarloom update`

Reads the latest published version of `@cedarloom/cli` with `npm view @cedarloom/cli version`, then installs that one release tag (`v<version>`) everywhere: every installed host plugin (`claude`, `codex`, `antigravity`, `copilot`) and the plugin in each such host the user config's `agents` name whose CLI is on PATH, as a worker loads its host's own install, this command, and a running watcher. A newer GitHub release that npm does not serve yet is never installed anywhere: if the plugins and this command are already at the npm version and no update left its plugin steps unfinished, `cedarloom update` updates only a global `@cedarloom/app`, as below, and says the release waits for npm.

- A command at another version than npm's moves first: one from npm's global folder installs that version with `npm install --global` and hands it the update; one from elsewhere (a linked checkout, say) stays, prints the npm command and runs that release once with `npm exec`. So no command reads a file of a plugin newer than its own. While npm does not serve the version, or the install fails, nothing changes. The command run that way does everything below, and a command another update replaced since refuses it.
- At its own version too, it repairs an install that lacks a file its `files.json` lists. Codex, Antigravity and Copilot CLI install it again by the same commands as an update. Claude Code's `plugin update` leaves that version as it is, so there the plugin is uninstalled with `--keep-data`, then installed. A newer release that waits for npm does not skip the repair. A step that then leaves a host without the plugin says that its sessions run unguarded and names the command. OpenCode loads a clone of the `stable` branch, which the update does not touch: `git restore .` and `git pull` there repair it.
- A step that fails ends the update with the step and a command to run next. Failed plugin steps are recorded in the state folder: the next `cedarloom update` runs them again, also while a newer release waits for npm, until they pass.
- Where no agent has the plugin, it installs none: it says to run [`cedarloom setup`](setup.md) and exits 1.
- A host the `agents` name that has no install takes one after the installed hosts: on Claude Code `claude plugin install cedarloom@cedarloom --scope user` in place of `plugin update`, on the others the same commands as an update. Its failure is a warning, exit 1 at the end and a `cedarloom todo` step; the command and the installed hosts still move.
- It updates every installed host plugin from the same generated tag `plugin-v<version>` ([Releasing](../releasing.md#plugin-bundle)): `claude plugin marketplace add CedarLoom/cedarloom#plugin-v<version>` (where Claude Code's user settings declare the `cedarloom` marketplace on GitHub at a tag `plugin-v<x.y.z>`, under `extraKnownMarketplaces`, as an earlier `marketplace add` writes it, it first sets that `ref` to `plugin-v<version>`; at another ref, such as `stable`, or in managed settings, a registered `cedarloom` marketplace takes `claude plugin marketplace update cedarloom` instead, warning if that ref installs a version other than `<version>`) and `claude plugin update cedarloom@cedarloom --scope user`, `codex plugin marketplace remove cedarloom`, `codex plugin marketplace add CedarLoom/cedarloom@plugin-v<version>` and `codex plugin add cedarloom@cedarloom`, and `agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v<version>/plugins/antigravity`.
- After the install in Codex it warns while Codex's trust in the hooks does not hold for the new files, and names the step: trust them again in Codex's `/hooks` ([The plugin](../plugins/index.md)).
- Codex loads agents from its own folder alone, so after the install there it brings the review agents, `cedarloom-*.toml`, in `$CODEX_HOME/agents` (default `~/.codex/agents`) to the plugin's: it replaces those that differ, removes those the plugin no longer has and leaves every other file. It replaces a link at such a name and never writes through it. Where the folder itself is a link out of `$CODEX_HOME`, or cannot be written, it changes nothing outside, warns and exits 1 at the end. A newer release that waits for npm does not skip this.
- With each host's plugin it installs `cedarloom-skills` of the same release: `claude plugin update cedarloom-skills@cedarloom --scope user` (`plugin install` where Claude Code lacks it), `codex plugin add cedarloom-skills@cedarloom`, and `agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v<version>/plugins/cedarloom-skills`. Where Claude Code's settings kept the marketplace at another version, it leaves the skills there as they are.
- In Copilot CLI, whose support is experimental ([GitHub Copilot CLI](../plugins/copilot.md)), it runs `copilot plugin marketplace remove cedarloom --force`, which also uninstalls the plugin, as Copilot refuses to add a marketplace name it has, then `copilot plugin marketplace add CedarLoom/cedarloom#plugin-v<version>`, `copilot plugin install cedarloom@cedarloom` and `copilot plugin install cedarloom-skills@cedarloom`. A `copilot` that fails or is missing stops nothing else, unless `copilot` is the `pluginAgent`: it is a warning, which says when Copilot CLI is left without the plugin and names the command to run, and exit 1 at the end.
- At its end it reads the config with the new version's loader, its `owners` and `repos` sections included: where the loader refuses one, its last lines are the refusal with each key and its section, and it exits 1. Where the config outside those sections is refused, a running watcher stays on the version before, and `cedarloom start` after the fix replaces it, as the last line says; a refused section stops its repositories only, and the watcher restarts.
- An update from a version without work modes names the watched owners and repositories the watcher built in until then: without a [work mode](../watcher/config.md#work-mode) they are in `fix`, and `cedarloom mode <owner | owner/repo> build` has it build there again.
- It names each worker that `list` shows as `running`, `paused` or `needs-you`: they keep running, and the restarted watcher picks them up from its state.
- While the service of your user serves another state folder, it leaves a watcher you run in the foreground or background running, at the version before, says so and exits 1: end it with `cedarloom stop`, then start it again as you did. Where the command uses the plugin of Antigravity or Copilot, which is replaced in place, the watcher has to end before that, so the update stops before it changes a plugin: run `cedarloom stop`, then `cedarloom update`.
- It starts no watcher that did not run before it: a line says so and names `cedarloom start`.
- It leaves lines in the watcher's [log](../watcher/index.md#log): its version at its begin, each warning and error it printed, and its exit status. An update that was killed has no line with an exit status.
- A watcher still in a step of its round after 60 seconds ends after it: the update says that it waits, then starts it again. The restart runs in a process group of its own, so it goes on when you interrupt the command or the app ends it at its time limit. `cedarloom stop` meanwhile keeps the watcher stopped.
- Antigravity's and Copilot CLI's install replaces the folder the watcher runs from, so with `antigravity` or `copilot` as `pluginAgent` the watcher ends before the install, after the same wait, and starts again after it, also when a step fails. An update interrupted during that wait installs and starts nothing.
- Then, where npm's global folder holds the app, it installs with `npm install --global` the `@cedarloom/app` at the cedarloom version installed after this update, the only command version the app reads. It prints the app's version before and after, asking to restart a running app. While npm does not serve the app at that version the app stays and a line says why; a linked app stays; an app not installed there (one started with `npx`, say) is left alone. A failed read or install warns, exits 1 at the end and stops nothing else.

When it stops partway, update the command first, then run it again: `npm install --global @cedarloom/cli@latest`, then `cedarloom update`.

## Update without the command

Plugins from this marketplace do not update on their own. In Claude Code:

```sh
claude plugin marketplace update cedarloom
claude plugin update cedarloom@cedarloom
```

Or, in a session, open `/plugin`, go to the Marketplaces tab, select `cedarloom` and choose Update marketplace; the same menu can turn on auto-update. A running session keeps its old version until you run `/reload-plugins` or start a new one ([Claude Code docs](https://code.claude.com/docs/en/plugins/install)). In Codex, Antigravity and Copilot CLI, use `cedarloom update`. OpenCode loads a clone, which `git pull` updates ([OpenCode](https://cedarloom.github.io/cedarloom/guides/use-another-agent#opencode)).

## Uninstall

If you started the watcher, stop it first. This also removes the service that starts it again, and works only while the plugin is installed:

```sh
cedarloom stop
```

Then remove the plugin in Claude Code; removing the marketplace uninstalls it:

```text
/plugin marketplace remove cedarloom
```

Last, remove the `cedarloom` command and the app, if you installed them:

```sh
npm uninstall --global @cedarloom/cli @cedarloom/app
```

Files the plugin wrote into your repositories stay, for example `AGENTS.md`, `cedarloom.json` and the `.cedarloom` folder. So do your settings and CedarLoom's state on this computer ([where they are](../architecture.md#state)). Delete them yourself if you do not want them.
