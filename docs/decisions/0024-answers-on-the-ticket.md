# 0024: Answers are given on the ticket

Superseded by [0026](0026-answers-from-a-chat.md): a chat may answer a question.

## Context

A notice reaches a desktop, a phone, a chat or a mailbox through services CedarLoom does not control ([0009](0009-providers-by-capability.md)). Many of them offer replies and buttons. A channel holds other people and bots, and a relay's secret URL or a topic name is enough to post there, so an answer from it proves no identity.

## Decision

- A notice goes out only. It says what it is about and links to it; CedarLoom reads no reply to it.
- Answers are given on the ticket or the pull request, where the host checks who wrote them.
- No chat or push message can approve a merge, a release, a removal or a setting.

## Consequences

- A notify provider has one subcommand, `send`, and no way to return an answer.
- Answering from a phone means the host's page or app, which the notice's link opens.

## Rejected options

- **Buttons on a push message that approve.** Whoever holds the topic name could send the same request.
- **A chat bot that reads commands.** It needs a server, and a second place to keep who may do what.
