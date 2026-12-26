# The ponytail extension

Gives workers the Ponytail agent plugin, the watcher the flows Ponytail review and Ponytail audit, and the app a page with the local task board, the public benchmark and the shortcut debt of each watched repository. Its sources are in `extensions/ponytail/`. It ships with CedarLoom, off until you turn it on under Plugins or Settings in the app, or with `cedarloom config set features.ponytail true` ([decision 0024](../decisions/0024-built-in-extensions.md)).

## What it adds

- **View `boards`** (`/x/ponytail/boards`): a page of cards, described in [The boards page](#the-boards-page).
- **Command `boards`**: prints the page's cards as schema-checked JSON. It sets `repos`, so CedarLoom passes it the watched repositories and their clones. The view refreshes every hour, as dating each shortcut takes seconds, so a card may be up to two hours old.
- **Commands `skill-ponytail`, `skill-ponytail-audit` and `skill-ponytail-review`**: each prints that skill of the pinned package as JSON, one string per line. The flows' workers run them with `cedarloom ext run`.
- **Action `open-board`**: opens the local board with the system's opener (`open` on macOS, `xdg-open` elsewhere), after you confirm it.
- **Setting `board-folder`**: the folder that holds `board.html`, as an absolute path or `~/...`; default `~/.config/ponytail/band`.
- **Flows `ponytail/review` and `ponytail/audit`**: off until you pick them, described in [The flows](#the-flows).
- **Agent plugin `ponytail`** (`plugin/`): delegates the Ponytail lifecycle hooks to the pinned `@dietrichgebert/ponytail` package without duplicating its code.

## The boards page

- **Local task board**: whether `board.html` is there. On macOS, Open board runs `open-board`; Copy link copies its `file://` link, which a page of the app cannot open itself.
- **Public benchmark**: the published gain of the pinned package against the same agent without it (lines of code, output tokens, cost, time), and Open benchmark.
- **One card per watched repository** with a clone, the one with the most shortcuts first:
  - its shortcut debt: the `shortcut:` and `ponytail:` comments in the files of its default branch (`origin/HEAD`, else `origin/main` or `origin/master`, else `HEAD`), with the date of the oldest by `git blame`, and the five oldest as `file:line` links to that commit on GitHub where the origin is there; uncommitted changes do not count;
  - its sessions and their cost, where the band keeps a ledger for the clone's folder name (`<folder>.csv` in the board folder);
  - Open on GitHub, for a GitHub origin.
- The page never uses the network. In a partial clone, a card names the files whose content the clone lacks, and those whose history it lacks, whose shortcuts have no date.
- A repository git cannot read shows why on its card, as where git is not on the `PATH`. Without a watched repository, one card says so.
- The page reads clones for 20 seconds at most, so CedarLoom's 30-second limit never ends it; each repository it did not read in that time gets a card that says so.

The page offers Open board on macOS only: CedarLoom runs extension code without `DISPLAY`, so `xdg-open` fails on Linux. Copy link works everywhere.

## The flows

Nothing starts either flow until your own config names it, also with the extension on. Both need [the pinned package](#the-pinned-package) and the [`cedarloom` command](../../cli/README.md), which the plugin does not install: their skills tell a worker to print Ponytail's skill from the package with `cedarloom ext run`. Have the command on the worker's `PATH`, and run these workers on the host with your own agent config: set no `sandbox` and no account for them. A sandboxed worker, or a Claude Code worker on an account, does not see your installed plugin, so the command fails there, and a container sandbox does not add the command at all. A worker that cannot print the skill ends its step with the reason.

### Ponytail review

`ponytail/review` builds a ready issue: the ready check, a build in Ponytail's mode, the pull request, a [review loop](../review-loop.md#the-review-loop-of-a-flow) with Ponytail's review of the whole change by a fresh reviewer each round, the pull request's checks, and the merge by your own [merge rules](../watcher/follow-ups.md). A critical change gets a security review in each round too. A loop that ends with open findings leaves the pull request to you.

- **Switch it on.** For the issues with a label of yours, put a [`flow.select`](../watcher/config.md#flowselect) rule in your user config:

  ```json
  { "features": { "ponytail": true }, "flow": { "select": [{ "when": { "labels": ["ponytail"] }, "template": "ponytail/review" }] } }
  ```

  For every ready issue, set it on the trigger: `cedarloom config set --scope user flow.triggers.implement.flow ponytail/review`.
- **Rounds.** At most 3, the setting `rounds` of the loop on the step `review`. To change it, duplicate the flow on the app's Flows page, set the rounds there and name the copy's id in place of `ponytail/review`.
- **Cost.** One build worker, then a review worker each round and a fix worker between two rounds: 2 workers where the first review finds nothing, 6 at most, and up to 3 security reviews more for a critical change. The builds and fixes run on your `build` models, the reviews on your `review` models.

### Ponytail audit

`ponytail/audit` reads the whole repository with Ponytail's audit and changes nothing. The watcher files its findings, at most 10, as one [plan issue](../plugins/questions.md#plan-issues) `Plan: ponytail/audit <date>`, or adds them to the open one.

- **Accept.** Tick the findings you want and add `cl:plan-accepted`. Each becomes an issue with the risk label the plan shows, and those that pass the ready check are built as one [batch](../watcher/batch.md), by the flow your `flow.batch` names, where `flow.batch.enabled` and the trigger `implement` are on. Without batches each builds alone, and so does a critical one always.
- **Removals.** A finding whose fix deletes a feature is marked `(removal)`.
- **Security.** The plan holds the number of the security findings alone. The findings stay in the run's record on the watcher's machine: `cedarloom run show <run ID> --json` gives the id of its `drafts` artifact, and `cedarloom run artifact <run ID> <id>` prints it.
- **Switch it on.** Name it in a [trigger](../watcher/config.md#flowtriggers) of your own in your user config:

  ```json
  { "features": { "ponytail": true }, "flow": { "triggers": { "ponytail-audit": { "enabled": true, "trigger": "schedule", "at": "Mon 05:00", "flow": "ponytail/audit" } } } }
  ```

  `cedarloom triggers run ponytail-audit`, in a clone of the repository, starts one at once.
- **Cost.** One worker on your `build` models per audit, which reads the whole repository each time, then the builds of what you accept.

## The pinned package

The agent plugin and the flows use the pinned `@dietrichgebert/ponytail` version (`5.4.0`), which they find through `PONYTAIL_PACKAGE_DIR`, a `node_modules` folder above the plugin, `NODE_PATH`, or the local plugin cache. Install that version where one of them reaches it. The flows' commands get no `PONYTAIL_PACKAGE_DIR`, `NODE_PATH` or `CLAUDE_CONFIG_DIR`, as [`ext run`](../cli/ext.md#cedarloom-ext-run-id-command---commit-sha---row-json---input-json---confirm---json) passes none on: they find the package in a `node_modules` folder above the plugin or in the plugin cache in `~/.claude`. Without it, each hook and each step of the flows stops with a message that names the version.

A folder that reports version `5.4.0` counts only when the files its hooks load and the skills the flows use are byte for byte those of that release, by the SHA-256 hashes in `plugin/hooks/resolve.mts`, and no symlink leads to one of them; else it is skipped with a message that names it and the file that differs. A plugin cache copy can hold newer files under the same version number: install the release in your home folder with `npm install --prefix ~ @dietrichgebert/ponytail@5.4.0`, which the hooks and the flows find where the plugin's folder lies in your home folder. For the hooks alone, install it anywhere and set `PONYTAIL_PACKAGE_DIR` to its folder.

## The board folder

The hooks this extension registers do not write `board.html`. The pinned package writes it through its band module (`hooks/band/register.tsx`, listed in `hooks/claude-band.json`), which this extension does not register. That module writes under `~/.config/ponytail/band/`, the default of `board-folder`, or under `$XDG_CONFIG_HOME/ponytail/band/` when the agent runs with `XDG_CONFIG_HOME` set. CedarLoom passes extension commands no `XDG_CONFIG_HOME`, so in that case set the folder yourself, with the path written out:

```sh
cedarloom ext set ponytail board-folder '"/home/me/.xdg/ponytail/band"'
```
