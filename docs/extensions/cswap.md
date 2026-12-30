# The cswap extension

Gives CedarLoom your cswap accounts: an accounts provider that reads their usage and starts each worker on the account with the most room, and controls on the app's Accounts page and in its Settings. Its sources are in `extensions/cswap/`. It needs cswap 1.7 or later on `PATH`. It ships with CedarLoom, off until you turn it on under Plugins or Settings in the app, or with `cedarloom config set features.cswap true` ([decision 0025](../decisions/0025-built-in-extensions.md)). Its accounts also need `cedarloom config set accounts.claude cswap/cswap`. While that is set and the extension is off, its accounts cannot be read, so no Claude worker starts.

## The accounts provider

With `accounts.claude` set to `cswap/cswap` in the CedarLoom user config, CedarLoom asks the extension for the accounts of its Claude Code workers:

- **Reading.** Every account cswap stores, by its number and alias, with its state, its 5-hour, weekly and model windows and the lines cswap switches at. A 5-hour window that has not started reads as 0% used without a reset time. An account that cswap reports as `ok` without a weekly window shows as `unreadable` and counts for no start. While those lines are unreadable, or cswap is not on `PATH`, CedarLoom starts no worker on them.
- **Picking.** A worker gets the account with the most weekly room per hour to its reset, among those under both of their lines. An account that needs a sign-in, was last read over 15 minutes ago or is off is left out, except that the active account counts when it is off; the workers already on an account count against it.
- **Running.** A worker on another account than the active one runs through `cswap run N --require-session --`, in that account's own session profile. The active account never changes. The command that opens a worker's session later leaves out `--require-session`, so with cswap's shared history, its default, it also works once that account is the active one.
- **Session folders.** A CedarLoom that asks for them gets the folders that hold cswap's session profiles, so it counts the usage of the sessions there. It gets no profile's own name, which holds an address.

## The controls

The extension adds no tab of its own. CedarLoom's built-in Accounts page lists every account cswap manages, with its usage and sign-in state, and the extension mounts its controls there, but for the limits of single accounts:

- **On each cswap row** (`accounts.row`, shown on rows whose provider is `cswap/cswap`): `use`, `turn-on`, `turn-off`, `login` and `remove`, each with the `role` that places it in the row (`login`'s is `sign-in`). `set-limit` and `reset-limit` stand beside the account in Settings, under Limits and accounts. The row's key is the account number cswap gives it, never an address.
- **In the Accounts page header** (`accounts.header`): `apply-limits`, `reset-weekly-limit`, `set-model-limits`, `add`, `add-login` and `add-key`, shown while a cswap row is on the page, and the `five-hour-limit` and `weekly-limit` settings, shown always, since a setting takes no `when`.

The app asks before it runs an action, and the command line takes `--confirm`, your confirmation of that run.

## From the command line

| What | Command |
|---|---|
| Make account 2 the active one | `cedarloom ext run cswap use --row '"2"' --confirm` |
| Account 2 switches away at 85% of its 5-hour usage | `cedarloom ext run cswap set-limit --row '"2"' --input 85 --confirm` |
| Account 2 uses the global limit again | `cedarloom ext run cswap reset-limit --row '"2"' --confirm` |
| Switch account 3 off, or on again | `cedarloom ext run cswap turn-off --row '"3"' --confirm`, `cedarloom ext run cswap turn-on --row '"3"' --confirm` |
| Sign in to account 2 again | `cedarloom ext run cswap login --row '"2"' --confirm`, then type the code as a JSON line: `"abc#123"` |
| Remove account 3 | `cedarloom ext run cswap remove --row '"3"' --confirm` |
| Add the account Claude Code is signed in as | `cedarloom ext run cswap add --confirm` |
| Sign in to another account and add it | `cedarloom ext run cswap add-login --confirm`, then type the code as a JSON line |
| Add a Console API key or setup-token | `cedarloom ext run cswap add-key --confirm`, then paste the key as a JSON line: `"sk-ant-..."` |
| Each account's weekly limit follows its 5-hour limit | `cedarloom ext run cswap reset-weekly-limit --confirm` |
| The weekly window of Fable also makes cswap switch away | `cedarloom ext run cswap set-model-limits --input '"Fable"' --confirm` (`none`, `Fable`, `Opus`, `Fable,Opus` or `all`) |
| The global limits | `cedarloom ext set cswap five-hour-limit 90`, `cedarloom ext set cswap weekly-limit 95`, then `cedarloom ext run cswap apply-limits --confirm` |

`cedarloom accounts` lists the accounts with their numbers.

## Limits

Limits are percents. The extension refuses a value outside 0 to 100 before cswap runs; cswap itself takes 40 to 99.9 for a 5-hour limit and 50 to 99.9 for the weekly one, and its error is the action's error.

An account's own limit replaces the global 5-hour limit only. Its weekly line is the global weekly limit, or its 5-hour line while no weekly limit is set, as cswap switches.

## Turning an account off

`turn-off` runs `cswap disable N`, which holds the account out of cswap's rotation; it keeps its sign-in and settings. For the active account it first runs `cswap switch --json`, cswap's rotation, which skips accounts that are off, and keeps the account on when cswap switched to it again. It refuses the last account that is on. `turn-on` runs `cswap enable N`.

## Sign-in

`login` and `add-login` run for up to 15 minutes. Each runs `cswap login N` or `cswap login`, shows the sign-in link it prints, and asks for the code the page shows: open the link in a browser window where the account can sign in, a private window if another account is signed in there. `login` refuses an account that needs no new sign-in, and checks after it that cswap no longer reports one. `add-login` adds the account that signs in, or renews it in its own slot; the active account stays. It fails when cswap stored nothing, as when the browser signed in the account Claude Code uses. The link the action shows leaves out a parameter that holds an address. Stopping the action ends cswap at once; cswap clears what that sign-in left at its next `cswap login`.

## Adding and removing accounts

`add` runs `cswap add`, which adds the account Claude Code is signed in as, or refreshes its stored login. `add-key` asks for a Console API key or setup-token in a masked field and types it into `cswap add-token -`: the key reaches cswap on its standard input, never as an argument, and an error cswap prints shows `<key>` in its place. cswap stores it as a new account named `api-key-N@token.local` or `setup-token-N@token.local`.

`remove` runs `cswap remove N --yes` after the app's confirmation, so cswap asks nothing more, and refuses the active account. It fails when cswap's reply names another account than the one listed at N, as after a `cswap move` in between. A cswap without `--yes` refuses the option and removes nothing; the action then names `cswap remove N` to run in a terminal.

## What it runs

Only these cswap commands, without a shell: `list --json`, `config list --json`, `run N --require-session --` with a worker's Claude Code command, `run N --` where you open its session, `switch N --json`, `switch --json`, `enable N`, `disable N`, `threshold N PCT`, `threshold N --unset`, `config set autoswitch.threshold PCT`, `config set autoswitch.weeklyThreshold PCT`, `config unset autoswitch.weeklyThreshold`, `config set autoswitch.model NAMES`, `config unset autoswitch.model`, `add`, `login N`, `login`, `add-token -` and `remove N --yes`. It reads account numbers, aliases, states and usage; no output names an account's address, and an address in cswap's own error is masked.
