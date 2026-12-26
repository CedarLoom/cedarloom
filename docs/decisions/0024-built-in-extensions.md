# 0024: cswap and ponytail ship with CedarLoom, switched on by the user

Amends [0011](0011-extensions.md): CedarLoom's own two app extensions are part of this repository and of every release. Extensions from elsewhere keep the warning, the pinned commit and the approval of 0011.

## Context

cswap and ponytail had a repository each. A catalog file in this one pinned a commit of both, and an install from it still took an `ext add` and an `ext approve`. Each release of an extension needed a second pull request here to move the pin, and a user approved again the code of the project they had already installed.

## Decision

- **One repository, one version.** `extensions/cswap` and `extensions/ponytail` hold the manifests, code and tests. release-please versions them with the plugin, and the build puts them into the plugin.
- **The public contract alone.** They use the manifest and `cedarloom ext run` as any extension does, import no CedarLoom code, and CedarLoom has no code for what they do.
- **Trusted, off by default.** They need no install and no approval. Each runs only while its switch, `features.cswap` or `features.ponytail`, is on. Only the user config sets it: a project, owner or repository config cannot, and the guard refuses an agent session's change of it. A project's `extensions` list may ask for one by its id, which `doctor` and `setup` report.
- **Trusted is not silent.** An action still asks before each run, or runs on a grant the user gave. A grant holds until the extension's own files change.
- **Only the shipped files run.** The build records a digest of each folder. Before each run the folder is read again, and a changed, added or missing file, or a link, runs nothing. One kind of file is passed over by its name: the process files Claude Code keeps in `.in_use/` of an agent plugin's folder while a session has it loaded, which no agent loads.
- **The ids are taken.** No outside extension installs under one. A copy installed before runs no more: the built-in one takes its place with its settings, `doctor` says so and names the command that deletes the copy.
- **No catalog.** Without own entries it had none, so the file, `ext add <id>`, `ext approve --yes` and the app's Approved tab go.

The files came in as copies: cswap at `6e7422e5fc41d12f09255219001cfaed15c5590f` (0.5.0) and ponytail at `6c38bcc1ad3e6c3e77dd6c5c7d30eb74e405c42b` (0.4.0). Their earlier history stays in their own repositories, `cedarloom-cswap` and `cedarloom-ponytail`, which are archived, as the app's does ([0017](0017-app-in-this-repository.md)).

## Consequences

- A change of the extension contract and of both extensions lands in one pull request, tested together.
- A fix of an extension ships with the next CedarLoom release, not on its own.
- A user of an installed copy turns the switch on once after the update; until then its views are off. With `accounts.claude` set to `cswap/cswap`, no Claude worker starts until cswap is on, as its accounts cannot be read.
- The digest detects a changed file. The switch, the grants and the digest are no sandbox: they do not hold back code that runs with the user's rights and can write the plugin's own files or choose the folders CedarLoom reads.

## Rejected options

- **On by default.** An update would run code, and read accounts, that the user never asked for.
- **Keep the approval for own code.** It asks the user to review what the installed plugin already runs, and trains them to confirm.
- **Their code inside CedarLoom's packages.** It would drop the test that the public contract suffices for a real extension.
- **The commits in this repository's history.** `main` takes squash merges only, as 0017 says.
