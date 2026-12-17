# 0015: Named UI contribution slots for built-in app pages

This record extends [0011](0011-extensions.md), which keeps extension views on each extension's own tab in the CedarLoom app.

## Context

Under [0011](0011-extensions.md), an extension declares `views`, `actions`, and `settings` in `cedarloom-extension.json`. Today the app renders all of them only on the extension's standalone tab under Extensions.

Some tools extend a built-in workflow rather than owning a separate page. Account management is the first case: the built-in Accounts page shows every local account and usage window across Claude, Antigravity, Codex, OpenCode, and any `accounts` provider. Without built-in page slots, `cedarloom-cswap` had to ship its own standalone `accounts` table tab under Extensions, splitting Claude accounts away from every other agent's accounts.

The same pattern applies to Home widgets, Board toolbar controls, Task detail sections, and Settings groups. Extensions need a safe way to mount structured views, actions, and settings into built-in app pages without weakening [0011](0011-extensions.md)'s process and rendering boundary.

## Decision

Built-in app pages expose a small, explicit allowlist of named UI contribution slots (`slot`). Extensions target them declaratively in `cedarloom-extension.json`.

- **Security boundary preserved.** Extensions still run only as owner-approved, commit-pinned JSON child processes with a scrubbed environment, 30-second timeout, 1 MiB stdout cap, and JSON Schema checks ([0011](0011-extensions.md)). Zero extension HTML or JavaScript ever runs in the app.
- **Allowlisted slots with fixed layout rules.** Each slot defines which contribution points, view kinds, and context predicates it accepts. Empty slots render nothing, and header/toolbar slots accept only `stat` views and compact controls so pages suffer no layout shift:
  - `accounts.header`: toolbar actions, `stat` summary views, and page-level global settings on the Accounts page (`when`: `provider`, `agent`, `vendor`).
  - `accounts.section`: extra `table`, `list`, `stat`, or `chart` views, actions, and settings sections on the Accounts page (`when`: `provider`, `agent`, `vendor`).
  - `accounts.row`: row-level actions attached to matching account rows on the Accounts page, keyed by the built-in row `id` (`when`: `provider`, `agent`, `vendor`; views and settings not allowed).
  - `home.widgets`: `table`, `list`, `stat`, or `chart` widgets and actions on the Home page (no `when` keys; settings not allowed).
  - `board.toolbar`: toolbar actions and `stat` summary views on the Board page (`when`: `repo`; settings not allowed).
  - `task.detail`: extra `table`, `list`, `stat`, or `chart` sections and actions on the Task detail page (`when`: `repo`, `risk`, `status`; settings not allowed).
  - `settings.section`: settings groups, views, and actions on the Settings page (`when`: `repo`).
- **Action targeting and `when` predicates.** Each entry in `actions` sets either `view` (one of the extension's own views) or `slot` (one of the allowlisted action slots), never both. Slot actions need no fake extension-owned `view`. Optional `when` scopes a slot action by allowlisted context keys: every key must match (logical AND), a string matches by exact equality, a unique list of 1 to 16 strings matches any item (logical OR), and a missing context field evaluates to false (fail closed).
- **Row-slot execution.** Actions targeting a row slot (`accounts.row`) act on one built-in row keyed by its canonical `id`. The manifest may omit `row` or set `"row": "id"`. `cedarloom ext run` validates `--row <json>` and `--input <json>` identically to table-view row actions, passing `{"row": <key>}` (plus `"input"` when declared) as one JSON argument after `argv`.
- **Provider and UI slot composition.** A capability provider (`providers` with `capability: "accounts"` or a built-in provider of [0009](0009-providers-by-capability.md)) supplies core data to the built-in page. `views[].slot`, `actions[].slot` (with optional `when` and `row`), and `settings[].slot` layer provider-specific controls and extra sections onto that page.
  - Canonical example (`cswap` on Accounts): the `accounts` capability supplies all local account rows to the built-in Accounts page. `cedarloom-cswap` declares zero standalone `views`; instead it mounts `use`, `set-limit`, `reset-limit`, and `login` in `accounts.row` with `"when": { "provider": "cswap" }`, `apply-limits` in `accounts.header` with `"when": { "provider": "cswap" }`, and `five-hour-limit` and `weekly-limit` in `accounts.header`.
- **Standalone fallback.** Omitting `slot` keeps a `view`, `action`, or `setting` on the extension's standalone tab under Extensions. Existing manifests keep working unchanged.
- **Approval and discovery.** `cedarloom ext approve` prints each contribution's `slot` and `when` predicate before approval. `cedarloom ext list --json` returns `slot` on views, actions, and settings, plus `when` on slot actions, so the app's Slot Renderer mounts only approved contributions.

## Consequences

- Built-in pages stay unified across tools: one Accounts page covers every local agent and accounts provider while extensions attach provider-specific controls cleanly.
- Layout stays predictable because header and toolbar slots reject tables, lists, and charts, and unpopulated slots collapse cleanly.
- Unknown slots, incompatible view kinds, prototype keys, and invalid `when` predicates fail closed at `ext add` and `ext run`.
- Adding a new built-in slot requires updating the allowlist in `plugins/cedarloom/extensions/manifest.mts` and the app's Slot Renderer, keeping the UI surface deliberate.

## Rejected options

- **Extension HTML or JavaScript components in built-in pages.** Violates [0011](0011-extensions.md) by running outside code inside the browser session that holds the owner's view of every repository.
- **Standalone extension pages only.** Forces extensions like `cedarloom-cswap` to duplicate built-in pages in separate tabs, fragmenting account visibility and actions.
- **Hardcoded extension UI in the app.** Couples the app to individual extensions instead of driving UI from `cedarloom-extension.json`.
- **Free-form slot strings or expression languages in `when`.** Unvalidated slot IDs fail silently on typos, and expression evaluators widen the parser surface; allowlisted slot IDs and exact-match key predicates remain small and auditable.
