# 0017: The app in this repository, at one version

Amends [0001](0001-plugin-and-cli-only.md): the optional app lives in `app/` of this repository and releases with the plugin and the CLI at one version. The plugin and the CLI still need no app.

## Context

The app runs the `cedarloom` command and reads about 37 of its commands, most as `--json` documents. It lived in a repository of its own with its own version. A shape change in a document took two pull requests, one per repository, and every CLI feature release needed an app pull request to follow it. Users then ran an app and a CLI of unrelated versions.

The JSON contract ([cli/README.md](../../cli/README.md#json-contract)) stops a released app from refusing a newer CLI whose documents still fit. It does not put a shape change and its app fix in one pull request.

## Decision

- The app's packages live in `app/` and join the repository's pnpm workspace, catalog and lockfile, with the app's 3-day `minimumReleaseAge`.
- One release-please package versions the plugin, the CLI and the app's packages, on the tag `v<x.y.z>`. `release.yml` publishes `@cedarloom/app` to npm with provenance by trusted publishing, in the environment `npm`.
- The boundary holds: the app runs the `cedarloom` command and reads its output, and imports no plugin or CLI code. The plugin and the CLI import nothing of the app.
- The app's CI jobs run only on a change that reaches the app, outside the plugin's jobs. The required check accepts them skipped only then.
- The app came in as one commit. Its history, blame and release tags before the move stay in [CedarLoom/app](https://github.com/CedarLoom/app), which takes no more changes.

## Consequences

- A `--json` change and the app's fix land in one pull request, and the app's tests run against the schemas of `cli/contract/` in the same tree. The contract version stays for readers outside this repository, such as the Orca panel.
- Every app `feat` or `fix` releases the plugin and the CLI too, and moves `stable`.
- A clone of the marketplace carries the app: about 15 MiB more packed.
- The app keeps its own Node.js floor (26, above the plugin's 22.18) and toolchain (Vite, Vitest, Biome, knip, jscpd) inside `app/`.

## Rejected options

- **The separate repository with the contract alone.** A shape change still takes two pull requests, and app and CLI versions still drift.
- **Linked release-please components.** Component tags change the tag `v<x.y.z>` that installed CLIs read for `cedarloom update`.
- **The app's history in this repository.** It takes a merge commit on a `main` that takes squash merges only, and its screenshot baselines grow every clone; CedarLoom/app keeps it.
- **The app importing plugin code.** The watcher's state belongs to the installed plugin's version, which a bundled copy could differ from.
