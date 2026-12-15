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

- `{ "file": "<absolute path>" }`: a regular file of yours with mode `600` or stricter, of 64 KiB at most. A link is refused, also one a dotfile manager such as stow or chezmoi makes: name the real file. Access control lists on macOS are not checked.
- `{ "command": ["<absolute program>", "<arg>", ...] }`: a program that prints the secret, as `["/usr/bin/security", "find-generic-password", "-s", "<item>", "-w"]` for a Keychain item. It runs as its real file, in your home folder with no shell, no input and only `PATH`, `HOME`, `USER` and `LANG`. Its stderr is dropped, and it may print up to 64 KiB. Its arguments show in the process list: make them references, such as a Keychain item's name, never a secret.
- Each command runs for 10 seconds at most, and the three credential commands share 20 seconds. The fetch that follows has its own timeout.

The loader refuses a string, a relative path, an empty command and a program named without its absolute path. Tokens lose the spaces and line breaks around them; the key is used as it is.

Keep each file where no worker reaches it, as in `~/.local/share/cedarloom-secrets/`. A worker runs as you, so mode `600` does not keep it out. The start refuses a file in a folder a sandboxed worker reads or any worker writes: your CedarLoom config folder, the state folder with the job folders, a watched clone, and the toolchain and `gh` folders it reads. It refuses a command whose path or real program lies in a folder a worker writes.

```json
{
  "sandbox": "seatbelt",
  "workers": {
    "claudeToken": { "file": "/Users/me/.local/share/cedarloom-secrets/claude-token" },
    "githubToken": { "file": "/Users/me/.local/share/cedarloom-secrets/github-token" },
    "signingKey": { "file": "/Users/me/.local/share/cedarloom-secrets/sandbox-signing" }
  }
}
```

`cedarloom config show` prints each key's form with its path or program, in text and with `--json`, never a command's arguments.

## Set them up

1. **The folder.** Make it private: `mkdir -m 700 -p ~/.local/share/cedarloom-secrets`.
2. **The Claude token.** Run `claude setup-token`. Save the token it prints in `claude-token` in that folder, with mode `600`.
3. **The GitHub token.** Make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Give it only the repositories the watcher works on. Grant Contents and Pull requests, each read and write. Save it in `github-token` in that folder, with mode `600`.
4. **The signing key.** Make a key for the sandbox alone, never one of your own:

   ```sh
   ssh-keygen -t ed25519 -N '' -f ~/.local/share/cedarloom-secrets/sandbox-signing -C cedarloom-sandbox
   gh ssh-key add ~/.local/share/cedarloom-secrets/sandbox-signing.pub --type signing
   ```

   Add it on the GitHub account whose email your commits carry, so GitHub shows them as Verified. Make it with `-N ''`: a key with a passphrase is refused. To revoke it, delete it from that account's SSH and GPG keys.

## When a worker starts

`start` and `continue` read the three secrets again each time, on the host, before any worktree is made or moved. Each of these refuses the start with exit 3 and a reason that names the key, never a value or a command's output:

- a key that is not set, or a user config the loader refuses;
- a file in a folder a worker reads or writes, or a program in a folder a worker writes;
- a file that is missing, unreadable, a link, a FIFO or no regular file, another user's, readable by others or over 64 KiB;
- a command that fails, runs past its time, prints more than 64 KiB or prints nothing;
- a token that holds a space, a control character or a character outside ASCII;
- a key that `ssh-keygen` cannot read without a passphrase;
- no `gh` in an absolute folder of `PATH`;
- no `user.name` or `user.email` in the clone's git config, read without any `GIT_CONFIG_*` variable of the watcher's;
- an http or https origin URL with a user name or password, or any origin URL with a password. A `continue` checks the job's own clone too. An SSH user name, as `git@github.com:`, is fine.

Only your user config is read: a project config, which a worker can change, cannot fail the start. The values stay in memory. They never go into `job.json`, an error or a command line, and `worker.log` gets the CLI's stderr with each token replaced. The `run` process starts in the job folder, with a short list of variables and no Node.js options. It reads the tokens on its stdin and hands them to the sandboxed CLI alone.

Two steps differ from the spec of [#1438](https://github.com/CedarLoom/cedarloom/issues/1438). OpenSSH refuses a key on a pipe, so the key reaches `ssh-keygen` through a private temp file, deleted before the key is written. And `run` gets the tokens on its stdin, not in its environment.

## Inside the sandbox

- `CLAUDE_CODE_OAUTH_TOKEN` and `GH_TOKEN` hold the configured tokens; `GH_ENTERPRISE_TOKEN` takes the GitHub token's place when `GH_HOST` is neither `github.com` nor a `ghe.com` host. Your own tokens never enter.
- `GIT_CONFIG_GLOBAL` is `/dev/null`: your global git config lies in a folder the sandbox denies.
- `GIT_CONFIG_COUNT` with its `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` set git up. These settings outrank every config file, and nothing is written into the job's git config:
  - an empty `credential.helper`, which drops macOS's keychain helper, then `gh auth git-credential` for `https://github.com`, or the `GH_HOST` host;
  - `url.https://github.com/.insteadOf` for `git@github.com:` and `ssh://git@github.com/`, so an SSH origin fetches and pushes over https;
  - `gpg.format=ssh`, `gpg.ssh.program=/usr/bin/ssh-keygen`, `user.signingkey` at the staged key, `commit.gpgsign=true` and `tag.gpgsign=true`.
- `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` hold your identity, from the clone's `git config user.name` and `user.email`.
- `GH_CONFIG_DIR` points at `home/.config/gh` in the job folder, made once at the first launch. The sandbox reads `gh`'s install folder, which may not be a secret folder of your home.
- The sandbox reads your user config as its one file, `cedarloom.json`, and of the shared clone's git folder only the objects.
- The host writes the key once, before the worker runs, to `signing/key` in the job folder, with mode `400`. In `signing/` the sandbox reads that file alone and writes nothing. The key goes with the job folder at cleanup, and with a `continue` that fails. A job that cleanup keeps keeps its key until it goes.

The `none` sandbox reads none of these keys and adds nothing to the worker's environment.

## Risks

- A worker can read its own tokens and key and send them out. It can copy them into its own files, its commits or its result. That is why each token is narrow: the GitHub token reaches only the watched repositories, and the Claude token only Claude.
- A worker that runs git itself can change its settings, as where it pushes, and use the credentials it holds there.
- The agent's transcripts and the job's `output.jsonl` record what the agent prints, which can be a token.
- The signing key is not narrow. Anyone who holds it can sign commits that GitHub shows as Verified for you, in any repository. Keep it for the sandbox alone, and revoke it at once if it leaks.
