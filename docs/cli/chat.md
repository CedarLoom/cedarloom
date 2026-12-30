# cedarloom chat

Connects a messaging service in which you answer questions and file ideas ([Answers by message](../watcher/chat.md), experimental). No form prints the token. A running watcher follows a change within seconds.

## `cedarloom chat connect telegram|discord (--token-file <path> | --token-command <JSON list>)`

Reads the token of your bot, prints a one-time code and how to reach the bot, and waits up to 10 minutes until an account sends the code to the bot in a private chat. It then writes `chat.<service>` to the user config, through the same checked write as `cedarloom config set`: from then on that account alone counts.

- `--token-file`: the absolute path of a file only you can read.
- `--token-command`: a program by its absolute path and its arguments, as `'["/usr/bin/security", "find-generic-password", "-s", "cedarloom-telegram", "-w"]'`.
- It refuses while the service is connected already, and exits 1 without a change when no code arrives.

`cedarloom notify test` then sends the chat a message.

## `cedarloom chat disconnect telegram|discord`

Takes `chat.<service>` out of the user config: no notice goes there, and no message counts.
