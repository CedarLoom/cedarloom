# Accounts providers

An accounts provider reads account usage windows and login health for a worker agent (`claude`, `codex`, `antigravity`, `opencode`, `copilot`), picks an account per worker by weekly pace and wraps non-active worker launches without switching the global default login or running a model turn ([decision 0009](../decisions/0009-providers-by-capability.md), [decision 0011](../decisions/0011-extensions.md), [decision 0015](../decisions/0015-app-extension-slots.md)). The watcher, session providers, `cedarloom doctor`, `cedarloom usage` (through the watcher's kept readings), `cedarloom accounts` (a live reading) and reviewer routing use accounts only through `packages/providers/src/accounts/`.

## Built-in providers

| Provider | Agents | Reads | Usage lines |
|---|---|---|---|
| `cswap` | `claude` | `cswap list --json` and `cswap config list --json` | per account from `cswap` (`threshold`, `autoswitch.threshold`, `autoswitch.weeklyThreshold`); unreadable lines hold Claude starts (`hold: true`) |
| `signed-in` | `claude`, `codex`, `antigravity`, `opencode`, `copilot` | each agent's own signed-in usage reader (`packages/hosts/src/agent/`) | from `usage.lines.<agent>` in the user config (default `90/95%`) |

Each account carries a `"kind"`: `"api-key"` for one that pays per use and has no usage windows (cswap's `api_key` status, OpenCode's keys), else `"subscription"`. `cedarloom accounts --json` prints it for every account.

## Extension providers

An approved extension may provide an accounts provider: its manifest declares it with `"capability": "accounts"`, and `accounts.<agent>` names it as `<extension id>/<provider>` for any agent ([Extensions](../../site/docs/extensions.mdx)). Each call runs the provider with one subcommand and one JSON argument, in the extension's run environment, and checks what it prints against core's schema, `packages/providers/src/accounts/extension.schema.json`, published as `cli/contract/providers/accounts.schema.json`:

| Subcommand | Argument | Prints |
|---|---|---|
| `read` | `{"agent", "now"}` | the agent's reading: `{"agent", "state": "read", "accounts"}` or `{"agent", "state": "unknown", "why"}`, with an optional `"hold": true` |
| `check` | `{"agent"}` | `{"state": "read", "accounts": [{"id", "status"}]}` or `{"state": "skipped" or "failed", "text"}` |
| `pick` | `{"usage", "options"}`: its own reading and the watcher's `model`, `lines`, `now` and live workers per account (`running`) | `{"account": {"id", "active"}}`, or `{"account": null}` when no account has room |
| `wrap` | `{"account", "args"}`: the picked account and the Claude Code arguments | `{"file", "args"}`: the absolute path of the program that runs them on that account, and its arguments |

Core adds `reader` and `provider`, the `<extension id>/<provider>`. It refuses a reading of another agent than the one asked for, and a picked account that the reading does not hold. A `read` or `check` stops after 13 seconds, a `pick` or `wrap` after 10. A failed `read`, or a whole reading that fails, reads as `unknown` with `hold: true`, so the agent's starts wait rather than run on another account, and a failed `check` as `failed`; each names the provider. A failed `pick` fails the start, and a failed `wrap` refuses it with exit 3 ([Session providers](session.md#command)). The watcher passes a picked account's provider to the session provider beside the account (`--accounts-provider`), and only the plain and terminal providers wrap through it.

The providers layer reaches extension code only as a child process: `packages/providers/src/accounts/extension.mts` runs `packages/extensions/src/accounts.mts`, which verifies the extension's approval and folder before each call.

## Configuration

The user config's `accounts` key selects the accounts provider per worker agent (`accounts.<agent>`). Project and local configs cannot set it.

```json
{
  "accounts": {
    "claude": "signed-in"
  }
}
```

When `accounts.<agent>` is unset:

- `claude` defaults to `cswap` while `cswap` is on `PATH` (and usage reading is enabled in `host.json`), else `signed-in`.
- `codex`, `antigravity`, `opencode` and `copilot` default to `signed-in`. Copilot CLI has no command that prints its usage, so its reading is unknown and lists no account. OpenCode's reader reads one account of unknown room, as an API key has no usage windows.

Setting `accounts.claude` to `"signed-in"` reads Claude Code's signed-in account directly even when `cswap` is on `PATH`, uses `usage.lines.claude` instead of cswap thresholds, and skips `cedarloom doctor`'s `cswap` check, as an extension's provider does.

## Contract

The capability lives in `packages/providers/src/accounts/`:

- `contract.mts`: provider list (`ACCOUNTS_PROVIDERS`), allowed built-in providers per agent (`AGENT_ACCOUNTS_PROVIDERS`) and default resolution (`pickAccountsProvider`). It imports no provider.
- `registry.mts`: provider lookup (`accountsProvider`, which serves an extension's `<extension id>/<provider>` through `extension.mts`) and worker account selection (`pickAccount`, which names the provider that picked).
- `cswap.mts`: the `cswap` provider (`read`, `check`, `pick` and `wrap`), plus `CSWAP_ACCOUNT`, `cswapAccount`, `parseCswapConfig`, `parseCswap` and `cswapRoom`. `pick` chooses the eligible account with the highest weekly room divided by hours to reset (among accounts under their 5-hour line, falling back to accounts resetting within the 2-hour look-ahead when none qualifies now, and dividing by one plus live workers already assigned to that account). `wrap` prefixes Claude Code arguments with `cswap run <n> --require-session --` for non-active slots; an active picked slot runs `claude` directly because `cswap run --require-session` refuses the active default login.
- `signed-in.mts`: the `signed-in` provider, delegating to each agent provider's `readUsage`.
- `run.mts`: the subprocess entry point (`read [--provider <agent>=<name>]... <agent>...` and `check [--provider <agent>=<name>]... <agent>`) used by the watcher, config reviewer routing, `cedarloom doctor` and `cedarloom accounts`.

## Safety and privacy

- Accounts providers never run a global account switch or write tool settings. Non-active Claude Code workers run in isolated `cswap` session profiles through `cswap run <n> --require-session --` with `--settings` and `--plugin-dir`.
- `cswap` reads only account numbers, aliases, status codes, reading ages, usage windows and numeric thresholds; it drops an alias that holds an `@`, and never reads or prints email addresses or raw tool stderr/stdout on failure (including during worker plugin listing).

## Extending the Accounts page

In the CedarLoom app, the built-in Accounts page shows every local account and usage window supplied by `accounts` providers (Claude, Codex, Antigravity, OpenCode and Copilot CLI). Approved extensions attach provider-specific controls and extra sections directly onto that page through three named UI slots ([decision 0015](../decisions/0015-app-extension-slots.md), [Extensions](../../site/docs/extensions.mdx#ui-slots)):

- `accounts.header`: actions, `stat` summary views, and global settings (such as `cswap`'s `apply-limits`, `five-hour-limit`, and `weekly-limit`), beside the page title or, for one provider, in its agent's heading row ([UI slots](../../site/docs/extensions.mdx#ui-slots)).
- `accounts.section`: extra `table`, `list`, `stat`, `chart`, or `cards` views, actions, and settings sections below the accounts table.
- `accounts.row`: row-level actions requiring `"row": "id"`, keyed by the account's opaque `id` (`--row <json>` in `cedarloom ext run`) scoped with optional `when` (`provider`, `agent`, `vendor`) and placed in the row by optional `role` ([Account row roles](../../site/docs/extensions.mdx#account-row-roles)), such as `cswap`'s `use`, `set-limit`, `reset-limit`, and `login` with `"when": { "provider": "cswap" }`.

Every accounts provider must emit an opaque, non-PII `id` (never an email address or secret) so row-slot actions never expose account emails to extension code: `cswap` uses numeric slot strings (`"1"`, `"2"`), `codex` uses opaque `account_key` or `"signed-in"`, `claude` and `antigravity` use `"signed-in"`, and `opencode` uses `"api-keys"`.
