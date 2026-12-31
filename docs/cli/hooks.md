# cedarloom hooks

Manages the senders whose alerts become tickets ([Tickets from alerts](../watcher/intake.md), experimental). No form prints a secret. A running watcher follows a change within seconds.

## `cedarloom hooks list [--json]`

Prints each sender with its address on this machine, repository, check, fields and where its secret comes from: the path of the file, or the program of the command without its arguments. With `--json` it prints `{"senders": [{"name", "url", "repo"}]}`.

## `cedarloom hooks add <name> --repo <owner/repo> (--standard | --hmac-header <header> | --token-header <header>) --secret-file <path> --title <field> [--link <field>] [--alert <field>]`

Adds a sender to `hooks.sources` of the user config, through the same checked write as `cedarloom config set`.

- `--standard`, `--hmac-header` or `--token-header`: how a delivery [proves its sender](../watcher/intake.md#the-senders).
- `--secret-file`: the absolute path of the file that holds the secret. For a command that prints it, set `hooks.sources.<name>` with `cedarloom config set`.
- `--title`, `--link` and `--alert`: where the title, the link and what tells one alert from another stand in the JSON, as `data.event.title`.
- It refuses a name that is set already.

## `cedarloom hooks remove <name>`

Takes the sender out of the user config. Its deliveries that still wait are dropped.

## `cedarloom hooks test <name> [<payload file>|-] [--json]`

Checks a sender and files no ticket: it reads the secret, prints the title and link it takes from the JSON of the file, or of stdin for `-`, and asks whether the intake listens for the sender. It exits 1 at the first step that fails. With `--json` it prints `{"name", "url", "failed"}` instead, `failed` null where every step passed, else why one failed.
