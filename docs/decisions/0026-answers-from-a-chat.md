# 0026: A chat may answer a question, and nothing more

Replaces [0024](0024-answers-on-the-ticket.md): a chat service that proves which account wrote may answer a question. A merge, a release, a removal and a setting stay out of every chat, as 0024 says.

## Context

A question of a worker waits until its ticket is opened. 0024 refused each reply from a channel because a channel holds other people and bots, a relay's secret address proves no identity, and a bot needed a server. A bot's private chat has none of these problems: the service names the account of each message, no one else is in the chat, and the machine opens the connection to the service itself, so it needs no public address.

## Decision

- **Two things only.** A message can answer an open question of CedarLoom with one of its options, and file an idea as a ticket. No code path from a chat leads to a merge, a release, a removal or a setting. A question whose words name one of these comes as a link, without buttons.
- **One account, in its private chat.** A one-time code, shown in the terminal, connects the account that sends it to the bot. From then on every other account, every group and every forwarded message is dropped without an answer. Connecting is the owner's: the guard refuses it to an agent.
- **The ticket stays the record.** A tap runs the check of `cedarloom answer` on the ticket as it is at that moment and posts the option's letter there, once. `cedarloom history` names the service.
- **An idea starts nothing.** Its ticket ends with the outside line, so no work starts on it until the owner removes that line.
- **A small contract.** A service moves messages: it names its bot, receives, sends, and takes buttons off (`packages/contracts/src/chat.mts`). Who counts and what a message may do is decided once, for every service. Telegram, Discord and Slack are the services so far.
- **In the intake.** The process that takes the deliveries of [alerts](../watcher/intake.md) reads the messages too. The watcher sends the notices.
- **Every other place stays one-way.** CedarLoom reads no reply to a desktop notice, an ntfy topic, a command or an extension's notify provider.

## Consequences

- The service sees the text of the notices, questions and ideas. Who does not want that does not connect it.
- Who holds the owner's account in the service can answer questions and file ideas, no more.
- The words that keep a question off the buttons are English ones, and a list of words misses some. The limit that holds is the first one: an answer is a comment, and each of the four needs its own command or label.

## Rejected options

- **Approving from the chat with a second code.** An unlocked phone would hold both the request and the code.
- **A webhook of the service.** It needs a public address, which a connection from the machine does not.
- **A group with several people.** It needs a second place that says who may do what.
- **Answers in free words.** A model or a guess would have to read them; an option's letter is exact.
