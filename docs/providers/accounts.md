# Accounts providers

An accounts provider reads account usage windows and login health for a worker agent (`claude`, `codex`, `antigravity`), without running a model turn or switching accounts ([decision 0009](../decisions/0009-providers-by-capability.md), [decision 0011](../decisions/0011-extensions.md)). The watcher, `cedarloom doctor`, `cedarloom usage` (through the watcher's kept readings) and reviewer routing read accounts only through `plugins/cedarloom/providers/accounts/`.

## Built-in providers

| Provider | Agents | Reads | Usage lines |
|---|---|---|---|
| `cswap` | `claude` | `cswap list --json` and `cswap config list --json` | per account from `cswap` (`threshold`, `autoswitch.threshold`, `autoswitch.weeklyThreshold`); unreadable lines hold Claude starts (`hold: true`) |
| `signed-in` | `claude`, `codex`, `antigravity` | each agent's own signed-in usage reader (`plugins/cedarloom/providers/agent/`) | from `usage.lines.<agent>` in the user config (default `90/95%`) |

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
- `codex` and `antigravity` default to `signed-in`.

Setting `accounts.claude` to `"signed-in"` reads Claude Code's signed-in account directly even when `cswap` is on `PATH`, uses `usage.lines.claude` instead of cswap thresholds, and skips `cedarloom doctor`'s `cswap` check.

## Contract

The capability lives in `plugins/cedarloom/providers/accounts/`:

- `contract.mts`: provider list (`ACCOUNTS_PROVIDERS`), allowed providers per agent (`AGENT_ACCOUNTS_PROVIDERS`), provider lookup (`accountsProvider`) and default resolution (`pickAccountsProvider`).
- `cswap.mts`: the `cswap` provider (`read` and `check`), plus `parseCswapConfig`, `parseCswap` and `cswapRoom`.
- `signed-in.mts`: the `signed-in` provider, delegating to each agent provider's `readUsage`.
- `run.mts`: the subprocess entry point (`read [--provider <agent>=<name>]... <agent>...` and `check [--provider <agent>=<name>]... <agent>`) used by the watcher, config reviewer routing and `cedarloom doctor`.

## Safety and privacy

- Accounts providers are read-only: they never switch accounts or write tool settings.
- `cswap` reads only account numbers, status codes, reading ages, usage windows and numeric thresholds; it never reads or prints email addresses or raw tool stderr/stdout on failure.
- `plugins/cedarloom/providers/accounts/` is on `OWNER_ONLY` ([Sensitive paths](../watcher/follow-ups.md#sensitive-paths)): usage readings hold and admit workers, so changes require owner merge.
