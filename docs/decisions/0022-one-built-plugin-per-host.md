# 0022: One built plugin per host

## Context

`plugins/cedarloom/` serves Claude Code, Codex, Antigravity and OpenCode at once. A Claude Code install carries Codex's TOML agents, Antigravity's hook file and the OpenCode shim, and shared code branches on the agent. Each host loads what it finds, so one host's files can change another host's install.

[0003](0003-typescript-without-a-build.md) ships the reviewed `.mts` sources as they are, which needs Node.js type stripping on every hook call and keeps every host's files in one folder.

## Decision

- The reviewed source stays `plugins/cedarloom/`, `.mts` that Node.js runs in development and in the tests.
- `pnpm build` (`.github/scripts/build.mjs`) builds what users install: one plugin per host in `plugins/<host>/`, each with the shared code, its own host's manifest, hooks, agents and adapter, and none of another host's.
  - esbuild turns each module into a `.mjs` at the same path, unbundled, since 68 modules find their own files by `import.meta.url`, which bundling would move.
  - Script names in code, skill texts and hook maps name the `.mjs` files; a path from the repository root keeps `.mts`, as it names a checkout of this repository.
  - Each bundle holds its npm packages from the lockfile with their licenses (esbuild legal comments and `THIRD_PARTY_LICENSES.md`), `LICENSE` and a README; source maps stay outside every bundle.
  - The build fails on a bundle that holds another host's file, a source or a map, names a file it lacks, or keeps a `.mts` script name.
- The skills plugin, `plugins/cedarloom-skills/`, is one folder for every host: its manifests and hook files do not collide, and its scripts, which find no files by the modules they import, are bundled with the shared code, so it runs without CedarLoom.
- Only the release builds what users get: the generated ref (`stable`, `plugin-v<x.y.z>`) holds the bundles in place of the source, attested, with a marketplace file per host that names its bundle under the plugin's one name. No source branch holds a build.
- A worker loads its own host's install of the plugin at the watcher's version; `cedarloom setup` and `cedarloom update` install it in every host the user config's `agents` name.

## Consequences

- A host loads only its own files, and a hook call skips type stripping.
- The file a user runs is generated: it is reproducible from the release tag and the lockfile, and the ref's attestation ties it to the release workflow. Stack traces need the source maps, the artifact `plugin-sourcemaps` of the release's workflow run, which expires with the repository's artifact retention.
- Antigravity installs `plugins/antigravity` and OpenCode loads `plugins/opencode` of the ref. An OpenCode clone set to `plugins/cedarloom` stops loading the plugin after its next pull until `opencode.json` names the new folder.
- A CLI older than this change installs Antigravity's plugin from `plugins/cedarloom`, which the new ref lacks: its `cedarloom update` fails there, after Claude Code and Codex have moved and before it updates itself, and that CLI cannot run the built scripts. Such a user updates the CLI with npm first; the release notes say so.
- Running workers on another host needs the plugin installed there; setup and update do it.

## Rejected options

- **One folder for every host.** Each host keeps loading the others' files.
- **One bundle per host with all code bundled.** Modules that find their files by `import.meta.url` break.
- **Built files committed to `main`.** Source and output drift, and review sees two files for one change.
- **Every host's bundle side by side in each install.** Each install again holds the other hosts' code.
