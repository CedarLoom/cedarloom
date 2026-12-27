# Accounts providers

An accounts provider reads account usage windows and login health for a worker agent (`claude`, `codex`, `antigravity`, `opencode`, `copilot`), picks an account per worker by weekly pace and wraps non-active worker launches without switching the global default login or running a model turn ([decision 0009](../decisions/0009-providers-by-capability.md), [decision 0011](../decisions/0011-extensions.md), [decision 0015](../decisions/0015-app-extension-slots.md)). The watcher, session providers, `cedarloom doctor`, `cedarloom usage`, `cedarloom accounts` (both a live reading) and reviewer routing use accounts only through `packages/providers/src/accounts/`.

## Built-in provider

| Provider | Agents | Reads | Usage lines |
|---|---|---|---|
| `signed-in` | `claude`, `codex`, `antigravity`, `opencode`, `copilot` | each agent's own signed-in usage reader (`packages/hosts/src/agent/`) | from `usage.lines.<agent>` in the user config (default `90/95%`) |

Each account carries a `"kind"`: `"api-key"` for one that pays per use and has no usage windows (as OpenCode's keys), else `"subscription"`. `cedarloom accounts --json` prints it for every account.

The Accounts page shows whether each agent on `signed-in` is signed in, and signs in to Claude Code and Codex with their own command ([`cedarloom sign-in`](../cli/sign-in.md)). The command is a fact of the host, `signIn` in `packages/hosts/src/host.mts`. An agent on an extension's provider gets only that extension's actions.

## Extension providers

An approved extension may provide an accounts provider: its manifest declares it with `"capability": "accounts"`, and `accounts.<agent>` names it as `<extension id>/<provider>` for any agent ([Extensions](../../site/docs/extensions/where-to-hook-in.mdx#providers)). Each call runs the provider with one subcommand and one JSON argument, in the extension's run environment, and checks what it prints against core's schema, `packages/providers/src/accounts/extension.schema.json`, published as `cli/contract/providers/accounts.schema.json`:

| Subcommand | Argument | Prints |
|---|---|---|
| `read` | `{"agent", "now", "profiles": true}` | the agent's reading: `{"agent", "state": "read", "accounts"}`, with an optional `"profiles"` ([Session profile folders](#session-profile-folders)), or `{"agent", "state": "unknown", "why"}`, with an optional `"hold": true` |
| `check` | `{"agent"}` | `{"state": "read", "accounts": [{"id", "status"}]}` or `{"state": "skipped" or "failed", "text"}` |
| `pick` | `{"usage", "options"}`: its own reading and the watcher's `model`, `lines`, `now` and live workers per account (`running`) | `{"account": {"id", "active"}}`, or `{"account": null}` when no account has room |
| `wrap` | `{"account", "args"}`: the picked account and the Claude Code arguments; `"interactive": true` where a person runs the command later, as the [link that opens a session](session.md#command), when the account may be the active one | `{"file", "args"}`: the absolute path of the program that runs them on that account, and its arguments |

Core adds `reader` and `provider`, the `<extension id>/<provider>`. It refuses a reading of another agent than the one asked for, and a picked account that the reading does not hold or whose `active` differs from the reading's. A `read` or `check` stops after 13 seconds, a `pick` or `wrap` after 10. A failed `read`, or a whole reading that fails, reads as `unknown` with `hold: true`, so the agent's starts wait rather than run on another account, and a failed `check` as `failed`; each names the provider. A failed `pick` fails the start, and a failed `wrap` refuses it with exit 3 ([Session providers](session.md#command)). The watcher passes a picked account's provider to the session provider beside the account (`--accounts-provider`), and only the plain and terminal providers wrap through it.

The provider of several Claude Code accounts is the [cswap extension](../extensions/cswap.md)'s, `cswap/cswap`. It reads the accounts of the `cswap` program, each with its own lines, and runs a worker on an account that is not the active one in that account's isolated session. It ships with CedarLoom: turn it on with `cedarloom config set features.cswap true`, then set `accounts.claude` to `cswap/cswap`.

The providers layer reaches extension code only as a child process: `packages/providers/src/accounts/extension.mts` runs `packages/extensions/src/accounts.mts`, which verifies the extension's approval and folder before each call.

### Session profile folders

A provider that runs workers in session profiles of its own names, as `profiles` of a good reading, each folder that holds those profiles: at most 64 absolute paths, each once. Core asks for them with `"profiles": true`. The [usage scan](../monitor.md), the task scores, costs and exit times then also read the `projects` folder of each profile in them, and the [cleanup](../watcher/scheduled.md#daily-cleanup) keeps the scratch folder of each session open in one.

- Core keeps the folders per agent in `account-profiles.json` in the state folder. Each good reading replaces them, a failed one leaves them, and a reading by another provider drops them.
- A folder must be a plain absolute path to a real folder, no link, that belongs to the user. Core checks that at each reading and the scan again at each scan. A folder that fails is skipped and named with its reason in the watcher's usage line; the scan prints how many it skipped and why. No other folder stands in for it.
- A session can run on in a folder that is no longer named, so the list keeps each such folder as a past one, for the cleanup alone. While Claude's provider is an extension's that has named none yet, the cleanup asks it once, unless `host.json` turns `usage.enabled` off, and removes no scratch folder without an answer; `cedarloom accounts` asks it too.

## Configuration

The user config's `accounts` key selects the accounts provider per worker agent (`accounts.<agent>`). Project and local configs cannot set it.

```json
{
  "accounts": {
    "claude": "cswap/cswap"
  }
}
```

An agent without an entry uses `signed-in`, which reads its signed-in account and picks no other. Copilot CLI has no command that prints its usage, so its reading is unknown and lists no account. OpenCode's reader reads one account of unknown room, as an API key has no usage windows.

## Contract

The capability lives in `packages/providers/src/accounts/`, its types in `packages/contracts`:

- `packages/contracts/src/accounts.mts`: the built-in provider list (`ACCOUNTS_PROVIDERS`) and default resolution (`pickAccountsProvider`). It imports no provider.
- `registry.mts`: provider lookup (`accountsProvider`, which serves an extension's `<extension id>/<provider>` through `extension.mts`) and worker account selection (`pickAccount`, which names the provider that picked).
- `profiles.mts`: keeps the [session profile folders](#session-profile-folders) a reading names.
- `signed-in.mts`: the `signed-in` provider, delegating to each agent provider's `readUsage`.
- `sign-in.mts`: the state of an agent's own account and the run of its sign-in command.
- `run.mts`: the subprocess entry point (`read [--provider <agent>=<name>]... <agent>...` and `check [--provider <agent>=<name>]... <agent>`) used by the watcher, config reviewer routing, `cedarloom doctor` and `cedarloom accounts`.

## Safety and privacy

- Accounts providers never run a global account switch or write tool settings. A Claude Code worker on an account that is not the active one runs through its provider's `wrap`, with `--settings` and `--plugin-dir`.
- An account's id and name never hold an email address, and a failure of a provider's program never shows what it printed (including during worker plugin listing).

## Extending the Accounts page

In the CedarLoom app, the built-in Accounts page shows every local account and usage window supplied by `accounts` providers (Claude, Codex, Antigravity, OpenCode and Copilot CLI). Approved extensions attach provider-specific controls and extra sections directly onto that page through three named UI slots ([decision 0015](../decisions/0015-app-extension-slots.md), [Extensions](../../site/docs/extensions/reference.mdx#slots)):

- `accounts.header`: actions, `stat` summary views, and global settings (such as the cswap extension's `apply-limits`, `five-hour-limit`, and `weekly-limit`), beside the page title or, for one provider, in its agent's heading row ([UI slots](../../site/docs/extensions/reference.mdx#slots)).
- `accounts.section`: extra `table`, `list`, `stat`, `chart`, or `cards` views, actions, and settings sections below the accounts table.
- `accounts.row`: row-level actions requiring `"row": "id"`, keyed by the account's opaque `id` (`--row <json>` in `cedarloom ext run`) scoped with optional `when` (`provider`, `agent`, `vendor`) and placed in the row by optional `role` ([Account row roles](../../site/docs/extensions/reference.mdx#roles-in-an-account-row)), such as the cswap extension's `use`, `set-limit`, `reset-limit`, and `login` with `"when": { "provider": "cswap/cswap" }`.

Every accounts provider must emit an opaque, non-PII `id` (never an email address or secret) so row-slot actions never expose account emails to extension code: `cswap/cswap` uses numeric slot strings (`"1"`, `"2"`), `codex` uses opaque `account_key` or `"signed-in"`, `claude` and `antigravity` use `"signed-in"`, and `opencode` uses `"api-keys"`.
