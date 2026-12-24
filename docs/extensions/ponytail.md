# The ponytail extension

Gives workers the Ponytail agent plugin, and the app a page with the local task board, the public benchmark and the shortcut debt of each watched repository. Its sources are in `extensions/ponytail/`. It ships with CedarLoom, off until you turn it on under Plugins or Settings in the app, or with `cedarloom config set features.ponytail true` ([decision 0024](../decisions/0024-built-in-extensions.md)).

## What it adds

- **View `boards`** (`/x/ponytail/boards`): a page of cards, described in [The boards page](#the-boards-page).
- **Command `boards`**: prints the page's cards as schema-checked JSON. It sets `repos`, so CedarLoom passes it the watched repositories and their clones.
- **Action `open-board`**: opens the local board with the system's opener (`open` on macOS, `xdg-open` elsewhere), after you confirm it.
- **Setting `board-folder`**: the folder that holds `board.html`, as an absolute path or `~/...`; default `~/.config/ponytail/band`.
- **Agent plugin `ponytail`** (`plugin/`): delegates the Ponytail lifecycle hooks to the pinned `@dietrichgebert/ponytail` package without duplicating its code.

## The boards page

- **Local task board**: whether `board.html` is there. On macOS, Open board runs `open-board`; Copy link copies its `file://` link, which a page of the app cannot open itself.
- **Public benchmark**: the published gain of the pinned package against the same agent without it (lines of code, output tokens, cost, time), and Open benchmark.
- **One card per watched repository** with a clone, the one with the most shortcuts first:
  - its shortcut debt: the `shortcut:` and `ponytail:` comments in the files of its default branch (`origin/HEAD`, else `origin/main` or `origin/master`, else `HEAD`), with the date of the oldest by `git blame`, and the five oldest as `file:line` links to that commit on GitHub where the origin is there; uncommitted changes do not count;
  - its sessions and their cost, where the band keeps a ledger for the clone's folder name (`<folder>.csv` in the board folder);
  - Open on GitHub, for a GitHub origin.
- A repository git cannot read shows why on its card. Without a watched repository, one card says so.
- The page reads clones for 20 seconds at most, so CedarLoom's 30-second limit never ends it; each repository it did not read in that time gets a card that says so.

The page offers Open board on macOS only: CedarLoom runs extension code without `DISPLAY`, so `xdg-open` fails on Linux. Copy link works everywhere.

## The pinned package

The agent plugin runs the hooks of the pinned `@dietrichgebert/ponytail` version (`5.4.0`), which it finds through `PONYTAIL_PACKAGE_DIR`, a `node_modules` folder above the plugin, `NODE_PATH`, or the local plugin cache. Install that version where one of them reaches it; without it, each hook stops with a message that names the version.

A folder that reports version `5.4.0` counts only when the files its hooks load are byte for byte those of that release, by the SHA-256 hashes in `plugin/hooks/resolve.mts`, and no symlink leads to one of them; else it is skipped with a message that names it and the file that differs. A plugin cache copy can hold newer files under the same version number: install the release with `npm install @dietrichgebert/ponytail@5.4.0` and set `PONYTAIL_PACKAGE_DIR` to its folder.

## The board folder

The hooks this extension registers do not write `board.html`. The pinned package writes it through its band module (`hooks/band/register.tsx`, listed in `hooks/claude-band.json`), which this extension does not register. That module writes under `~/.config/ponytail/band/`, the default of `board-folder`, or under `$XDG_CONFIG_HOME/ponytail/band/` when the agent runs with `XDG_CONFIG_HOME` set. CedarLoom passes extension commands no `XDG_CONFIG_HOME`, so in that case set the folder yourself, with the path written out:

```sh
cedarloom ext set ponytail board-folder '"/home/me/.xdg/ponytail/band"'
```
