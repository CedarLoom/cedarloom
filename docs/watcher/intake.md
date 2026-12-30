# Tickets from alerts (experimental)

An alert of Sentry, PagerDuty or your own script becomes a ticket, without a model call. The steps for each: [File tickets from alerts](https://cedarloom.github.io/cedarloom/guides/file-tickets-from-alerts).

The intake, a small process beside the watcher, takes the deliveries. It runs only while the user config's `hooks` names a sender or its [`chat`](chat.md) connects a service, whose messages it reads. The watcher's supervisor starts it, starts it again after a change of either or a crash, and ends it with the watcher. For the senders it listens on `127.0.0.1` alone: to receive from the internet, put a tunnel of your own in front.

## The senders

[`cedarloom hooks`](../cli/hooks.md) adds, lists, tests and removes senders. In the user config:

```json
{
  "hooks": {
    "port": 8790,
    "sources": {
      "sentry": {
        "repo": "acme/app",
        "hmac": "Sentry-Hook-Signature",
        "secret": { "file": "/Users/me/.local/share/cedarloom-secrets/sentry" },
        "title": "data.event.title",
        "link": "data.event.web_url",
        "alert": "data.event.issue_id"
      }
    }
  }
}
```

- `port`: from 1024 to 65535, 8790 by default.
- `repo`: the repository whose issue tracker gets the tickets.
- One of `standard`, `hmac` and `token` says how a delivery proves its sender:

| Key | A delivery passes with |
|---|---|
| `"standard": true` | a signature as [Standard Webhooks](https://www.standardwebhooks.com/) defines it, at most 5 minutes old |
| `"hmac": "<header>"` | the HMAC-SHA256 of its raw body in that header, in hex, alone or after a name, as `v1=<hex>`; of several, separated by commas, one must match |
| `"token": "<header>"` | the secret itself in that header, alone or after `Bearer` |

- `secret`: a file that holds the secret or a command that prints it, never the secret. The [rules for files and commands](../providers/sandbox.md#the-keys) are those of a sandboxed worker's credentials: a file only you can read, in no folder a worker reads or writes. It has 16 characters or more.
- `title`, `link` and `alert`: where each stands in the delivery's JSON, its keys joined by dots.
- `alert`: what tells one alert from another. Without it the link does, else the title. Set it where the link differs each time, as that of a Sentry event.

The intake reads a secret once, at its sender's first delivery. After you change one, run `cedarloom restart`.

## A delivery

A sender posts JSON to `/hooks/<name>`. The intake checks the sender, stores the title and link, answers and wakes the watcher.

| Answer | When |
|---|---|
| 202 | stored |
| 400, 422 | the body is no JSON, or has no text where the title stands |
| 401 | no matching signature or token, or a time over 5 minutes off |
| 404, 405 | an unknown sender, an address with a query, or no POST. A token never goes in the address |
| 409 | the same delivery came before: within 30 days, with a token within 5 minutes |
| 413 | the body is larger than 1 MiB |
| 429 | over 30 deliveries of the sender passed its check within a minute, or 200 wait for their tickets |
| 500, 503 | it could not be stored, or the secret could not be read: the watcher's log says why |

An HMAC of the body alone holds no time: who has a recorded delivery can send it again after the 30 days. Standard Webhooks has no such gap.

Of the body only the title, up to 200 characters, and the link are kept, the link only as an `http` or `https` address without a login. A token, key or password of a known shape in them reads `[redacted]`. No secret, header or body gets into an answer or the log.

## The ticket

The watcher's next poll files the ticket under your login, without a label. Its text names the sender, the time and the link, and ends with the [outside line](../plugins/github.md#outside-text): it starts no work until you read it and remove that line.

- An alert whose ticket is open files no other one. After you close it, the next delivery of the alert files a new one.
- A crash loses no delivery and files none twice. A ticket the host refuses is tried again at the next poll.
- One poll files at most 20 tickets, the oldest delivery first. A delivery the host refuses takes no place among them, so it holds back no other repository.
- The deliveries of a sender you removed are dropped.

Waiting deliveries are files in `$XDG_STATE_HOME/cedarloom/watcher/intake/waiting`. An empty file in `done` marks each one filed, for 30 days.
