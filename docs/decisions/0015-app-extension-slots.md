# 0015: Named UI contribution slots for built-in app pages

This record extends [0011](0011-extensions.md), which renders standalone extension views on each extension's own tab in the CedarLoom app.

## Context

Under [0011](0011-extensions.md), an extension declares `views`, `actions`, and `settings` in `cedarloom-extension.json`. Standalone tabs suit tools with their own page, but some tools extend a built-in page instead.

Account management is the primary case: the built-in Accounts page shows every local account and usage window across Claude, Antigravity, Codex, OpenCode, and any `accounts` provider. Without built-in page slots, an extension like cswap duplicates an accounts table in a separate Extensions tab, splitting Claude accounts from every other agent's accounts.

The same applies to Home widgets, Projects toolbar controls, Task detail sections, and Settings groups. Built-in pages need a strict, declarative way to host approved extension contributions without weakening [0011](0011-extensions.md)'s process and rendering boundary.

## Decision

Built-in app pages expose a small, explicit allowlist of named UI contribution slots (`slot`). Extensions target them declaratively in `cedarloom-extension.json`.

- **Security boundary preserved.** Extensions still run only as owner-approved, commit-pinned JSON child processes under the limits of [an extension process](../../site/docs/extensions/reference.mdx#limits-of-a-run). Zero extension HTML or JavaScript ever runs in the app.
- **Allowlisted slots with fixed layout rules.** Each slot defines which contribution points, view kinds, and `when` keys it accepts. Empty slots render nothing. Header and toolbar slots accept only `stat` views and open settings in a dialog and action input forms in the side column so the header height stays fixed with zero layout shift:
  - `accounts.header`: toolbar actions, `stat` summary views, and page-level global settings on the Accounts page (`when`: `provider`, `agent`, `vendor`).
  - `accounts.section`: extra `table`, `list`, `stat`, `chart`, or `cards` views, actions, and settings sections on the Accounts page (`when`: `provider`, `agent`, `vendor`).
  - `accounts.row`: row-level actions attached to matching account rows on the Accounts page, requiring `"row": "id"` (`when`: `provider`, `agent`, `vendor`; views and settings not allowed).
  - `home.widgets`: `table`, `list`, `stat`, `chart`, or `cards` widgets and actions on the Home page (no `when` keys; settings not allowed).
  - `projects.toolbar`: toolbar actions and `stat` summary views on the Projects page (`when`: `repo`; settings not allowed).
  - `task.detail`: extra `table`, `list`, `stat`, `chart`, or `cards` sections and actions on the Task detail page (`when`: `repo`, `risk`, `status`; settings not allowed).
  - `settings.section`: settings groups, views, and actions on the Settings page for all projects and at a project, whose repository `when` looks at (`when`: `repo`).
- **Action targeting and `when` predicates.** Each entry in `actions` sets either `view` (one of the extension's own views) or `slot` (one of the allowlisted slots), never both. Slot actions need no fake extension-owned `view`. Optional `when` filters display on slot actions by allowlisted context keys:
  - Every key in `when` must match (logical AND). A string matches by exact equality (`repo` matches case-insensitively), and a unique list of 1 to 16 strings matches any item (logical OR). A missing context field evaluates to false (hidden).
  - On `accounts.row`, `when` evaluates per account row (`provider`, `agent`, `vendor`). On `accounts.header` and `accounts.section`, `when` evaluates against the page's account rows and renders when at least one row matches; an `accounts.header` action whose `when` names a `provider` evaluates against each agent section instead and renders in the first that matches, with its extension's settings. On `projects.toolbar`, `settings.section`, and `task.detail`, `when` evaluates against the currently displayed page context.
  - `when` controls UI display only: `cedarloom ext run` does not check `when`, so each extension must still validate the row key and input it receives.
- **Data passing and row-slot execution.** Views run their declared `command` with no arguments (plus settings on stdin); a command that sets `"repos": true` gets the watched repositories as one JSON argument ([Watched repositories](../../site/docs/extensions/reference.mdx#watched-repositories)). Non-row slot actions take only optional `--input <json>` with no implicit page-context payload; passing task or repository context to non-row actions is out of scope and would require an explicit `--context` contract later. Row-slot actions (`accounts.row`) require `"row": "id"` in the manifest so `ext list --json` and `ext run` share one self-describing indicator. `cedarloom ext run` validates `--row <json>` and `--input <json>` identically to table-view row actions, passing `{"row": <key>}` (plus `"input"` when declared) as one JSON argument after `argv`. Every `accounts` provider must use an opaque, non-PII `id` (never an email address or login secret; see [Accounts providers](../providers/accounts.md#extending-the-accounts-page)).
- **Provider and UI slot composition.** A built-in provider of [0009](0009-providers-by-capability.md), such as the `accounts` providers, supplies core data to the built-in page. `views[].slot`, `actions[].slot` (with optional `when` and required `"row": "id"` on `accounts.row`), and `settings[].slot` layer provider-specific controls and extra sections onto that page.
  - Canonical example (`cswap` on Accounts): the `accounts` capability supplies all local account rows to the built-in Accounts page. The cswap extension declares zero standalone `views`; instead it mounts `use`, `set-limit`, `reset-limit`, and `login` in `accounts.row` with `"row": "id"` and `"when": { "provider": "cswap/cswap" }`, `apply-limits` in `accounts.header` with `"when": { "provider": "cswap/cswap" }`, and `five-hour-limit` and `weekly-limit` in `accounts.header`.
- **Standalone fallback.** Omitting `slot` keeps a `view`, `action`, or `setting` on the extension's standalone tab under Extensions.
- **Approval and discovery.** `cedarloom ext approve` prints each contribution's `slot`, `when` predicate, and `row` before approval. `cedarloom ext list --json` returns `approved` along with `slot`, `when`, and `row`; the app's Slot Renderer mounts only extensions with `approved: true`.

## Consequences

- Built-in pages stay unified across tools: one Accounts page covers every local agent and accounts provider while extensions attach provider-specific controls cleanly.
- Header and toolbar layout stays fixed because those slots reject tables, lists, charts, and cards, open forms in a dialog or the side column, and collapse when empty.
- Unknown slots, incompatible view kinds, missing or invalid row keys, prototype keys, and invalid `when` predicates fail closed at `ext add` and `ext run`.
- Adding a new built-in slot requires updating `packages/contracts/src/manifest.mts` and the app's Slot Renderer, keeping the UI surface deliberate.

## Rejected options

- **Extension HTML or JavaScript components in built-in pages.** Violates [0011](0011-extensions.md) by running outside code inside the browser session that holds the owner's view of every repository.
- **Standalone extension pages only.** Forces extensions like cswap to duplicate built-in pages in separate tabs, fragmenting account visibility and actions.
- **Hardcoded extension UI in the app.** Couples the app to individual extensions instead of driving UI from `cedarloom-extension.json`.
- **Implicit `row` on `accounts.row`.** Allowing `"row"` to be omitted on `accounts.row` creates two spellings and forces the app to duplicate row-slot knowledge instead of reading `action.row` from `ext list --json`.
- **Free-form slot strings or expression languages in `when`.** Unvalidated slot IDs fail silently on typos, and expression evaluators widen the parser surface; allowlisted slot IDs and exact-match key predicates remain small and auditable.
