# Account switchers for Codex and Antigravity, and their usage output

Research for CedarLoom/cedarloom#841 (map: #766, follows #768). Checked 2026-12-08.

CedarLoom never manages sign-ins. It only detects an optional switcher and reads its usage output, as it reads `cswap list --json` today (number, active, disabled, status, reading age and usage windows; no email). This file asks which tools play that role for Codex CLI and Antigravity CLI (`agy`).

Evidence labels: **documented** (the tool's README, docs or changelog says so), **observed** (read in source code or in repository metadata via the GitHub API), **unverified** (inferred or not checked). Confidence: high, medium, low. Nothing was installed, run or signed in to.

## Summary

| Host | Switch + usage JSON | Usage-only reader |
|---|---|---|
| Codex | codex-auth (MIT, best fit); codex-account (MIT, younger); caam (license rider) | native `codex app-server` `account/rateLimits/read`; CodexBar CLI; ccusage (tokens and cost only) |
| Antigravity | AntiGravity Switch `agy-switch` (CC BY-NC-SA, cached JSON); caam (Linux only for agy quota) | native `agy usage --json` (agy 1.5.22+); CodexBar CLI (experimental); ccusage (tokens and cost only) |

The largest change since #768: both hosts now report their own quota without a model turn, so a switcher is optional for usage. Antigravity got `agy usage` in 1.5.22 (documented, high). Codex exposes `account/rateLimits/read` on its app-server (documented, high), which codex-account and CodexBar already call.

## Codex candidates

### codex-auth

- Repo: https://github.com/Loongphy/codex-auth (observed, high)
- License: MIT (observed, high)
- Maintenance: v0.4.1 on 2026-12-02, last push 2026-12-03, about 2.9k stars, created 2026-02 (observed, high)
- Install: `npm install -g @loongphy/codex-auth`, or `npx @loongphy/codex-auth list`; native Zig binaries ship as npm optional dependencies for linux x64/arm64, darwin x64/arm64, win32 (documented and observed in package.json, high)
- Switch: yes. `codex-auth switch <query>` (alias, row number or `account_key`) replaces the active `auth.json`. The README says Codex CLI and Codex App need a restart. The switch doc adds that it reloads or restarts a shared `codex app-server` daemon: a daemon that supports in-place auth reload applies the new login without interrupting attached sessions; a busy daemon defers; `--no-restart-daemon` caps it at the reload (documented, high). A plain `codex` TUI that runs without that daemon keeps its old login (documented, medium). Its fork `codext` switches without restart (documented, not evaluated).
- Usage without a model turn: `codex-auth list --json` (also `--active`, `--skip-api`). Versioned contract: `schema_version: 1`, one JSON document on stdout, warnings on stderr, exit codes 0/1/2, unknown fields must be ignored, renames require a version bump (documented in docs/json-api.md, high).
  - Per account: `number`, `account_key` (opaque, stable), `email`, `alias`, `account_name`, `plan`, `auth_mode`, `active`, `last_used_at`, `usage.source` (`api|local|cache|none`), `usage.updated_at`, `usage.primary` and `usage.secondary` each `{used_percent, window_minutes, resets_at}` (Unix seconds), `usage.credits`, `usage.refresh.status`.
  - Accounts carry an optional `alias` and an opaque `account_key`, but `email` is always in the object, so CedarLoom must not read or log it (documented, high).
  - Refresh source: by default it calls OpenAI usage endpoints with each account's token via `curl`; the README warns this may break OpenAI terms. `--skip-api` reads local rollout files only, which can lag hours (documented, high). For CedarLoom, `--skip-api` or plain cached reads avoid adding traffic.
- Fit: shape is closest to cswap (numbered rows, active flag, two percent windows with reset and window length). No disabled flag (documented, medium).

### codex-account (codex-account-switcher)

- Repo: https://github.com/shx2005/codex-account-switcher (observed, high)
- License: MIT (observed, high)
- Maintenance: v0.3.0 on 2026-10-20, last push 2026-10-20, about 1k stars, created 2026-10 (observed, high). Seven weeks without a commit.
- Install: `pipx install 'git+https://github.com/shx2005/codex-account-switcher.git@v0.3.0'`; Python 3.11+, macOS/Linux, no PyPI package (documented, high)
- Switch: yes, `codex-account use <name>`. It refuses to switch while Codex CLI or the desktop app runs; running processes never move (documented, high).
- Usage without a model turn: `codex-account list --usage --json`, queried through the official `codex app-server` per account, no conversation and no inference (documented, high). `--json` emits a filtered field list with no tokens; emails are masked by default (documented, medium). Exact JSON field names not read (unverified).
- Accounts are named by the user (`add work`) (documented, high).

### caam (coding_agent_account_manager)

- Repo: https://github.com/Dicklesworthstone/coding_agent_account_manager (observed, high)
- License: **MIT with an "OpenAI/Anthropic rider"** (read this time, observed, high). The rider grants no rights to OpenAI, Anthropic, their affiliates or anyone acting for them, forbids making the software available to them, and defines "use" broadly (including executing it in pipelines for automated systems). It is not an OSI license. Whether a CedarLoom user running caam under Claude Code or Codex falls under the rider is a legal question this research does not answer.
- Maintenance: v0.1.27 on 2026-11-25, last push 2026-12-08, about 220 stars (observed, high)
- Install: `curl ... install.sh | bash` (Go binary) (documented, high)
- Switch: yes, for Claude, Codex, Gemini, `agy` and others. `caam activate codex <profile>` swaps `auth.json`; a running `codex app-server` daemon keeps the old login until restarted (`--reload-daemon` sends SIGTERM on Linux). For `agy`, restart a running session. `caam shallow-spawn` runs parallel sessions with separate homes instead of switching (documented, high).
- Usage without a model turn: `caam robot limits codex` (JSON by default) and `caam limits codex --format json`. Rows carry `quota_known`, `quota_available`, `primary_percent`, `secondary_percent`, `binding_percent`, `resets_in`, plus a nested `usage` object; `caam robot docs schemas` prints JSON Schemas (documented, medium). `caam limits agy` reads agy's five-hour and weekly quota per model group **on Linux only**, through agy's own `/usage` or `agy usage` in a temporary home; macOS and Windows report unavailable (documented, high).
- Profiles are named by the user; README examples use emails as names, but any name works (documented, medium).

### Not a fit for Codex

- CodexBar `codexbar codex-accounts promote` (macOS only) switches managed Codex accounts and never moves running processes (documented, high). The app is the main product; see the usage readers below.
- Many small Codex switchers: desktop apps, VS Code extensions or Windows-only tools (Codex_AccountSwitch, codex-accounts-manager, quotacrew, Janus, oh-myusage and others), or repositories under 20 stars created in the last two months. Not CLI, not cross-platform, or not yet maintained over time (observed from repository metadata, medium).
- Piaz Switch (https://github.com/Benpiaz/piaz-switch): Claude Code, Codex, Cursor, Antigravity; desktop app plus a CLI without JSON; custom license "free to use, not free to copy into another product"; Antigravity only through the IDE (documented, medium).

## Antigravity candidates

### AntiGravity Switch (`agy-switch`)

- Repo: https://github.com/anglee0323/agy-switch (observed, high)
- License: **CC BY-NC-SA 4.0** (observed, high). Non-commercial; unusual for software.
- Maintenance: 4.10.20 on 2026-11-30, last push 2026-12-01, about 300 stars (observed, high)
- Install: Homebrew cask (macOS arm64 only), Linux amd64 deb or console tarball (needs GTK/WebKitGTK libraries even headless), Windows installer. No Intel Mac or Linux arm64 build (documented, high).
- Switch: yes. `agy-switch switch <id-or-email> --target agy --json` writes the shared login and agy's session file and restarts nothing; a new `agy` invocation uses the new account, a running one may keep the old token. `--target app` closes and reopens a running Antigravity App (documented, high).
- Usage without a model turn: `agy-switch quota [account] --json` and `agy-switch accounts list --json`. These read only local cached files: no network, no token refresh, `last_updated` in Unix seconds. JSON carries `schema_version: 1` and an explicit field allow-list without tokens (documented, high). Fields per account from source: `id`, `email`, `name`, `custom_label`, `disabled`, `validation_blocked`, `last_used`, `is_current`, `quota{last_updated, subscription_tier, is_forbidden, models[], quota_groups[{buckets[]}]}` (observed in src-tauri/src/cli/output.rs, high). `email` is always present; `custom_label` names an account without it.
- Freshness: `agy-switch refresh` calls Antigravity's internal quota APIs; its own docs say Google has warned that third-party calls to these APIs can get an account suspended (documented, high). CedarLoom should read the cache only.

### Antigravity Manager (`am`)

- Repo: https://github.com/lbjlaq/Antigravity-Manager, branch `antigravity-manager` (observed, high)
- License: CC BY-NC-SA 4.0 (observed, high)
- Maintenance: about 35k stars; the `am` channel is a rolling release v0.0.13 dated 2026-11-26, branch pushed 2026-12-05 (observed, high)
- Install: Homebrew cask `antigravity-manager`, or build `am-cli` with cargo (documented, high)
- Switch: `am switch <acc> --target cli|app|ide|plugin|all [--restart]` (documented, high)
- Usage: `am list --json` prints `serde_json::to_string_pretty(&accounts)` over the full `Account` struct, which includes `token.access_token` and `token.refresh_token` (observed in crates/am-cli/src/main.rs and crates/am-core/src/types.rs, high). **Reading it would put credentials into CedarLoom's process.** It also advertises per-account "hardware fingerprint isolation", which is a terms risk. Rejected.

### Smaller agy switchers

- A second `agy-switch` (https://github.com/ZhangNy301/agy-switch): MIT, v1.1.2 on 2026-12-08, 44 stars, npm `agy-switch`, single Python file. `agy-switch use <name>` switches; `agy-switch ls` prints cached quota as text with emails, no JSON flag in the source (observed, high). Quota comes from Google's internal `retrieveUserQuotaSummary` endpoint with the stored token (observed, high).
- AG Multi-Account Switchboard: an IDE extension, not a CLI. Many others under 20 stars or Windows-only (observed, medium).

## Usage-only readers covering both hosts

### Native host commands

- **Antigravity:** `agy usage --json` (or `--output-format json`), added in agy 1.5.22: "check account quota from the command line without starting a conversation", matching `agy -p "/usage"`, which works in print mode since 1.1.11 (documented in the official antigravity-cli CHANGELOG, high). It reports only the signed-in account. Field names not read (unverified). CodexBar notes the report carries no account identity (documented, medium).
- **Codex:** the app-server JSON-RPC method `account/rateLimits/read` returns the signed-in account's limits without a turn (documented in codex-rs/app-server/README.md, high). There is no one-shot `codex usage` subcommand found; reading it means speaking JSON-RPC to `codex app-server` (unverified that no such subcommand exists, medium).

### CodexBar CLI

- Repo: https://github.com/steipete/CodexBar, MIT, 0.85.0 on 2026-11-21, about 23.6k stars (observed, high)
- Install: Homebrew formula `steipete/tap/codexbar` (Linux), AUR `codexbar-cli`, release tarballs for macOS and Linux glibc/musl (documented, high)
- Command: `codexbar usage --provider codex --format json` (also `--provider antigravity`, `--all-accounts`). JSON per provider: `usage.primary` and `usage.secondary` `{usedPercent, windowMinutes, resetsAt}`, `updatedAt`, `identity{accountEmail, loginMethod}`, plus `pace` (documented, high). `codexbar dashboard --identity redacted` and `serve --all-accounts` give numbered labels without identity (documented, medium).
- Codex multi-account listing covers managed accounts that are macOS-only (documented, medium). Antigravity is marked experimental and uses the local language server, `agy -p /usage --output-format json`, or OAuth (documented, high).
- Not a switcher for either host on Linux.

### ccusage

- https://github.com/ccusage/ccusage, MIT, v20.1.2 on 2026-11-25 (carried over from #768, observed then). `ccusage codex daily --json` and `ccusage antigravity daily --json` report tokens and cost from local logs, not plan quota and not per account (documented, high).

## Recommendation

- **Codex:** detect `codex-auth` and read `codex-auth list --json --skip-api` (or the cache), mapping `number`, `active`, `usage.primary|secondary.used_percent|window_minutes|resets_at` and `usage.updated_at`; ignore `email`. It is MIT, actively released, cross-platform, and has a written JSON compatibility contract. Treat `codex-account` as a second candidate once it shows more than one release cycle. Do not build on caam unless someone resolves its license rider.
- **Antigravity:** for the signed-in account, read `agy usage --json` (agy 1.5.22+): no third party, no account names. For several accounts, the only CLI with safe JSON is AntiGravity Switch `agy-switch quota --json`, read from cache only; its CC BY-NC-SA license and macOS arm64 or Linux amd64 builds limit it, so treat it as optional detection, not a dependency. Never read `am list --json`.
- **Cross-host:** CodexBar CLI covers both hosts for the active account but adds an install and an experimental Antigravity source; the native commands cover the same ground.

## Not checked

- Running any tool; all JSON shapes come from docs or source, none from real output.
- Exact field names of `agy usage --json` and `codex-account list --usage --json`.
- Whether `codex app-server` daemons in current Codex releases support the in-place auth reload that codex-auth relies on.
- The terms of service of OpenAI and Google for third-party quota calls beyond what the tools themselves state.
- Whether the caam rider applies to a CedarLoom user (legal question).
- Windows behavior of every tool.
- Tools outside GitHub (for example Gitee) and tools with Chinese-only search terms beyond the first page of results.
