# Answers from a chat (experimental)

A question of a worker reaches you in Telegram, Discord or Slack with its options as buttons, and a tap answers it. The steps to set it up: [Answer from Telegram](https://cedarloom.github.io/cedarloom/guides/answer-from-telegram), [Answer from Discord](https://cedarloom.github.io/cedarloom/guides/answer-from-discord), [Answer from Slack](https://cedarloom.github.io/cedarloom/guides/answer-from-slack). Why a chat may do this and nothing more: [0026](../decisions/0026-answers-from-a-chat.md).

[`cedarloom chat connect`](../cli/chat.md) connects your own bot and your account, in one service or in several. So does [Settings in the app](https://cedarloom.github.io/cedarloom/app/web-ui), under Connections and extensions. In the user config:

```json
{
  "chat": {
    "telegram": {
      "token": { "file": "/Users/me/.local/share/cedarloom-secrets/telegram" },
      "account": "123456789"
    },
    "discord": {
      "token": { "file": "/Users/me/.local/share/cedarloom-secrets/discord" },
      "account": "123456789012345678"
    },
    "slack": {
      "token": { "file": "/Users/me/.local/share/cedarloom-secrets/slack" },
      "account": "T0123456789:U0123456789"
    }
  }
}
```

- `token`: a file that holds the bot's token or a command that prints it, never the token. For Slack it gives two tokens, the app-level one (`xapp-`) and the bot's (`xoxb-`), in any order, with a space or a line break between them. The [rules for files and commands](../providers/sandbox.md#the-keys) are those of a sandboxed worker's credentials.
- `account`: the one account that counts: the number of a Telegram or Discord account, or the IDs of a Slack workspace and of a user in it.

## What it does

| You | CedarLoom |
|---|---|
| tap an option of a question | runs the check of [`cedarloom answer`](../cli/answer.md) and posts the option's letter on the ticket, as your login |
| send `/idea <text>` | files a ticket: the first line, up to 80 characters, is the title |
| send anything else | names the two above |

Nothing else can be done from the chat. A merge, a release, a removal and a setting stay on the ticket, in the app or in the terminal, and their notices come as links. So does a question whose text or options name one of them, by English words such as `merge`, `release`, `delete`, `setting` or `token`.

The chat gets every [notice](scheduled.md#the-notice) the other places get. Only a notice of kind `needs-human` with an open question has buttons, and it adds the question's text, up to 1,500 characters. **The service's servers see that text, the notices and your ideas.** In Slack, the owners of the workspace may be able to read them too. A token, key or password of a known shape in a question or an idea reads `[redacted]` on its way out.

## Who counts

- Only the connected account, and only in its private chat with the bot. Another account, a group and a message forwarded from someone else get no answer and leave no trace.
- In Slack, the account is one user in one workspace. The same user elsewhere, a guest from another workspace and everybody else in a channel count as another account. Slack shows `/idea` to nobody else, so it also works in your other direct messages, but not in a channel.
- A one-time code connects the account: 10 characters, valid for 10 minutes, shown only in your terminal or, when you connect there, in the app. Nothing the bot got before the code counts.
- The guard refuses `chat connect` and `chat disconnect` to an agent's session, and only the user config holds `chat`.

## A tap

- It counts once. A second tap, also after a crash, does nothing.
- The ticket is read again before the answer is posted. Where the question was answered, closed or asked anew meanwhile, or the option reads otherwise, nothing is posted and the bot says why.
- Where the host does not answer, the bot says so and the buttons stay for another try.
- Where the action ends without a result, as at its time limit of two minutes, the answer may already be posted: the bot asks you to check your tickets first, and the buttons stay. The watcher's log has the cause, without your text.
- Buttons count for 30 days.
- [`cedarloom history`](../cli/history.md) lists each answer and idea with the service as the actor, `telegram`, `discord` or `slack`, also a refused one.

## An idea

`/idea owner/repo Show the weather on each trail` files the ticket in that repository. It has to be one the watcher watches, by itself or through its owner. While it watches a single repository and no owner, leave its name out.

Where the bot says that no result came back, the ticket may already be filed: check your tickets before you send the idea again.

The ticket has no label and ends with the [outside line](../plugins/github.md#outside-text): no work starts on it until you remove that line.

## The connection

The [intake](intake.md) reads what you send over a connection it opens itself, so your computer needs no public address, and no port is opened for it. It runs beside the watcher while `chat` or `hooks` names something.

| | Telegram | Discord | Slack |
|---|---|---|---|
| How messages come | it asks the Bot API for them | over the Gateway, a connection that stays open | over [Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode), a connection that stays open |
| What the bot may read | what is sent to it | messages in its private chats, by the intent `DIRECT_MESSAGES`; it asks for no other intent and no permission in a server | messages in its private chats and its command `/idea` |
| While the watcher is down | messages are kept for up to 24 hours | nothing is kept: Discord shows a tap as failed, so tap again | Slack shows a tap as failed: tap again later |
| A lost connection | the next call goes on where the last one ended | resumed, and what Discord sends again counts once; after about a minute without one it is opened anew | opened anew at once, also when Slack ends it after some hours, and a tap that Slack delivers twice counts once |

Discord and Slack take the confirmation of a tap for three seconds. The intake sends it as the tap comes, also while an earlier answer is still being posted.

A call that fails is made again after 5 seconds, then after a wait that doubles up to 10 minutes; the watcher's log says why, without a token or a message.

A bot has one reader, and Slack gives each event to one of an app's connections. Use a bot, for Slack an app, of its own for each computer, and no bot that has a webhook in Telegram or an Interactions Endpoint URL in Discord: its taps go there.

Which messages were read and the buttons that count stand in `$XDG_STATE_HOME/cedarloom/watcher/chat`.
