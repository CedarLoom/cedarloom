# CedarLoom Slack Extension

Posts CedarLoom owner steps with structured question ids and lettered options (`A` to `D`) as Slack buttons to one configured channel, restricts answers to the configured owner's Slack user id, and delivers every verified click through `cedarloom answer --question <id>` so GitHub and the CLI's own question check stay the single record.

## Setup

1. Publish or split `extensions/slack/` into its own git repository so `cedarloom-extension.json` sits at the repository root (for example, `git subtree split --prefix=extensions/slack -b slack-extension` from a CedarLoom clone), then install and approve it with `cedarloom ext`:

```sh
cedarloom ext add <git-url-of-slack-extension-repo>
cedarloom ext approve slack --confirm slack
cedarloom ext list --json
```

2. Add the `"slack"` entry in your extension settings file (`${XDG_STATE_HOME:-$HOME/.local/state}/cedarloom/extensions/settings.json`) with the target channel, owner Slack user id, and workspace or enterprise team id (`T...` or `E...`). Tokens and signing secrets live only in `SLACK_*` environment variables, never in `settings.json`:

```json
{
  "slack": {
    "channel": "C0123456789",
    "owner-slack-user-id": "U0123456789",
    "team-id": "T0123456789"
  }
}
```

3. Inspect the configured extension status through `cedarloom ext run` (runs in CedarLoom's scrubbed environment):

```sh
cedarloom ext run slack status --json
```

4. Run the host service processes from the installed extension folder (`${XDG_STATE_HOME:-$HOME/.local/state}/cedarloom/extensions/slack/`) with `SLACK_BOT_TOKEN` (`xoxb-...`) and `SLACK_SIGNING_SECRET` (at least 32 characters) in your service environment (outside `cedarloom ext run`, which scrubs secrets). Both commands check the approval record in `extensions.json` before loading `settings.json`:
   - Post currently open owner steps with structured questions (`cedarloom todo --json` emits `question` metadata for open CedarLoom questions; `post-steps` writes no separate state file, so run it on demand or after step changes): `node bin/slack.mts post-steps`
   - Listen for Slack interactive button callbacks behind an HTTPS reverse proxy (terminating TLS and forwarding `POST /slack/interactions` to loopback `CEDARLOOM_SLACK_HOST=127.0.0.1`, `CEDARLOOM_SLACK_PORT=8787`): `node bin/server.mts`

## Security

- Every interactive request is verified over raw request bytes with Slack's `v0` HMAC-SHA256 signature (`X-Slack-Signature` + `X-Slack-Request-Timestamp`), a bounded timestamp window (5 minutes past, 60 seconds future), and a fail-closed post-authorization replay cache.
- Clicks from bots or app accounts, any Slack user other than `owner-slack-user-id`, any channel or message container other than `channel`, or any workspace other than `team-id` are refused without calling `cedarloom`.
- Every button binds `target` (`owner/repo#number`), `letter` (`A` to `D`), and a mandatory `questionId`, includes a Slack confirm dialog, and invokes `cedarloom answer <target> <letter> --question <questionId>` from absolute `PATH` entries with `shell: false`, detached process-group `SIGKILL` teardown, and all `SLACK_*` variables stripped from the child environment.
- The listener acknowledges Slack within 3 seconds (`200`), then runs `cedarloom answer` asynchronously and posts sanitized, mrkdwn-escaped results back to Slack's `https://hooks.slack.com/actions/...` `response_url` (`replace_original: true` on success so buttons are cleared).
- No separate answer state file is written: `cedarloom answer` validates the question against GitHub, posts the answer under the host login, and wakes the watcher.
