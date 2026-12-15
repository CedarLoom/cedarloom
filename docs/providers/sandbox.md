# CedarLoom sandbox credentials

A worker in the `seatbelt` sandbox ([The plain provider](session.md#the-plain-provider)) reaches none of your own credentials. Your SSH keys, `~/.config/gh` and Claude login stay out of its reach. It gets narrow credentials of its own, which your user config names. It commits as your git identity, signs with a dedicated bot key and pushes with a repository-scoped token.

## The keys

Three keys of `workers` in the user config, each read only for a worker whose sandbox is not `none`:

| Key | What it gives the worker |
|---|---|
| `workers.claudeToken` | the token its Claude Code runs on, from `claude setup-token` |
| `workers.githubToken` | a fine-grained GitHub token, which `gh` and git push with |
| `workers.signingKey` | the private SSH key it signs commits and tags with, without a passphrase |

Each value names where the secret is, never the secret itself:

- `{ "file": "<absolute path>" }`: a regular file of yours with mode `600` or stricter. A link is refused, also one a dotfile manager such as stow or chezmoi makes: name the real file.
- `{ "command": ["<absolute program>", "<arg>", ...] }`: a program that prints the secret. It runs with no shell and no input, for 10 seconds at most. Its stderr is dropped, and it may print up to 64 KiB.

The loader refuses a string, a relative path, an empty command and a program named without its absolute path. Tokens lose the spaces and line breaks around them; the key is used as it is.

```json
{
  "sandbox": "seatbelt",
  "workers": {
    "claudeToken": { "file": "/Users/me/.config/cedarloom/claude-token" },
    "githubToken": { "command": ["/usr/bin/security", "find-generic-password", "-s", "cedarloom-github", "-w"] },
    "signingKey": { "file": "/Users/me/.config/cedarloom/sandbox-signing" }
  }
}
```

`cedarloom config show` prints each key's form with its path or program. Its `--json` prints each whole value, a command's arguments included, so keep secrets out of them.

## Set them up

1. **The Claude token.** Run `claude setup-token` and save the token it prints in a file with mode `600`.
2. **The GitHub token.** Make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Give it only the repositories the watcher works on. Grant Contents and Pull requests, each read and write.
3. **The signing key.** Make a key for the sandbox alone, never one of your own:

   ```sh
   ssh-keygen -t ed25519 -N '' -f ~/.config/cedarloom/sandbox-signing -C cedarloom-sandbox
   gh ssh-key add ~/.config/cedarloom/sandbox-signing.pub --type signing
   ```

   Add it on the GitHub account whose email your commits carry, so GitHub shows them as Verified. Make it with `-N ''`: a key with a passphrase is refused. To revoke it, delete it from that account's SSH and GPG keys.

## When a worker starts

`start` and `continue` read the three secrets again each time, on the host, before any worktree is made or moved. Each of these refuses the start with exit 3 and a reason that names the key, never a value or a command's output:

- a key that is not set, or a user config the loader refuses;
- a file that is missing, unreadable, a link, a FIFO or no regular file, another user's, or readable by others;
- a command that fails, runs past 10 seconds, prints more than 64 KiB or prints nothing;
- a token that holds a space, a control character or a character outside ASCII;
- a key that `ssh-keygen` cannot read without a passphrase;
- no `gh` in an absolute folder of `PATH`;
- no `user.name` or `user.email` in the clone's git config.

Only your user config is read: a project config, which a worker can change, cannot fail the start. The values stay in memory. They never go into `job.json`, a log, an error or a command line. The `run` process gets the tokens in its environment and hands them to the sandboxed CLI alone.

## Inside the sandbox

- `CLAUDE_CODE_OAUTH_TOKEN` and `GH_TOKEN` hold the configured tokens. Your own `CLAUDE_CODE_OAUTH_TOKEN` and `GH_TOKEN` never enter.
- `GIT_CONFIG_COUNT` with its `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` set git up. These settings outrank every config file, and nothing is written into the job's git config:
  - an empty `credential.helper`, which drops macOS's keychain helper, then `gh auth git-credential` for `https://github.com`, or the `GH_HOST` host;
  - `url.https://github.com/.insteadOf` for `git@github.com:` and `ssh://git@github.com/`, so an SSH origin fetches and pushes over https;
  - `gpg.format=ssh`, `user.signingkey` at the staged key, `commit.gpgsign=true` and `tag.gpgsign=true`.
- `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` hold your identity, from the clone's `git config user.name` and `user.email`.
- `GH_CONFIG_DIR` points at `home/.config/gh` in the job folder. The sandbox reads `gh`'s install folder.
- The host writes the key once, before the worker runs, to `signing/key` in the job folder, with mode `400`. The sandbox reads that one file and writes nothing in `signing/`. The key goes with the job folder at cleanup; a job that cleanup keeps keeps its key until it goes.

The `none` sandbox reads none of these keys and adds nothing to the worker's environment.

## Risks

- A worker can read its own tokens and send them out. That is why each is narrow: the GitHub token reaches only the watched repositories, and the Claude token only Claude.
- The agent's transcripts and the job's `output.jsonl` record what the agent prints, which can be a token.
- The signing key is not narrow. Anyone who holds it can sign commits that GitHub shows as Verified for you, in any repository. Keep it for the sandbox alone, and revoke it at once if it leaks.
