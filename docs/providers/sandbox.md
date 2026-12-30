# CedarLoom sandbox

A worker in the `srt`, `podman` or `docker` sandbox ([The plain provider](session.md#the-plain-provider)) reaches none of your own credentials. Your SSH keys, `~/.config/gh` and Claude login stay out of its reach. It gets narrow credentials of its own, which your user config names. It commits as your git identity, signs with a dedicated bot key and pushes with a repository-scoped token. This page names the backends, the install, the network, the credentials and the [limits](#limits). The `podman` and `docker` backends have [a section of their own](#the-container-sandboxes).

## Which sandbox for my computer

| Your computer | Simplest | For Codex or Antigravity workers too | Stronger |
|---|---|---|---|
| macOS | `srt`, for Claude Code workers | `podman` or `docker` | [a Podman machine of its own](#a-podman-machine-of-its-own-on-a-mac) |
| Linux | `srt`, for Claude Code workers | `podman` or `docker`, each rootless | another container runtime, such as gVisor ([`sandboxRuntime`](#its-runtime), experimental but for `runsc` on Docker) |
| Windows | in WSL2, as on Linux (untested) | the same | the same |

The sandbox is optional. In a container, Codex and Antigravity (experimental) need an API key. OpenCode and Copilot CLI workers run with `none` only.

Run unattended work only on a dedicated machine or VM you can wipe and restore, and give it tokens that reach only the repositories it needs.

## Backends

The user config's `sandbox` picks the backend for every worker:

| Session provider | Claude Code | Codex | Antigravity | OpenCode, Copilot CLI |
|---|---|---|---|---|
| plain | `srt` on macOS and Linux; `podman` or `docker`, in a container of the repository's dev container image | `podman` or `docker`; srt refuses it, as Codex starts a sandbox of its own | `podman` or `docker` (experimental, untested live); srt refuses it, as Antigravity starts a sandbox of its own | none; every sandbox refuses it |
| terminal | `srt` on Linux only ([The terminal provider](session.md#the-terminal-provider)); refused on macOS, where srt's `allowPty`, which an interactive worker needs there, opens every terminal of the user to it | srt refuses it, as Codex starts a sandbox of its own | srt refuses it, as Antigravity starts a sandbox of its own | none; every sandbox refuses it |
| orca | not yet, with no issue: Orca starts the agent in its own app | not yet, with no issue | not yet, with no issue | none |

The loader refuses a `sandbox` other than `"none"` with another session provider than `plain`, but `"srt"` with `terminal` on Linux ([config](../watcher/config.md)).

## Install srt

The `srt` backend runs each worker under srt, Anthropic's sandbox runtime ([`@anthropic-ai/sandbox-runtime`](https://www.npmjs.com/package/@anthropic-ai/sandbox-runtime)). CedarLoom runs one version only, 0.0.84, and you install it yourself, as you do `gh`:

```sh
npm install -g @anthropic-ai/sandbox-runtime@0.0.84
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
- `srt --version` prints `0.0.84`;
- on Linux, `bwrap`, `socat` and `rg` are on `PATH` and `/usr/bin/ssh-keygen` is there, or the reason names each missing one and the install line;
- on Linux, the package holds srt's seccomp helper for this processor, x64 or arm64: without it srt would leave unix sockets open;
- on Linux, bubblewrap makes a user namespace. When AppArmor's restriction is on, the reason names the sysctl and the grant; otherwise it gives bubblewrap's output.

Another system refuses: srt runs workers on macOS and Linux only. CedarLoom runs srt as `node <its real cli.js>`, never through its `#!/usr/bin/env node` line. Once the worktree is there, srt runs `/usr/bin/true` with the job's settings. A failure is retried once, then refuses with exit 3 and takes the worktree back.

## Network

By default a worker's network stays open through proxy tunnels, so web search, fetches and package installs keep working. srt 0.0.84 has no open network (its `default: "allow"` keeps the network closed): it needs a list of hosts, refuses a list that allows every host, and refuses each host not listed. So CedarLoom runs a small proxy of its own for each job, and srt sends the worker's web traffic there ([packages/providers/src/sandbox/proxy.mts](../../packages/providers/src/sandbox/proxy.mts)).

- The job's `run` process hosts the proxy on the host, on `127.0.0.1` at a free port. It lives through the resume and closes when the worker ends.
- It forwards any public host and logs nothing of the traffic.
- It resolves each host on the host. It refuses one with a loopback, private, CGNAT, link-local or ULA address, cloud metadata at `169.254.169.254` included. It also refuses this machine's own addresses, and the networks they are on up to a /16 in IPv4 or a /48 in IPv6. It then connects to the addresses it checked, the next when one does not answer, so a host with an IPv4 address opens on a network without IPv6. The worker reaches no local service, no host on your network and no name your VPN resolves to an internal address.
- It opens a CONNECT tunnel to a public address on any port, so HTTPS passes, and so does any other TCP protocol a tool sends through the proxy. It answers a plain HTTP request with 501, so a plain HTTP site is out of the worker's reach. With `sandboxDomains` set, srt's own proxy serves the listed hosts over HTTP too.
- TCP traffic that bypasses the HTTP proxy meets srt's own SOCKS proxy, which refuses it. A GitHub SSH origin goes over HTTPS, as [Inside the sandbox](#inside-the-sandbox) says. A WebSocket over HTTPS passes in the tunnel.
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
| `workers.codexToken` | the OpenAI API key a Codex worker in a container runs on, billed at API rates; Claude workers do not need it |
| `workers.antigravityToken` | the Gemini API key an Antigravity worker in a container runs on, billed at API rates (experimental, untested live); Claude workers do not need it |
| `workers.tokens.<provider>` | the token of a repository or issue provider, by its name in `providers` ([config](../watcher/config.md)); a worker gets the one of each provider its repository uses, and the watcher itself reads the one its environment lacks ([The watcher's token](index.md#the-watchers-token)). `workers.tokens.github` is a fine-grained GitHub token, or a [GitHub App](#a-github-app) the host mints a token from for each job. `gh` and git push with it. Never name the token of `gh`'s own sign-in there, as a file or through a command: from `gh` 2.108 a new sign-in's token [expires](https://blog.github.com/changelog/2026-12-16-github-cli-expiring-tokens-by-default-for-new-logins-ga/), and a worker holding a copy can lose its access in the middle of its job |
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

`workers.tokens.github` can name a GitHub App you own instead of a fine-grained token ([0014](../decisions/0014-github-app-tokens.md)). The host then mints a token for each job. The token covers the job's repository alone, with Contents and Pull requests write, and lasts an hour. A fine-grained token stays the default.

1. [Register a GitHub App](https://github.com/settings/apps/new) on your account or organization. Turn the webhook off. Grant the repository permissions Contents and Pull requests, each read and write, and nothing else.
2. Install the App on the watched repositories only. Its key mints tokens for every repository it is installed on.
3. Generate a private key on the App's page. Save it in `github-app.pem` in your secrets folder, with mode `600`.
4. Set the App's client ID, which starts with `Iv`, and the key's file:

   ```json
   {
     "workers": {
       "tokens": { "github": { "app": { "client": "Iv23liEXAMPLE", "key": { "file": "/Users/me/.local/share/cedarloom-secrets/github-app.pem" } } } }
     }
   }
   ```

The key follows the rules above for a file or a command. `cedarloom config show` prints the client ID and the key's form, never the key.

At each `start` and `continue` the host signs a short-lived JWT with the key. It looks up the App's installation on the repository origin names, then asks for a token limited to that repository, with Contents and Pull requests write. It uses `GH_HOST` for a GitHub Enterprise Server or a GHE.com host. Only a GitHub origin on that host counts; an SSH origin, an alias included, counts only where `ssh -G`, given the origin's user, host and port, resolves it to that host. A `continue` mints for the repository its job started on alone, and refuses once origin names another.

The job's `run` process on the host keeps the key in memory and renews the token when 15 minutes are left before it expires, through a Node.js process of its own with the proxy variables `start` had (`HTTPS_PROXY`, `NO_PROXY`, `NODE_USE_ENV_PROXY` and the like), which `run`'s own environment and the sandbox leave out. It writes each token to `app/token` in the job folder, with mode `600`, which the worker reads and cannot write. The worker's `gh` is `app/gh` beside it, first on its `PATH` and git's credential helper: it reads the token file into `GH_TOKEN`, or `GH_ENTERPRISE_TOKEN`, at each call and runs the real `gh`, so a renewed token reaches the next command. A failed renewal adds one line to `worker.log` and is retried every 60 seconds; the worker keeps running, and its pushes fail once the old token expires. While the worker is paused, its `run` process keeps going, so the token is fresh when it resumes. `run` removes `app/` when its runs end, and `stop` when it kills the job or finds its runner ended.

The token asks for no Workflows permission, so a worker cannot change files in `.github/workflows`. The key never enters the sandbox, a job file, an argument or a log.

The watcher resolves the App's `<slug>[bot]` login from `GET /app` with the configured client ID and key, refreshes it hourly, and treats pull requests and issues by that bot as its own workers' work ([Follow-ups and merges](../watcher/follow-ups.md#which-pull-requests)): you do not list it in `trustedAuthors`. Owner actions, such as answering a question, overruling a default or posting watcher control comments, stay with the owner and writers; plan acceptance and pull request review text need write access or a `trustedAuthors` entry. `cedarloom triage` and a plan accept run by hand read the same login. A failed lookup keeps the last login read for the same App and key for up to six hours and is retried after five minutes; without one, the watcher trusts no bot login, and a bot's work waits for the next poll with its labels kept: an issue starts no worker, a done job's issue is not closed, and a job's pull request gets no closing reference and is not merged.

### Your approval

A pull request the watcher opens under your login is yours to GitHub, so GitHub cannot tell your approval from an agent's, and takes none from you for it. With `approve` set to `true` beside the App's `client` and `key`, the watcher opens a flow run's pull request as the App instead, and approves it under your login once it may merge it. It is off by default, and without it nothing on this page changes what the watcher does. GitHub alone has it.

What it brings: a branch rule can ask for one approval, and a sandboxed worker, which holds the App's token and never your login, cannot give it to a pull request the App opened.

What it costs:

- You register the App, keep its key on this machine and renew it by hand.
- A pull request you open yourself, also one open when you set the rule, needs the approval of another account.
- A pull request waits one more poll: the watcher approves it, and merges it on a later one.
- GitHub enforces no branch rule in a private repository of a free plan.

What you do by hand:

1. Register and install the App, and save its key, as in steps 1 to 3 of [A GitHub App](#a-github-app). Its installation must cover each watched repository.
2. Set `sandbox` to `srt`, `podman` or `docker` in your user config. A worker without a sandbox has your login, so it could approve its own work.
3. Name yourself in the default branch's `CODEOWNERS`, as `* @you`. The rule asks for a code owner's review; without an owner there, an approval by any account with write access counts, the App's on a pull request it did not open included.
4. Run [`cedarloom setup --rules`](../cli/setup.md) in your own terminal and say yes to the step on your approval, which it offers only where `sandbox` is set. It sets `approve`, then offers the ruleset `CedarLoom: your approval needed`, each after a yes of its own. To set them yourself, run `cedarloom config set workers.tokens.github.app.approve true`, and add a ruleset on the default branch that requires a pull request with one approval and a code owner's review, and dismisses stale approvals when new commits are pushed.
5. Leave the ruleset's bypass list empty: whoever is on it merges without an approval.
6. Run [`cedarloom doctor`](../cli/doctor.md). It names an App it cannot read or that is not installed, rights past the two it needs, a missing rule, workers without a sandbox and a plan without branch rules.

While `approve` is on, the [guard](../plugins/github.md#guard) refuses an approving review by a session. [Your approval](../watcher/follow-ups.md#your-approval) lists what the watcher approves, when it takes an approval back and what it leaves to you. It never changes a rule or your config by itself. To stop it, set `approve` to `false` and delete the ruleset.

## Set them up

1. **The folder.** Make it private: `mkdir -m 700 -p ~/.local/share/cedarloom-secrets`.
2. **The Claude token**, for Claude workers. Run `claude setup-token`. Save the token it prints in `claude-token` in that folder, with mode `600`.
3. **The Codex key**, for Codex workers in a container. Create a [project API key](https://platform.openai.com/api-keys) for workers alone, and save it in `codex-key` in that folder, with mode `600`. Name it as `"codexToken": { "file": "/Users/me/.local/share/cedarloom-secrets/codex-key" }`.
4. **The Gemini key**, for Antigravity workers in a container (experimental, untested live). Create a [Gemini API key](https://aistudio.google.com/apikey) in a Google Cloud project for workers alone, and save it in `gemini-key` in that folder, with mode `600`. Name it as `"antigravityToken": { "file": "/Users/me/.local/share/cedarloom-secrets/gemini-key" }`.
5. **The GitHub token**, `workers.tokens.github`. Make a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). Give it only the repositories the watcher works on. Grant Contents and Pull requests, each read and write. Save it in `github-token` in that folder, with mode `600`. Or set up [a GitHub App](#a-github-app) instead.
6. **The signing key.** Make a key for the sandbox alone, never one of your own:

   ```sh
   ssh-keygen -t ed25519 -N '' -f ~/.local/share/cedarloom-secrets/sandbox-signing -C cedarloom-sandbox
   gh ssh-key add ~/.local/share/cedarloom-secrets/sandbox-signing.pub --type signing
   ```

   Add it on the GitHub account whose email your commits carry, so GitHub shows them as Verified. Make it with `-N ''`: a key with a passphrase is refused. To revoke it, delete it from that account's SSH and GPG keys.

## When a worker starts

`start` and `continue` read the secrets again each time, on the host, before any worktree is made or taken over: its agent's token (`workers.claudeToken`, `workers.codexToken` or `workers.antigravityToken`), the token of the repository's repository and issue providers, which the user config's `providers` sets for it, and the signing key. Each of these refuses the start with exit 3 and a reason that names the key, never a value or a command's output:

- a key that is not set, or a user config the loader refuses;
- a file in a folder a worker reads or writes, or a program in a folder a worker writes;
- a file that is missing, unreadable, a link, a FIFO or no regular file, another user's, readable by others or over 64 KiB;
- a command that fails, runs past its time, prints more than 64 KiB or prints nothing;
- a token that holds a space, a control character or a character outside ASCII;
- a key that `ssh-keygen` cannot read without a passphrase;
- no `gh` in an absolute folder of `PATH`;
- no `user.name` or `user.email` in the clone's git config, read without any `GIT_CONFIG_*` variable of the watcher's;
- for a GitHub App: a key that is no RSA private key, an origin that names no repository on the `gh` host or an SSH destination `ssh -G` resolves to another host, an SSH origin (scp form or `ssh://`) without `ssh` in an absolute folder of `PATH`, one `ssh -G` cannot resolve, or an `ssh://` one whose user, host or port `ssh -G` cannot be given (a password among them), a `continue` whose origin names another repository than its job's, and a token request that fails: an HTTP error, a timeout, or an answer without a token, with an expiry less than 20 minutes ahead, or with other permissions than those asked;
- an http or https origin URL with a user name or password, or any origin URL with a password. A `continue` checks the job's own clone too. An SSH user name, as `git@github.com:`, is fine.

Only your user config is read, with its `repos` entry for the repository's origin: a project config, which a worker can change, cannot fail the start. The values stay in memory, and an App's token in `app/token` while the worker runs. They never go into `job.json`, an error or a command line, and `worker.log` gets the CLI's stderr with each token replaced. The `run` process starts in the job folder, with a short list of variables and no Node.js options. It reads the tokens on its stdin and hands them to the sandboxed CLI alone. The terminal provider's runner differs: it starts in the worktree, in the window's environment without `NODE_OPTIONS`, and reads the tokens from a FIFO in the job folder ([The terminal provider](session.md#the-terminal-provider)).

OpenSSH refuses a key on a pipe, so the key reaches `ssh-keygen` through a private temp file, deleted before the key is written. And `run` gets the tokens on its stdin, not in its environment.

## Inside the sandbox

- `CLAUDE_CODE_OAUTH_TOKEN` holds the Claude token, and each provider's token goes into the variable its CLI reads it from: GitHub's into `GH_TOKEN`, or `GH_ENTERPRISE_TOKEN` when `GH_HOST` is neither `github.com` nor a `ghe.com` host, GitLab's into `GITLAB_TOKEN`, Gitea's into `GITEA_TOKEN`, Forgejo's into `FORGEJO_TOKEN` and Azure DevOps' into `AZURE_DEVOPS_EXT_PAT`. Each provider's host and non-secret companion variables pass when set, as `GH_HOST`, `GITLAB_HOST`, `GITLAB_SUBFOLDER`, `GITEA_HOST`, `FORGEJO_HOST`, `AZURE_DEVOPS_ORG_URL`, `JIRA_URL` and `JIRA_EMAIL`. Your own tokens never enter.
- `GIT_CONFIG_GLOBAL` is `/dev/null`: your global git config lies in a folder the sandbox denies.
- `GIT_CONFIG_COUNT` with its `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>` set git up. These settings outrank every config file, and nothing is written into the job's git config:
  - an empty `credential.helper`, which drops macOS's keychain helper, then one helper for the repository provider's host alone, so git hands the token to that host and to no other (it does not stop a push to a server that needs no token): on GitHub `gh auth git-credential` for `https://github.com`, or the `GH_HOST` host, with the job's `app/gh` for a GitHub App's token; on GitLab, Gitea, Forgejo and Azure DevOps a shell function that answers with the provider's token from the variable it is in (`GITLAB_TOKEN`, `GITEA_TOKEN`, `FORGEJO_TOKEN`, `AZURE_DEVOPS_EXT_PAT`) as the password of the user `oauth2`, for the scheme and host of `GITLAB_HOST`, `GITEA_HOST`, `FORGEJO_HOST` or `AZURE_DEVOPS_ORG_URL` (each provider's default host when unset), so no setting or file holds the token;
  - on GitHub, `url.https://github.com/.insteadOf` for `git@github.com:` and `ssh://git@github.com/`, so a canonical SSH origin fetches and pushes over https; a verified GitHub SSH host alias (as `github-work:owner/repo`) is rewritten to GitHub's HTTPS clone URL in the job clone at `start`. On another host `start` refuses a clone whose origin is no https URL on the provider's host;
  - `gpg.format=ssh`, `gpg.ssh.program=/usr/bin/ssh-keygen`, `user.signingkey` at the staged key, `commit.gpgsign=true` and `tag.gpgsign=true`.
- `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` hold your identity, from the clone's `git config user.name` and `user.email`.
- `GH_CONFIG_DIR` points at `home/.config/gh` in the job folder, made once at the first launch. The sandbox reads `gh`'s install folder, which may not be a secret folder of your home.
- The sandbox reads your user config as its one file, `cedarloom.json`, and nothing of your clone's git folder.
- The host writes the job's srt settings to `srt.json` in the job folder before each run, with mode `600`. Reads are denied from `/` down. They are opened for the system folders, the job's own files, the toolchain, Node.js and `gh`. So are the plugins and your user config, with the rules files it names in its own folder. On Linux the system folders are `/usr`, `/etc`, `/bin`, `/sbin`, `/lib`, `/lib32` and `/lib64`, the last five links to `/usr` where `/usr` is merged and real folders elsewhere, never `/tmp`, `/var`, `/run` or `/home`. srt's package folder is opened there too, as srt runs its seccomp helper from it inside.
- Your secret folders stay denied: `~/.ssh`, `~/.config/gh`, `~/.config/glab-cli`, `~/.config/tea`, `~/.config/gt`, `~/.config/gitea`, `~/.config/gitea-cli`, `~/.config/forgejo-cli`, `~/.local/share/forgejo-cli`, `~/.azure`, `~/.codex`, `~/.claude`, `~/.gnupg`, `~/.aws`, `~/.kube`, and the container engines' folders and sockets. On macOS so do `~/Library/Keychains`, `~/Library/Application Support/glab-cli`, and the `Application Support` folders for `tea`, `gt`, `gitea`, `gitea-cli`, `forgejo-cli` and `Cyborus.forgejo-cli`. On Linux so do the keyrings in `~/.local/share/keyrings`, `~/.password-store` and `/run/user`.
- Temp files go to `tmp/` in the job folder. srt hands the worker `CLAUDE_CODE_TMPDIR` as its `TMPDIR`. Apple's `mktemp` ignores `TMPDIR`, so a `mktemp` in the job's `bin/` gives it that folder.
- The worker writes in `home/` and `tmp/`, but cannot remove, move or replace either folder. The settings deny writes to `.cedarloom` in each. On macOS srt then pins every folder above a denied path. On Linux bubblewrap mounts both folders, and a mount point cannot be moved or removed.
- srt keeps its own sockets in a folder of its own. On macOS that is `srt/` in the job folder, which the worker cannot reach. On Linux it is `/tmp/cedarloom-srt-<job>`, as a socket path has room for 108 bytes only. The worker reads that folder there but cannot open a socket in it. `cleanup` removes the folder with the job, a `continue` with the old job's, and a refused start or continue with its own.
- The host writes the key once, before the worker runs, to `signing/key` in the job folder, with mode `400`. In `signing/` the sandbox reads that file alone and writes nothing. The key goes with the job folder at cleanup, and with a `continue` that fails. A job that cleanup keeps keeps its key until it goes.

The `none` sandbox reads none of these keys and adds nothing to the worker's environment.

## Risks

- A worker can read its own tokens and key and send them out. It can copy them into its own files, its commits or its result. That is why each token is narrow: the GitHub token reaches only the watched repositories, and the Claude token only Claude. A GitHub App's token reaches the job's repository alone, for an hour. The Codex key reaches every API use of its OpenAI project, and the Gemini key every Gemini API use of its Google Cloud project, so give each a project of its own with a spending limit.
- A GitHub App's key is not narrow: it mints tokens for every repository the App is installed on. It stays on the host, out of the sandbox. Install the App only on the watched repositories.
- A worker that runs git itself can change its settings, as where it pushes, and use the credentials it holds there.
- The agent's transcripts and the job's `output.jsonl` record what the agent prints, which can be a token. A Claude Code or Codex worker's `output.jsonl` also holds the output of every command it runs, as `env`, which prints its key and tokens. Another agent's may too.
- The signing key is not narrow. Anyone who holds it can sign commits that GitHub shows as Verified for you, in any repository. Keep it for the sandbox alone, and revoke it at once if it leaks.

## Limits

srt narrows what a worker reads, writes and connects to, through macOS's Seatbelt, or on Linux through bubblewrap and a seccomp filter. These hold under it:

- **The shared kernel.** The worker runs as your user, on your kernel, and shares its CPU, memory and disk with no quota. A bug in the kernel, in Seatbelt, bubblewrap or srt lets it out.
- **srt's beta status.** srt is young, so CedarLoom runs one version only. A new version takes a CedarLoom release.
- **`/tmp/claude`.** srt always lets a sandbox write `/tmp/claude`. Every job shares it, and so do your own sandboxed Claude Code sessions. On Linux srt binds it back whenever it exists, so a worker reads what other srt sessions left there.
- **`trustd`.** On macOS `gh` checks TLS certificates through `trustd`, so the settings set `enableWeakerNetworkIsolation`. That opens a way out through `trustd`. The Linux settings leave it off.
- **What a host carries.** A worker can send data to any host it reaches. Through a CDN it can reach other hosts by domain fronting. Even a strict list with `github.com` and `api.anthropic.com` lets it send data under credentials other than yours.
- **Files srt protects.** In the worktree srt always denies writes to the names it protects, as `.gitmodules`, `.mcp.json`, `.vscode/` and `.claude/agents/` (the full set: `PROTECTED` in [srt.mts](../../packages/providers/src/sandbox/srt.mts)), so a worker cannot change them. On Linux srt puts an empty placeholder at each such name that is missing, and a SIGKILL of srt leaves them in the worktree. The job's clone keeps these names out of git, so neither the worker's commits nor salvage take them.
- **The Keychain and keyrings.** On macOS the sandbox denies `~/Library/Keychains`, so a search of your login keychain inside finds nothing. It still reaches the Security services that check TLS certificates. On Linux it denies `~/.local/share/keyrings` and `~/.password-store`, and the seccomp filter blocks the unix socket of a Secret Service. A tool that keeps its login there has none inside, so the worker runs on the [configured tokens](#the-keys).
- **Unix sockets on Linux.** srt's seccomp filter refuses every unix socket inside, so a tool that talks to a local daemon over one, as an SSH agent or a container engine, fails.
- **Hidden folders on Linux.** bubblewrap hides a denied folder under an empty temporary file system. A write there succeeds inside and vanishes when the worker ends; the host's files stay as they were. `/sys` stays readable.
- **Nested sandboxes on Linux.** A worker cannot start bubblewrap, `unshare` or another sandbox inside. Inside a Podman container with SELinux, bubblewrap itself needs `--security-opt label=disable` and `--security-opt unmask=ALL`, or `--privileged`.
- **Processes it detaches.** A child process stays in the sandbox, under the same rules, and ends with the CLI's run, also one that left the job's process group. On Linux bubblewrap runs the worker in a PID namespace, whose processes the kernel ends with its first one. macOS has no such namespace. There CedarLoom asks the kernel, through `osascript` and libSystem's `sandbox_check`, which of your processes are in the job's sandbox, and kills those until none is left ([seatbelt.mts](../../packages/providers/src/sandbox/seatbelt.mts)). The runner does so after each run of the CLI. `status` before it reports an end, `stop`, `cleanup` and `continue` do so again, on both platforms after a SIGKILL to what a killed runner left in the job's process group. `sandbox_check` is no documented API: `start` tries it and refuses the worker with exit 3 where it does not answer. Where a process may still run after 5 seconds, the call fails with exit 4 instead of reporting the end, and the watcher tries again at its next poll.
- **The open network.** Without `sandboxDomains` the worker opens a tunnel to any public host on any port, and reaches no plain HTTP site ([Network](#network)). No local service, host on your network or cloud metadata is reachable.
- **File metadata on macOS.** Any path's metadata stays readable. The worker can test whether a path exists and read its size, mode and times, also in a folder it cannot list. On Linux a hidden path reads as missing.
- **`sandbox-exec` is deprecated.** On macOS srt runs Apple's `sandbox-exec`, which its manual page marks deprecated. Should a macOS release drop it, the probe fails and `start` refuses the worker with exit 3 instead of running it outside the sandbox. On Linux the same holds when a kernel or AppArmor setting takes away unprivileged user namespaces: the start's check refuses.
- **Signals.** srt passes `SIGTERM` on and then exits 0. So `status` reads a stopped worker from its result file and its record, never from srt's exit code.
- **A CLI killed alone.** srt turns the CLI's death by a signal into exit 0 or 1, so the runner sees no signal. A CLI the system kills alone, as for lack of memory, can thus get the one resume ([The plain provider](session.md#the-plain-provider)). `stop` reaches the worker through its process group.
- **Runs outside the sandbox.** The bench ([bench.mts](../../packages/bench/src/bench.mts)) starts its worker CLIs itself. The judge of `cedarloom score` runs its agent CLI on your account, Claude Code with no tools and Codex in its read-only sandbox. The weekly analysis is a worker, sandboxed as any other.
- **Its own usage records.** The worker writes the transcripts in its home. Its task's tokens, CI waits, judge score and exit time come from them, so it can change them. Trust `output.jsonl` in the job folder, which it cannot write: it holds each run's usage as the CLI reported it. Cleanup removes the job folder, so later reports no longer count those sessions.
- **The per-job clone.** Each job's checkout is a clone of its own, not a linked worktree. `git worktree list` in your clone does not show it. Its branches, stashes and commits not pushed live only there, until cleanup salvages or removes them.
- **Its disk and start time.** The job clone is a repository of its own, which fetches your clone's remote-tracking refs at its start. It copies every object those refs reach, about one copy of the repository's history. None of your local branches or tags come along. Each job takes that much disk and the time to copy it at its start. In return no `git fetch --prune` or gc in your clone can break it.
- **Its refs are a copy.** At the start the job clone gets a copy of your clone's remote-tracking refs, with the base fetched just before. They do not follow later fetches in your clone: the worker runs `git fetch origin` for newer ones.

## The container sandboxes

With `"sandbox": "podman"` or `"docker"` a Claude Code, Codex or Antigravity (experimental, untested live) worker runs in a container of the repository's [shared dev container image](session.md#shared-dev-container-image), on that engine. It uses [the keys](#the-keys) the srt backend uses, a Codex worker `workers.codexToken` and an Antigravity worker `workers.antigravityToken` in place of `workers.claudeToken`, and is refused for the same reasons ([When a worker starts](#when-a-worker-starts)). An OpenCode or Copilot CLI worker, with no key of its own here, is refused. Its worktree is a clone of its own, as under srt.

A Codex worker signs in with an OpenAI API key, which OpenAI bills per use at API rates, not with your ChatGPT login: parallel workers on one login file would break each other's sign-in and yours. Create a key for workers alone in the OpenAI platform and keep it as [Set them up](#set-them-up) says.

An Antigravity worker in a container is experimental and untested live. It signs in with a Gemini API key, which Google bills per use at API rates, not with your Google sign-in, for the same reason. CedarLoom starts it with the session setting `modelProvider` `"gemini"`, which reads the key from `GEMINI_API_KEY` and is never saved. While `workers.antigravityToken` is configured, `cedarloom config show` and `cedarloom doctor` mark it `(experimental)`, `cedarloom setup` warns about it, and the watcher logs one `warn` line per watcher start when it starts a container Antigravity worker.

### Install

Install the engine and start it: Podman (on macOS, `podman machine init` and `podman machine start`) or Docker. Install the dev container CLI too, as for any worker with a dev container. The repository's default branch must hold a dev container config, `.devcontainer/devcontainer.json` or `.devcontainer.json`, and your clone must name that branch in `origin/HEAD` (`git remote set-head origin --auto`). Its image must hold `git` and `ssh-keygen` (Debian's `openssh-client`) and glibc, as a Debian or Ubuntu base does. A Codex worker also needs Codex on this host with the CedarLoom plugin's hooks on, which every Codex worker's start checks, though the container runs its own pinned Codex. An Antigravity worker likewise needs `agy` on this host, which names the CLI the container runs.

Before any worktree is made, `start` and `continue` check that the engine, `podman` or `docker`, is on `PATH`, outside each folder a worker writes, and that its `info` answers within 10 seconds and knows the [runtime](#its-runtime) `sandboxRuntime` names; and that `devcontainer` and `tar` are on `PATH`. Each failed check refuses the start with exit 3. No probe runs: the image can take minutes to build, so the container starts in the worker's own run.

### A Podman machine of its own on a Mac

Podman's default machine on a Mac can read and write your whole home folder, so a worker that breaks out of its container reaches your SSH keys and logins. A second machine that mounts only the workers' folders closes that. It is the stronger option, not the default. A trial on Podman 6.2.1 (libkrun) passed the container test for Claude Code, Codex and Antigravity.

Create it once, under a name of its own, as `cedarloom`. 20 GB of disk is enough to start:

```sh
mkdir -p ~/.local/state/cedarloom ~/.claude/plugins/cache/cedarloom ~/.config/cedarloom
podman machine init --disk-size 20 \
  --volume "$HOME/.local/state/cedarloom:$HOME/.local/state/cedarloom" \
  --volume "$HOME/.claude/plugins/cache/cedarloom:$HOME/.claude/plugins/cache/cedarloom" \
  --volume "$HOME/.config/cedarloom:$HOME/.config/cedarloom" \
  cedarloom
```

The container can mount nothing outside these folders. A worker that needs something elsewhere, such as another plugin, needs a `--volume` for it at `init`, which widens what a breakout reaches.

Only one machine runs at a time, so your other Podman projects stop while this one runs. Switch over:

```sh
podman machine stop
podman machine start cedarloom
podman system connection default cedarloom
```

And back:

```sh
podman machine stop cedarloom
podman machine start
podman system connection default podman-machine-default
```

Its limits:

- A breakout still reaches those three folders and can write there.
- `:ro` on a `--volume` did not stop writes in the trial, so do not rely on it.
- The container test ([container-engine.test.mts](../../packages/providers/test/container-engine.test.mts)) needs `TMPDIR` inside a mounted folder. It also mounts the checkout's `plugins/cedarloom`, so run it from a checkout inside one.

### When the container starts

The job's first run of the CLI starts its container. A failure here ends the run, with the reason in `worker.log`.

1. The config comes from the default branch: the commit `origin/HEAD` names in your clone, which no worker writes. Its folder is exported into the job folder, which no container mounts, and the container is built from there. The branch's own config, Dockerfile and features do not count, nor do the refs of the job's clone. The build context is the config's folder alone: a Dockerfile that copies files from outside it does not build, and a `.devcontainer.json` at the top must name an `image`. A build context the config gives as `${localWorkspaceFolder}` is the worker's worktree. A config with an `initializeCommand` or Compose is refused, as either would read or run files on this host.
2. `devcontainer.mts up` builds or reuses your clone's shared image and starts a container of the worktree, after removing each one a former job left. The dev container CLI and the engine get the engine's variables alone, so the config's `${localEnv:...}` reads none of your tokens.
3. The worktree is mounted at the path the worker is given, from its real folder. So are the job's `home/` and `tmp/`, which the worker writes, and these files, read-only: the staged signing key, the brief and your user config with the rules files it names in its own folder (the organization's `rules.extra` and each `repos` section's local one); for Claude Code the job's `settings.json` and the plugins; for Codex the CedarLoom plugin at `home/.codex/plugins/cache/cedarloom/cedarloom/local` and a `config.toml` beside it that turns the plugin on; for Antigravity the CedarLoom plugin at `home/.gemini/config/plugins/cedarloom`.
4. CedarLoom installs the pinned Linux builds the worker needs into the engine's `cedarloom-tools` volume, unless it holds them: Claude Code, Codex (its static musl build) or Antigravity, gh and Node.js, for x86_64 or aarch64. It downloads each archive on the host, checks it against the SHA-256, or for Antigravity the SHA-512 of its install manifest, pinned with its version in [container.mts](../../packages/providers/src/sandbox/container.mts) and copies it into the volume. The container mounts the volume read-only, and no mount lets the engine fill it from an image.
5. The runner keeps the container's id in `container.json` in the job folder. The one resume runs in that container, never in one a changed config would start.

`stop` stops the container after the job's process group; `pause` and `resume` pause and unpause it. The run stops it when the CLI's last run ends. `cleanup` removes it with the job, as it does any container of the job's worktree.

### Inside the container

- The CLI runs as the config's `remoteUser`, in the worktree, with the pinned tools first on `PATH`, after the job's `app/` for a GitHub App's token, which is mounted read-only.
- Its tokens reach it as the srt backend hands them over ([Inside the sandbox](#inside-the-sandbox)), through the engine's `exec --env NAME`: the value comes from the runner's environment and never stands in an argument.
- A Codex worker's key reaches it as `CODEX_API_KEY`, and an Antigravity worker's as `GEMINI_API_KEY`, in place of `CLAUDE_CODE_OAUTH_TOKEN`.
- git signs with the image's `ssh-keygen`, and asks the pinned `gh` for the token. `HOME`, `CLAUDE_CONFIG_DIR` or `CODEX_HOME`, `GH_CONFIG_DIR` and `TMPDIR` point into the job folder, as under srt.
- Codex runs with `--dangerously-bypass-approvals-and-sandbox`, under `workerPermissionMode` `auto` too, as its own sandbox does not start in a container. It runs the CedarLoom hooks as under `none`, from the mounted plugin.
- Antigravity runs with `--dangerously-skip-permissions`, under `workerPermissionMode` `auto` too: its auto mode needs its own terminal sandbox, which a container does not offer. `AGY_CLI_DISABLE_AUTO_UPDATE` keeps it at its pin. It runs the CedarLoom hooks from the mounted plugin.
- The worker cannot write the brief or the tools volume.

### A real Antigravity run

Container-sandboxed Antigravity workers are experimental and untested live. A live run reached Gemini and kept the key private, but the full headless run to a commit was never confirmed because it needs a billed Gemini API key (the free tier allows no requests for the model it uses).

For anyone with a billed key, an opt-in real-engine test in [container-engine.test.mts](../../packages/providers/test/container-engine.test.mts) runs a headless Antigravity worker on a real Gemini API key:

- `container antigravity headless run` runs the job's runner as `start` hands it the job, without the start's probe, with the key as the worker's token, on a brief that has the worker commit one file. It passes when the CLI exits 0 and the commit is on the worker's branch.
- In the container `XDG_CONFIG_HOME` is your user config folder, of which only CedarLoom's config files are mounted, read-only. The same test fails when the CLI changed anything else under that folder, by the engine's diff of the stopped container: a pass shows that the pinned CLI writes nothing there.
- `container antigravity key stays private` then checks, whatever the CLI's exit once its container started, that the key is in no file of the job folder, whose `worker.log` and `output.jsonl` hold the run's log lines, nor in the worktree or any of its git objects. No failure message shows the key.

Both tests skip without `CEDARLOOM_ENGINE_TEST`, which names the engine, or without the key in `CEDARLOOM_TEST_GEMINI_KEY`. Run them with the key of [Set them up](#set-them-up), step 4, read from its file so it stays out of your shell history. Set both on the command, never export them: under `CEDARLOOM_ENGINE_TEST` the test env leaves the engines and your config, data and temp folders as they are, which the other tests need isolated.

```sh
CEDARLOOM_ENGINE_TEST=podman CEDARLOOM_TEST_GEMINI_KEY="$(cat ~/.local/share/cedarloom-secrets/gemini-key)" \
  node --import ./.github/scripts/plugin-test-env.mjs --test --test-name-pattern 'container antigravity' packages/providers/test/container-engine.test.mts
```

### Its network

The container joins the engine's own network, which is open: no CedarLoom proxy runs, and `sandboxDomains` does not apply. `sandboxNetwork` in your user config names another network, as `"none"`, which cuts the worker off; it replaces any network the config's `runArgs` names. The loader refuses the key with a sandbox that runs no container.

### Its runtime

`sandboxRuntime` in your user config names the OCI runtime the worker's container runs under, such as gVisor's `runsc`, whose own kernel stands between the worker and the engine's. Unset, it is the engine's default. The name is one the engine's config knows, never a path, and it replaces a `--runtime` or `--runtime-flag` in the config's `runArgs`. The loader refuses the key with a sandbox that runs no container. It is supported as `runsc`, gVisor, on Docker, and [experimental](https://cedarloom.github.io/cedarloom/experimental) otherwise: `cedarloom config show` and `cedarloom doctor` then mark it `(experimental)`.

```json
{
  "sandbox": "docker",
  "sandboxRuntime": "runsc"
}
```

A worker never falls back to another runtime:

- `start` and `continue` ask the engine for the runtime before any worktree is made, and refuse with exit 3 when it does not know it. Podman's remote client, the only one on macOS, cannot choose a runtime, so the start refuses there.
- Before the worker's CLI starts, the runner asks the engine what the container runs under. A container under another runtime is removed, and the run fails.
- A runtime that cannot run `exec`, as `krun`, fails the run before the CLI starts: every worker is started that way.

To set up gVisor on Docker, on Linux, [install it](https://gvisor.dev/docs/user_guide/install/), then `sudo runsc install` and `sudo systemctl reload docker` add it to Docker as `runsc`.

Podman finds `runsc` in the usual program folders. Rootless Podman cannot give gVisor the control groups it asks for, so it needs `--ignore-cgroups`, through a script that `containers.conf` names as the runtime:

```sh
#!/bin/sh
exec /usr/local/bin/runsc --ignore-cgroups "$@"
```

```toml
[engine.runtimes]
runsc = ["/usr/local/bin/runsc-rootless"]
```

On a host with SELinux the dev container config also needs `"runArgs": ["--security-opt=label=disable"]`, as gVisor takes no SELinux labels.

That adds one layer and takes others away. With `--ignore-cgroups` no memory, CPU or process limit holds the container, and no device rule. Without its label SELinux no longer keeps the container from your files. Rootful Docker keeps its limits.

Its limits:

- The shared image is still built, and its package cache volume prepared, under the engine's default runtime. Both run what the default branch's config names, never the worker.
- gVisor holds what goes through the kernel. The network, the mounts and the config's reach below stay as they are.
- gVisor does not implement all of Linux ([compatibility](https://gvisor.dev/docs/user_guide/compatibility/)).
- Work that starts many processes is slower. On a CI runner the container engine test took about 31 seconds with and without gVisor, but starting 500 short processes took 1.4 seconds under it and 0.3 without.

CI runs the container engine test under gVisor on Docker. Rootless Podman under gVisor, set up as above, and Kata Containers 4.5.0 on Docker, on a Linux machine with `/dev/kvm`, each passed that test once.

### Its limits

- **The open network.** On the engine's own network the worker reaches your local network, services on this host that listen on its addresses, and cloud metadata at `169.254.169.254`.
- **The config's reach.** The container gets what the default branch's dev container config gives it: its mounts, `runArgs`, `privileged` and features. A config that mounts the engine's socket or a folder of yours hands it to the worker.
- **The shared kernel.** A container shares the kernel of the engine's VM on macOS or of this Linux host. A bug in it or in the engine lets the worker out. [Another runtime](#its-runtime) puts a kernel of its own before it.
- **Shared caches.** The sandboxed jobs of a repository share a package cache volume of their own, apart from the one your dev containers and unsandboxed workers use, and every job shares the tools volume, which no worker writes. A worker can leave files in the package cache that a later sandboxed job of that repository reads.
- **A rootful engine.** Under an engine that runs as root on Linux, such as Docker Engine as installed by default or Podman run as root, root in the container is root on this host. A worker with root in its container, or with `sudo` in the image, can leave root-owned or setuid files in the worktree and the job folder, and cleanup may not remove them. Use rootless Podman or rootless Docker there.
- **The container user.** The container's user must write the worktree and the job's `home/` and `tmp/`, and read the staged key, as for any worker in a dev container. On Linux a rootless engine maps your user to the container's root; the config's `runArgs` or `updateRemoteUserUID` map it to another user.
- **Codex without its own sandbox.** In the container Codex runs every command without asking and without its own sandbox. The container, its network and the config's reach are all that hold it.
- **Antigravity without its own sandbox.** In the container Antigravity runs every tool without asking. The container, its network and the config's reach are all that hold it.
- **A refused Codex key.** When OpenAI refuses the key, Codex prints its first 8 and last 4 characters, masked between, in the job's `output.jsonl`.
- **No probe.** A container that does not start fails the worker's run, not its start.
- **Old tools.** A CedarLoom release with new pins installs them beside the old ones, which stay in the volume until you remove it: `podman volume rm cedarloom-tools`, or the same with `docker`.
