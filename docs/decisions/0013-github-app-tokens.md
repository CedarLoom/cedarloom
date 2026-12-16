# 0013: GitHub App tokens for sandboxed workers

This record amends [0001](0001-plugin-and-cli-only.md), which rejects a GitHub App. That rejection still holds for the watcher and for unsandboxed workers.

## Context

A worker in the `srt` sandbox reaches none of your own credentials ([Sandbox](../providers/sandbox.md)). It pushes and opens pull requests with a token the user config names. Until now that was a fine-grained personal access token. Such a token lives up to a year, covers every repository it lists, and you renew it by hand.

0001 rejected a GitHub App because it needs a hosted endpoint. An App that only mints installation tokens needs none: no webhook, no server, no callback. Its private key signs a short request, and GitHub answers with a token.

## Decision

- `workers.tokens.github` may name a GitHub App you own: its client ID and the source of its private key. It is opt-in. The fine-grained token stays the default.
- The host mints one installation token per job, at each `start` and `continue`. The token covers the job's repository alone, with Contents and Pull requests write. It lasts an hour.
- The job's `run` process renews the token when 15 minutes are left, for as long as the worker runs.
- The key stays in the memory of the host's `start` and `run` processes. It never enters the sandbox, a job file or a command line.
- Both token kinds reach `gh` and git the same way: `hosts.yml` in gh's config folder, `<job>/gh`, which the worker reads and cannot write. No token travels in an environment variable.

## Consequences

- A leaked worker token is good for an hour at most, for one repository, with two permissions.
- The App key is broader than any token: it mints tokens for every repository the App is installed on. Install the App only on the watched repositories.
- A worker cannot change `.github/workflows`, as the token asks for no Workflows permission.
- Pull requests from an App worker carry the App's bot account. The watcher's trust of that account is [#1674](https://github.com/CedarLoom/cedarloom/issues/1674).
- A start that cannot mint, as when GitHub is down or the clock is off by more than a minute, refuses the worker.

## Rejected options

- **An App with a hosted endpoint.** 0001's reasons hold: it needs hosting and a place for your tokens.
- **The token in `GH_TOKEN`.** A process holds its environment for life, so a renewed token could not reach a running worker.
- **Revoking each token at the worker's end.** The hour's expiry is enough for now. `DELETE /installation/token` stays an option.
