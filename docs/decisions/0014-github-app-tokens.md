# 0014: GitHub App tokens for sandboxed workers

This record amends [0001](0001-plugin-and-cli-only.md), which rejects a GitHub App. That rejection still holds for unsandboxed workers and for what the watcher reads, pushes, approves and merges, which stays under your login.

## Context

A worker in a sandbox (`srt`, `podman` or `docker`) reaches none of your own credentials ([Sandbox](../providers/sandbox.md)). It pushes and opens pull requests with a token the user config names, which the sandbox hands to `gh` and git in `GH_TOKEN`. That was a fine-grained personal access token: it lives up to a year, covers every repository it lists, and you renew it by hand.

0001 rejected a GitHub App because it needs a hosted endpoint. An App that only mints installation tokens needs none: no webhook, no server, no callback. Its private key signs a short JWT, and GitHub answers with a token.

## Decision

- `workers.tokens.github` may name a GitHub App you own: its client ID and the source of its private key. It is opt-in; a fine-grained token stays the default.
- The host mints one installation token per job, at each `start` and `continue`. The token covers the job's repository alone, with Contents and Pull requests write, and lasts an hour.
- The job's `run` process on the host renews the token when 15 minutes are left, for as long as the worker runs.
- The key stays in the memory of the host's `start`, `run` and watcher processes. It never enters the sandbox, a job file, an argument or a log.
- The token still reaches the worker in `GH_TOKEN`, as a fine-grained one does. As a process keeps its environment for life, the worker's `gh` is a script of the job that reads the current token from a file the host renews, which the worker reads and cannot write.
- The watcher counts the App's bot, `<slug>[bot]` from `GET /app` with the configured client ID, as the owner's workers.
- `approve` in the App's config is a second opt-in, off by default. With it, the watcher opens a flow run's pull request with a token of the App, limited to Contents read and Pull requests write, and approves it under the owner's login where it would merge it. GitHub then holds two identities apart: the App, which agents have, and the owner, whose login no sandboxed worker reaches. The push stays the owner's, as the App has no right to change workflows.

## Consequences

- A leaked worker token is good for an hour at most, for one repository, with two permissions.
- The App key is broader than any token: it mints tokens for every repository the App is installed on. Install the App only on the watched repositories.
- A worker cannot change `.github/workflows`, as the token asks for no Workflows permission.
- A start that cannot mint, as when GitHub is down, refuses the worker.
- With `approve`, a branch rule can ask for an approval that no agent's token can give to the App's own pull requests. The owner's own pull requests then need another account. The rule does not ask that the last push be approved by someone else, as the watcher pushes under the owner's login.

## Rejected options

- **An App with a hosted endpoint.** 0001's reasons hold: it needs hosting and a place for your tokens.
- **The token in gh's `hosts.yml`.** It would replace the environment variables every provider's token travels in with one file format for GitHub alone.
- **Revoking each token at the worker's end.** The hour's expiry is enough for now. `DELETE /installation/token` stays an option.
