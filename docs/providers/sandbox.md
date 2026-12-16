# CedarLoom sandbox

A worker in the `srt` sandbox ([The plain provider](session.md#the-plain-provider)) reaches none of your own credentials. Your SSH keys, `~/.config/gh` and Claude login stay out of its reach. It gets narrow credentials of its own, which your user config names. It commits as your git identity, signs with a dedicated bot key and pushes with a repository-scoped token. This page names the backends, the install, the network, the credentials and the [limits](#limits).

## Backends

The user config's `sandbox` picks the backend for every worker. Only one runs today:

| Session provider | Claude Code | Codex | Antigravity |
|---|---|---|---|
| plain | `srt` on macOS and Linux | not yet: srt refuses it, as Codex starts a sandbox of its own; a container backend is planned ([#1442](https://github.com/CedarLoom/cedarloom/issues/1442)) | not yet: srt refuses it, and no backend is planned, as it runs in no container ([#1442](https://github.com/CedarLoom/cedarloom/issues/1442)) |
| terminal | not yet ([#1441](https://github.com/CedarLoom/cedarloom/issues/1441)) | not yet ([#1441](https://github.com/CedarLoom/cedarloom/issues/1441)) | not yet ([#1441](https://github.com/CedarLoom/cedarloom/issues/1441)) |
| orca | not yet, with no issue: Orca starts the agent in its own app | not yet, with no issue | not yet, with no issue |

The loader refuses a `sandbox` other than `"none"` with another session provider than `plain` ([config](../watcher/config.md)).

## Install srt

The `srt` backend runs each worker under srt, Anthropic's sandbox runtime ([`@anthropic-ai/sandbox-runtime`](https://www.npmjs.com/package/@anthropic-ai/sandbox-runtime)). CedarLoom runs one version only, 0.0.83, and you install it yourself, as you do `gh`:

```sh
npm install -g @anthropic-ai/sandbox-runtime@0.0.83
```

It needs Node.js 22.12 or later. On macOS srt runs the worker under Seatbelt. On Linux it runs it under bubblewrap, with a seccomp filter, and needs these tools as well (Debian and Ubuntu package names; other distributions name them their own way):

```sh
sudo apt-get install bubblewrap socat ripgrep openssh-client
```

bubblewrap makes an unprivileged user namespace. Ubuntu 24.04 and later restrict those through AppArmor. The tested step lifts that restriction for the whole machine:

```sh
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

Put it in a file in `/etc/sysctl.d/` to keep it after a restart. The narrower way, an AppArmor profile that grants `userns` to `/usr/bin/bwrap` alone, is untested here.

Before any worktree is made, `start` and `continue` check srt, and each failed check refuses the start with exit 3:

- `srt` is on `PATH`, and its real file is `dist/cli.js` of the installed package;
- that file, its package folder and every `node_modules` folder Node.js would load it from lie outside each folder a worker writes, `/tmp/claude` included;
- `srt --version` prints `0.0.83`;
- on Linux, `bwrap`, `socat` and `rg` are on `PATH` and `/usr/bin/ssh-keygen` is there, or the reason names each missing one and the install line;
- on Linux, the package holds srt's seccomp helper for this processor, x64 or arm64: without it srt would leave unix sockets open;
- on Linux, bubblewrap makes a user namespace. When AppArmor's restriction is on, the reason names the sysctl and the grant; otherwise it gives bubblewrap's output.

Another system refuses: srt runs workers on macOS and Linux only. CedarLoom runs srt as `node <its real cli.js>`, never through its `#!/usr/bin/env node` line. Once the worktree is there, srt runs `/usr/bin/true` with the job's settings. A failure is retried once, then refuses with exit 3 and takes the worktree back.

## Network

By default a worker's network stays open through proxy tunnels, so web search, fetches and package installs keep working. srt 0.0.83 has no open mode: it needs a list of hosts, refuses a list that allows every host, and refuses each host not listed. So CedarLoom runs a small proxy of its own for each job, and srt sends the worker's web traffic there ([providers/sandbox/proxy.mts](../../plugins/cedarloom/providers/sandbox/proxy.mts)). [#1618](https://github.com/CedarLoom/cedarloom/issues/1618) drops it once srt has an open mode.

- The job's `run` process hosts the proxy on the host, on `127.0.0.1` at a free port. It lives through the resume and closes when the worker ends.
- It forwards any public host and logs nothing of the traffic.
- It resolves each host on the host. It refuses one with a loopback, private, CGNAT, link-local or ULA address, cloud metadata at `169.254.169.254` included. It also refuses this machine's own addresses, and the networks they are on up to a /16 in IPv4 or a /48 in IPv6. It then connects to the addresses it checked, the next when one does not answer, so a host with an IPv4 address opens on a network without IPv6. The worker reaches no local service, no host on your network and no name your VPN resolves to an internal address.
- It opens a CONNECT tunnel to a public address on any port, so HTTPS passes, and so does any other TCP protocol a tool sends through the proxy. It answers a plain HTTP request with 501, so a plain HTTP site is out of the worker's reach. With `sandboxDomains` set, srt's own proxy serves the listed hosts over HTTP too.
- TCP traffic that bypasses the HTTP proxy meets srt's own SOCKS proxy, which refuses it. An SSH origin goes over HTTPS, as [Inside the sandbox](#inside-the-sandbox) says. A WebSocket over HTTPS passes in the tunnel.
- While a job runs, any process of yours on this machine can use its proxy. It filters nothing, so that matters only for a tool you hold to a localhost allowlist.

`sandboxDomains` in your user config turns the open network off. The worker then reaches only the hosts it lists, through srt's own proxy, and no CedarLoom proxy runs. Only a missing key means the open network: the loader refuses an empty list, and a list with a `sandbox` other than `"srt"`. Each entry is a host name in lowercase, or srt's `*.` wildcard in front of one, with no scheme, port or path. A list for a worker that builds, reviews and installs packages:

```json
{
  "sandboxDomains": [
    "api.anthropic.com",
    "github.com", "api.github.com", "codeload.github.com", "uploads.github.com", "*.githubusercontent.com",
    "registry.npmjs.org", "pypi.org", "files.pythonhosted.org",
    "ghcr.io", "registry-1.docker.io", "auth.docker.io", "production.cloudflare.docker.com", "quay.io",
    "api.openai.com", "generativelanguage.googleapis.com", "www.googleapis.com"
  ]
}
```

## The keys

These keys of `workers` in the user config, each read only for a worker whose sandbox is not `none`:

| Key | What it gives the worker |
|---|---|
| `workers.claudeToken` | the token its Claude Code runs on, from `claude setup-token` |
| `workers.tokens.<provider>` | the token of a repository or issue provider, by its name in `providers` ([config](../watcher/config.md)); a worker gets the one of each provider its repository uses. `workers.tokens.github` is a fine-grained GitHub token, or a [GitHub App](#a-github-app) the host mints a token from for each job. `gh` and git push with it |
| `workers.signingKey` | the private SSH key it signs commits and tags with, without a passphrase |

Each value names where the secret is, never the secret itself:

- `{ "file": "<absolute path>" }`: a regular file of yours with mode `600` or stricter, of 64 KiB at most. A link is refused, also one a dotfile manager such as stow or chezmoi makes: name the real file. Access control lists on macOS are not checked.
- `{ "command": ["<absolute program>", "<arg>", ...] }`: a program that prints the secret, as `["/usr/bin/security", "find-generic-password", "-s", "<item>", "-w"]` for a Keychain item. It runs as its real file, in your home folder with no shell, no input and only `PATH`, `HOME`, `USER` and `LANG`. Its stderr is dropped, and it may print up to 64 KiB. Its arguments show in the process list: make them references, such as a Keychain item's name, never a secret.
- Each command runs for 10 seconds at most. The credential commands and a GitHub App's token request of one start share 20 seconds. The fetch that follows has its own timeout.

The loader refuses a string, a relative path, an empty command and a program named without its absolute path. Tokens lose the spaces and line breaks around them; the key is used as it is.

Keep each file where no worker reaches it, as in `~/.local/share/cedarloom-secrets/`. A worker runs as you, so mode `600` does not keep it out. The start refuses a file in a folder a sandboxed worker reads or any worker writes: your CedarLoom config folder, the state folder with the job folders, a watched clone, and the toolchain and `gh` folders it reads. It refuses a command whose path or real program lies in a folder a worker writes.

```json
{
  "sandbox": "srt",
  "workers": {
    "claudeToken": { "file": "/Users/me/.local/share/cedarloom-secrets/claude-token" },
    "tokens": { "github": { "file": "/Users/me/.local/share/cedarloom-secrets/github-token" } },
    "signingKey": { "file": "/Users/me/.local/share/cedarloom-secrets/sandbox-signing" }
  }
}
```

`cedarloom config show` prints each key's form with its path or program, in text and with `--json`, never a command's arguments.

### A GitHub App

`workers.tokens.github` can name a GitHub App you own instead of a fine-grained token ([0013](../decisions/0013-github-app-tokens.md)). The host then mints a token for each job. The token covers the job's repository alone and lasts an hour. An origin behind an SSH alias counts only where `ssh -G`, given the origin's user and alias, resolves it to the `gh` host. A `continue` mints for the repository its job started on alone, and refuses once origin names another.

1. [Register a GitHub App](https://github.com/settings/apps/new) on your account or organization. Turn the webhook off. Grant the repository permissions Contents and Pull requests, each read and write, and nothing else.
2. Install the App on the watched repositories only. The App's key mints tokens for every repository it is installed on.
3. Generate a private key on the App's page. Save it in `github-app.pem` in your secrets folder, with mode `600`.
4. Set the App's client ID, which starts with `Iv`, and the key's file:

   ```json
   {
     "workers": {
       "tokens": { "github": { "app": { "client": "Iv23liEXAMPLE", "key": { "file": "/Users/me/.local/share/cedarloom-secrets/github-app.pem" } } } }
     }
   }
   ```

The key follows the rules above for a file or a command. The loader refuses a client ID that does not start with `Iv`, a missing key and any other key. `cedarloom config show` prints `app (client <id>, key file <path>)`, never the key.

At each `start` and `continue` the host signs a short-lived request with the key. It looks up the App's installation on the repository origin names, then asks for a token limited to that repository, with Contents and Pull requests write. The request goes straight to GitHub's API from the host, past any proxy variables. It uses `GH_HOST` for a GitHub Enterprise Server or a GHE.com host.

The job's `run` process renews the token when 15 minutes are left before it expires. It writes the new token to `hosts.yml`, so the next `gh` or git command uses it. A failed renewal adds one line to `worker.log` and is retried every 60 seconds. The worker keeps running, and its pushes fail once the old token expires. While the worker is paused, its `run` process keeps going, so the token is fresh when the worker resumes.

The token asks for no Workflows permission, so a worker cannot change files in `.github/workflows`. The key stays in the memory of the host's `start`, `run` and watcher processes, and never enters the sandbox.

When `workers.tokens.github` configures a GitHub App, the watcher resolves its `<slug>[bot]` login from `GET /app` using the configured client ID and key, refreshes it hourly, and treats pull requests and follow-up issues by that bot as its own workers' work ([Follow-ups and merges](../watcher/follow-ups.md#which-pull-requests)); you do not need to list it in `trustedAuthors`. Owner actions, such as replying to a question, overruling a default or posting watcher control comments, stay restricted to the owner and writers (and plan acceptance or pull request review text requires write access or an explicit `trustedAuthors` entry). If the lookup fails, the watcher trusts no bot login and retries on the next poll. Meanwhile a bot's work waits for the next poll with its labels kept: an issue starts no worker, a done job's issue is not closed, and a job's pull request gets no closing reference and is not merged.

## Set them up

1. **The folder.** Make it private: `mkdir -m 700 -p ~/.local/share/cedarloom-secrets`.
2. **The Claude token.** Run `claude setup-token`. Save the token it prints in `claude-token` in that folder, with mode `600`.
3. **The GitHub token**, `workers.tokens.github`. Make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Give it only the repositories the watcher works on. Grant Contents and Pull requests, each read and write. Save it in `github-token` in that folder, with mode `600`. Or set up [a GitHub App](#a-github-app) instead.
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
- a GitHub App key that is no RSA private key, an origin that names no repository on the `gh` host or an SSH alias of another host, an scp-form origin without `ssh` in an absolute folder of `PATH` or one `ssh -G` cannot resolve, a `continue` whose origin names another repository than its job's, and a token request that fails: an HTTP error, a timeout, or an answer without a token or with an expiry less than 20 minutes ahead;
- no `gh` in an absolute folder of `PATH`;
- no `user.name` or `user.email` in the clone's git config, read without any `GIT_CONFIG_*` variable of the watcher's;
- an http or https origin URL with a user name or password, or any origin URL with a password. A `continue` checks the job's own clone too. An SSH user name, as `git@github.com:`, is fine.

Only your user config is read, with its `repos` entry for the repository's origin: a project config, which a worker can change, cannot fail the start. The tokens stay in memory and in `<job>/gh/hosts.yml` while the worker runs. They never go into `job.json`, an error or a command line, and `worker.log` gets the CLI's stderr with each token replaced. The `run` process starts in the job folder, with a short list of variables and no Node.js options. It reads the tokens on its stdin and hands them to the sandboxed CLI alone. It removes `hosts.yml` when its runs end, and `stop` removes `gh/` after it kills the job, or when it finds the job's runner already ended. A runner killed before its own cleanup, by a reboot or `kill -9`, leaves `hosts.yml` (mode 600) behind until `stop` removes `gh/`, or the cleanup or a `continue` removes the job folder: a fine-grained token stays valid that long, an App's token for at most its hour. A refused start or `continue` removes it with the job folder.

Two steps differ from the spec of [#1438](https://github.com/CedarLoom/cedarloom/issues/1438). OpenSSH refuses a key on a pipe, so the key reaches `ssh-keygen` through a private temp file, deleted before the key is written. And `run` gets the tokens on its stdin, not in its environment.

## Inside the sandbox

- `CLAUDE_CODE_OAUTH_TOKEN` holds the Claude token, and each non-GitHub provider gets its own token variable, as GitLab's into `GITLAB_TOKEN`. No GitHub token is in the environment: `GH_TOKEN` or `GITHUB_TOKEN` would outrank `hosts.yml`. Each provider's host and non-secret companion variables pass when set, as `GH_HOST`, `GITLAB_HOST`, `GITLAB_SUBFOLDER`, `JIRA_URL` and `JIRA_EMAIL`. Your own tokens never enter.
- The GitHub token reaches `gh` through `hosts.yml` in `gh/` in the job folder, under the `GH_HOST` host, lowercased with its port, or `github.com`. Beside it, `config.yml` holds `version: "1"` alone. The host writes both with mode `600` before each run and at each renewal. A worker whose providers name no GitHub gets `config.yml` alone, and the host removes a `hosts.yml` an earlier run left. The worker reads them and cannot write, remove or replace them or their folder. `gh` reads the file at each command, so a renewed token reaches the next one.
- `GIT_CONFIG_GLOBAL` is `/dev/null`: your global git config lies in a folder the sandbox denies.
- `GIT_CONFIG_COUNT` with its `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` set git up. These settings outrank every config file, and nothing is written into the job's git config:
  - an empty `credential.helper`, which drops macOS's keychain helper, then `gh auth git-credential` for `https://github.com`, or the `GH_HOST` host;
  - `url.https://github.com/.insteadOf` for `git@github.com:` and `ssh://git@github.com/`, so an SSH origin fetches and pushes over https;
  - `gpg.format=ssh`, `gpg.ssh.program=/usr/bin/ssh-keygen`, `user.signingkey` at the staged key, `commit.gpgsign=true` and `tag.gpgsign=true`.
- `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` hold your identity, from the clone's `git config user.name` and `user.email`.
- `GH_CONFIG_DIR` points at `gh/` in the job folder, so `gh` and git's helper read the same token. The sandbox reads `gh`'s install folder, which may not be a secret folder of your home.
- The sandbox reads your user config as its one file, `cedarloom.json`, and nothing of your clone's git folder.
- The host writes the job's srt settings to `srt.json` in the job folder before each run, with mode `600`. Reads are denied from `/` down. They are opened for the system folders, the job's own files with `gh/`, the toolchain, Node.js and `gh`. So are the plugins and your user config. On Linux the system folders are `/usr`, `/etc`, `/bin`, `/sbin`, `/lib`, `/lib32` and `/lib64`, the last five links to `/usr` where `/usr` is merged and real folders elsewhere, never `/tmp`, `/var`, `/run` or `/home`. srt's package folder is opened there too, as srt runs its seccomp helper from it inside.
- Your secret folders stay denied: `~/.ssh`, `~/.config/gh`, `~/.config/glab-cli`, `~/.config/tea`, `~/.config/gt`, `~/.config/gitea`, `~/.config/gitea-cli`, `~/.config/forgejo-cli`, `~/.local/share/forgejo-cli`, `~/.azure`, `~/.codex`, `~/.claude`, `~/.gnupg`, `~/.aws`, `~/.kube`, and the container engines' folders and sockets. On macOS so do `~/Library/Keychains`, `~/Library/Application Support/glab-cli`, and the `Application Support` folders for `tea`, `gt`, `gitea`, `gitea-cli`, `forgejo-cli` and `Cyborus.forgejo-cli`. On Linux so do the keyrings in `~/.local/share/keyrings`, `~/.password-store` and `/run/user`.
- Temp files go to `tmp/` in the job folder. srt hands the worker `CLAUDE_CODE_TMPDIR` as its `TMPDIR`. Apple's `mktemp` ignores `TMPDIR`, so a `mktemp` in the job's `bin/` gives it that folder.
- The worker writes in `home/` and `tmp/`, but cannot remove, move or replace either folder. The settings deny writes to `.cedarloom` in each. On macOS srt then pins every folder above a denied path. On Linux bubblewrap mounts both folders, and a mount point cannot be moved or removed.
- srt keeps its own sockets in a folder of its own. On macOS that is `srt/` in the job folder, which the worker cannot reach. On Linux it is `/tmp/cedarloom-srt-<job>`, as a socket path has room for 108 bytes only. The worker reads that folder there but cannot open a socket in it. `cleanup` removes the folder with the job, a `continue` with the old job's, and a refused start or continue with its own.
- The host writes the key once, before the worker runs, to `signing/key` in the job folder, with mode `400`. In `signing/` the sandbox reads that file alone and writes nothing. The key goes with the job folder at cleanup, and with a `continue` that fails. A job that cleanup keeps keeps its key until it goes.

The `none` sandbox reads none of these keys and adds nothing to the worker's environment.

## Risks

- A worker can read its own tokens and key and send them out. It can copy them into its own files, its commits or its result. That is why each token is narrow: the GitHub token reaches only the watched repositories, and the Claude token only Claude. A GitHub App's token reaches the job's repository alone, for an hour.
- A GitHub App's key is not narrow: it mints tokens for every repository the App is installed on. It stays on the host, out of the sandbox. Install the App only on the watched repositories.
- A worker that runs git itself can change its settings, as where it pushes, and use the credentials it holds there.
- The agent's transcripts and the job's `output.jsonl` record what the agent prints, which can be a token.
- The signing key is not narrow. Anyone who holds it can sign commits that GitHub shows as Verified for you, in any repository. Keep it for the sandbox alone, and revoke it at once if it leaks.

## Limits

srt narrows what a worker reads, writes and connects to, through macOS's Seatbelt, or on Linux through bubblewrap and a seccomp filter. These hold under it:

- **The shared kernel.** The worker runs as your user, on your kernel, and shares its CPU, memory and disk with no quota. A bug in the kernel, in Seatbelt, bubblewrap or srt lets it out.
- **srt's beta status.** srt is young, so CedarLoom runs one version only. A new version takes a CedarLoom release.
- **`/tmp/claude`.** srt always lets a sandbox write `/tmp/claude`. Every job shares it, and so do your own sandboxed Claude Code sessions. On Linux srt binds it back whenever it exists, so a worker reads what other srt sessions left there.
- **`trustd`.** On macOS `gh` checks TLS certificates through `trustd`, so the settings set `enableWeakerNetworkIsolation`. That opens a way out through `trustd`. The Linux settings leave it off.
- **What a host carries.** A worker can send data to any host it reaches. Through a CDN it can reach other hosts by domain fronting. Even a strict list with `github.com` and `api.anthropic.com` lets it send data under credentials other than yours.
- **Files srt protects.** In the worktree srt always denies writes to the names it protects, as `.gitmodules`, `.mcp.json`, `.vscode/` and `.claude/agents/` (the full set: `PROTECTED` in [srt.mts](../../plugins/cedarloom/providers/sandbox/srt.mts)), so a worker cannot change them. On Linux srt puts an empty placeholder at each such name that is missing, and a SIGKILL of srt leaves them in the worktree. The job's clone keeps these names out of git, so neither the worker's commits nor salvage take them.
- **The Keychain and keyrings.** On macOS the sandbox denies `~/Library/Keychains`, so a search of your login keychain inside finds nothing. It still reaches the Security services that check TLS certificates. On Linux it denies `~/.local/share/keyrings` and `~/.password-store`, and the seccomp filter blocks the unix socket of a Secret Service. A tool that keeps its login there has none inside, so the worker runs on the [configured tokens](#the-keys).
- **Unix sockets on Linux.** srt's seccomp filter refuses every unix socket inside, so a tool that talks to a local daemon over one, as an SSH agent or a container engine, fails.
- **Hidden folders on Linux.** bubblewrap hides a denied folder under an empty temporary file system. A write there succeeds inside and vanishes when the worker ends; the host's files stay as they were. `/sys` stays readable.
- **Nested sandboxes on Linux.** A worker cannot start bubblewrap, `unshare` or another sandbox inside. Inside a Podman container with SELinux, bubblewrap itself needs `--security-opt label=disable` and `--security-opt unmask=ALL`, or `--privileged`.
- **Processes it detaches.** A child process stays in the sandbox, under the same rules, and can outlive the worker. `stop` signals the job's process group. A process that left the group keeps running until it ends or you kill it.
- **The open network.** Without `sandboxDomains` the worker opens a tunnel to any public host on any port, and reaches no plain HTTP site ([Network](#network)). No local service, host on your network or cloud metadata is reachable.
- **File metadata on macOS.** Any path's metadata stays readable. The worker can test whether a path exists and read its size, mode and times, also in a folder it cannot list. On Linux a hidden path reads as missing.
- **`sandbox-exec` is deprecated.** On macOS srt runs Apple's `sandbox-exec`, which its manual page marks deprecated. Should a macOS release drop it, the probe fails and `start` refuses the worker with exit 3 instead of running it outside the sandbox. On Linux the same holds when a kernel or AppArmor setting takes away unprivileged user namespaces: the start's check refuses.
- **Signals.** srt passes `SIGTERM` on and then exits 0. So `status` reads a stopped worker from its result file and its record, never from srt's exit code.
- **A CLI killed alone.** srt turns the CLI's death by a signal into exit 0 or 1, so the runner sees no signal. A CLI the system kills alone, as for lack of memory, can thus get the one resume ([The plain provider](session.md#the-plain-provider)). `stop` reaches the worker through its process group.
- **Runs outside the sandbox.** The bench ([bench.mts](../../plugins/cedarloom/bench/bench.mts)) starts its worker CLIs itself. The judge of `cedarloom score` runs its agent CLI on your account, Claude Code with no tools and Codex in its read-only sandbox. The weekly analysis is a worker, sandboxed as any other.
- **Its own usage records.** The worker writes the transcripts in its home. Its task's tokens, CI waits, judge score and exit time come from them, so it can change them. Trust `output.jsonl` in the job folder, which it cannot write: it holds each run's usage as the CLI reported it. Cleanup removes the job folder, so later reports no longer count those sessions.
- **The per-job clone.** Each job's checkout is a clone of its own, not a linked worktree. `git worktree list` in your clone does not show it. Its branches, stashes and commits not pushed live only there, until cleanup salvages or removes them.
- **Its disk and start time.** The job clone is a repository of its own, which fetches your clone's remote-tracking refs at its start. It copies every object those refs reach, about one copy of the repository's history. None of your local branches or tags come along. Each job takes that much disk and the time to copy it at its start. In return no `git fetch --prune` or gc in your clone can break it.
- **Its refs are a copy.** At the start the job clone gets a copy of your clone's remote-tracking refs, with the base fetched just before. They do not follow later fetches in your clone: the worker runs `git fetch origin` for newer ones.
