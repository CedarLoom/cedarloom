# CedarLoom sandbox

A worker in the `seatbelt` sandbox ([The plain provider](session.md#the-plain-provider)) reaches none of your own credentials. Your SSH keys, `~/.config/gh` and Claude login stay out of its reach. It gets narrow credentials of its own, which your user config names. It commits as your git identity, signs with a dedicated bot key and pushes with a repository-scoped token. This page names the backends, the credentials and the [limits](#limits).

## Backends

The user config's `sandbox` picks the backend for every worker. Only one runs today:

| Session provider | Claude Code | Codex | Antigravity |
|---|---|---|---|
| plain | `seatbelt` on macOS; `bwrap` on Linux not yet ([#1440](https://github.com/CedarLoom/cedarloom/issues/1440)) | not yet: Seatbelt refuses it, as Codex starts a sandbox of its own; a container backend is planned ([#1442](https://github.com/CedarLoom/cedarloom/issues/1442)) | not yet: Seatbelt refuses it, and no backend is planned, as it runs in no container ([#1442](https://github.com/CedarLoom/cedarloom/issues/1442)) |
| terminal | not yet ([#1441](https://github.com/CedarLoom/cedarloom/issues/1441)) | not yet ([#1441](https://github.com/CedarLoom/cedarloom/issues/1441)) | not yet ([#1441](https://github.com/CedarLoom/cedarloom/issues/1441)) |
| orca | not yet, with no issue: Orca starts the agent in its own app | not yet, with no issue | not yet, with no issue |

The loader refuses a `sandbox` other than `"none"` with another session provider than `plain` ([config](../watcher/config.md)).

## The keys

These keys of `workers` in the user config, each read only for a worker whose sandbox is not `none`:

| Key | What it gives the worker |
|---|---|
| `workers.claudeToken` | the token its Claude Code runs on, from `claude setup-token` |
| `workers.tokens.<provider>` | the token of a repository or issue provider, by its name in `providers` ([config](../watcher/config.md)); a worker gets the one of each provider its repository uses. `workers.tokens.github` is a fine-grained GitHub token, which `gh` and git push with |
| `workers.signingKey` | the private SSH key it signs commits and tags with, without a passphrase |

Each value names where the secret is, never the secret itself:

- `{ "file": "<absolute path>" }`: a regular file of yours with mode `600` or stricter, of 64 KiB at most. A link is refused, also one a dotfile manager such as stow or chezmoi makes: name the real file. Access control lists on macOS are not checked.
- `{ "command": ["<absolute program>", "<arg>", ...] }`: a program that prints the secret, as `["/usr/bin/security", "find-generic-password", "-s", "<item>", "-w"]` for a Keychain item. It runs as its real file, in your home folder with no shell, no input and only `PATH`, `HOME`, `USER` and `LANG`. Its stderr is dropped, and it may print up to 64 KiB. Its arguments show in the process list: make them references, such as a Keychain item's name, never a secret.
- Each command runs for 10 seconds at most, and the credential commands of one start share 20 seconds. The fetch that follows has its own timeout.

The loader refuses a string, a relative path, an empty command and a program named without its absolute path. Tokens lose the spaces and line breaks around them; the key is used as it is.

Keep each file where no worker reaches it, as in `~/.local/share/cedarloom-secrets/`. A worker runs as you, so mode `600` does not keep it out. The start refuses a file in a folder a sandboxed worker reads or any worker writes: your CedarLoom config folder, the state folder with the job folders, a watched clone, and the toolchain and `gh` folders it reads. It refuses a command whose path or real program lies in a folder a worker writes.

```json
{
  "sandbox": "seatbelt",
  "workers": {
    "claudeToken": { "file": "/Users/me/.local/share/cedarloom-secrets/claude-token" },
    "tokens": { "github": { "file": "/Users/me/.local/share/cedarloom-secrets/github-token" } },
    "signingKey": { "file": "/Users/me/.local/share/cedarloom-secrets/sandbox-signing" }
  }
}
```

`cedarloom config show` prints each key's form with its path or program, in text and with `--json`, never a command's arguments.

## Set them up

1. **The folder.** Make it private: `mkdir -m 700 -p ~/.local/share/cedarloom-secrets`.
2. **The Claude token.** Run `claude setup-token`. Save the token it prints in `claude-token` in that folder, with mode `600`.
3. **The GitHub token**, `workers.tokens.github`. Make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Give it only the repositories the watcher works on. Grant Contents and Pull requests, each read and write. Save it in `github-token` in that folder, with mode `600`.
4. **The signing key.** Make a key for the sandbox alone, never one of your own:

   ```sh
   ssh-keygen -t ed25519 -N '' -f ~/.local/share/cedarloom-secrets/sandbox-signing -C cedarloom-sandbox
   gh ssh-key add ~/.local/share/cedarloom-secrets/sandbox-signing.pub --type signing
   ```

   Add it on the GitHub account whose email your commits carry, so GitHub shows them as Verified. Make it with `-N ''`: a key with a passphrase is refused. To revoke it, delete it from that account's SSH and GPG keys.

## When a worker starts

`start` and `continue` read the secrets again each time, on the host, before any worktree is made or taken over: the Claude token, the token of the repository's repository and issue providers, which the user config's `providers` sets for it, and the signing key. Each of these refuses the start with exit 3 and a reason that names the key, never a value or a command's output:

- a key that is not set, or a user config the loader refuses;
- a file in a folder a worker reads or writes, or a program in a folder a worker writes;
- a file that is missing, unreadable, a link, a FIFO or no regular file, another user's, readable by others or over 64 KiB;
- a command that fails, runs past its time, prints more than 64 KiB or prints nothing;
- a token that holds a space, a control character or a character outside ASCII;
- a key that `ssh-keygen` cannot read without a passphrase;
- no `gh` in an absolute folder of `PATH`;
- no `user.name` or `user.email` in the clone's git config, read without any `GIT_CONFIG_*` variable of the watcher's;
- an http or https origin URL with a user name or password, or any origin URL with a password. A `continue` checks the job's own clone too. An SSH user name, as `git@github.com:`, is fine.

Only your user config is read, with its `repos` entry for the repository's origin: a project config, which a worker can change, cannot fail the start. The values stay in memory. They never go into `job.json`, an error or a command line, and `worker.log` gets the CLI's stderr with each token replaced. The `run` process starts in the job folder, with a short list of variables and no Node.js options. It reads the tokens on its stdin and hands them to the sandboxed CLI alone.

Two steps differ from the spec of [#1438](https://github.com/CedarLoom/cedarloom/issues/1438). OpenSSH refuses a key on a pipe, so the key reaches `ssh-keygen` through a private temp file, deleted before the key is written. And `run` gets the tokens on its stdin, not in its environment.

## Inside the sandbox

- `CLAUDE_CODE_OAUTH_TOKEN` holds the Claude token, and each provider's token goes into the variable its CLI reads it from: GitHub's into `GH_TOKEN`, or `GH_ENTERPRISE_TOKEN` when `GH_HOST` is neither `github.com` nor a `ghe.com` host. Each provider's host variable passes when set, as `GH_HOST`. Your own tokens never enter.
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

## Limits

Seatbelt narrows what a worker reads, writes and connects to. These hold under it:

- **The shared kernel.** The worker runs as your user, on your kernel, and shares its CPU, memory and disk with no quota. A bug in the kernel or in Seatbelt lets it out.
- **The Keychain.** The sandbox denies `~/Library/Keychains`, so a search of your login keychain inside finds nothing. It still reaches the Security services that check TLS certificates. A tool that keeps its login in the Keychain has none inside, so the worker runs on the [configured tokens](#the-keys).
- **Processes it detaches.** A child process stays in the sandbox, under the same rules, and can outlive the worker. `stop` signals the job's process group. A process that left the group keeps running until it ends or you kill it.
- **Localhost and the network.** The network stays open, localhost and your local network included. The worker reaches each server listening there, such as a dev server, a database or an admin page, and any host on the internet.
- **File metadata.** Any path's metadata stays readable. The worker can test whether a path exists and read its size, mode and times, also in a folder it cannot list.
- **`sandbox-exec` is deprecated.** Apple's manual page marks it deprecated. Should a macOS release drop it, `start` refuses the worker with exit 3 instead of running it outside the sandbox.
- **Runs outside the sandbox.** The bench ([bench.mts](../../plugins/cedarloom/bench/bench.mts)) starts its worker CLIs itself. The judge of `cedarloom score` runs its agent CLI on your account, Claude Code with no tools and Codex in its read-only sandbox. The weekly analysis is a worker, sandboxed as any other.
- **Its own usage records.** The worker writes the transcripts in its home. Its task's tokens, CI waits, judge score and exit time come from them, so it can change them. Trust `output.jsonl` in the job folder, which it cannot write: it holds each run's usage as the CLI reported it. Cleanup removes the job folder, so later reports no longer count those sessions.
- **The per-job clone.** Each job's checkout is a clone of its own, not a linked worktree. `git worktree list` in your clone does not show it. Its branches, stashes and commits not pushed live only there, until cleanup salvages or removes them.
- **Its refs are a copy.** At the start the job clone gets a copy of your clone's remote-tracking refs, with the base fetched just before. They do not follow later fetches in your clone: the worker runs `git fetch origin` for newer ones.
- **`git fetch --prune` and gc in your clone.** The job clone borrows your clone's objects, and no ref there holds them for it. Once `git fetch --prune` or a force push drops a branch, its commits can lose their last ref. `git gc` then deletes such objects older than two weeks, and git starts it by itself after a fetch ([git clone --shared](https://git-scm.com/docs/git-clone#Documentation/git-clone.txt---shared)). A job clone kept past that loses the commits it read from there. Salvage or remove a kept job soon.
