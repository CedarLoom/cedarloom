# cedarloom chat

Connects a messaging service in which you answer questions and file ideas ([Answers from a chat](../watcher/chat.md), experimental). No form prints a token. A running watcher follows a change within seconds.

## `cedarloom chat connect telegram|discord|slack (--token-file <path> | --token-command <JSON list>) [--json]`

Reads the token of your bot, prints a one-time code and, for Telegram and Discord, how to reach the bot, and waits up to 10 minutes until an account sends the code to the bot in a private chat. It then writes `chat.<service>` to the user config, through the same checked write as `cedarloom config set`: from then on that account alone counts.

- `--token-file`: the absolute path of a file only you can read.
- `--token-command`: a program by its absolute path and its arguments, as `'["/usr/bin/security", "find-generic-password", "-s", "cedarloom-telegram", "-w"]'`.
- For Slack, the file or the program gives both tokens, the app-level one (`xapp-`) and the bot's (`xoxb-`), with a space or a line break between them.
- It refuses while the service is connected already, and exits 1 without a change when no code arrives. Stopped before the code arrives, it changes nothing.
- With `--json`, stdout holds one JSON line as the code is made, `{"code": "...", "bot": "...", "reach": "..." | null}`, and one once the account is connected, `{"connected": "telegram"}`. No line holds the token.

`cedarloom notify test` then sends the chat a message.

## `cedarloom chat connect slack [--json]`

Without a token, prints the description to make your Slack app from ([app manifest](https://docs.slack.dev/reference/app-manifest)) and changes nothing; `--json` prints it as `{"app": "..."}`. The app may write messages, read its direct messages and take the command `/idea`, no more.

## `cedarloom chat disconnect telegram|discord|slack`

Takes `chat.<service>` out of the user config: no notice goes there, and no message counts.
