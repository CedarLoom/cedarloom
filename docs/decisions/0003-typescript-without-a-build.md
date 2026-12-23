# 0003: TypeScript that Node.js runs without a build

Shipping the sources unbuilt is superseded by [0022](0022-one-built-plugin-per-host.md): users install one built plugin per host; the sources stay `.mts` that Node.js runs in development and the tests.

## Context

The plugin's scripts run from an agent's plugin cache: hooks before tool calls and at session start, the watcher, the providers and the skill scripts. An agent installs a plugin as its folder and runs `node` on these files. Users should need nothing beyond Node.js.

Types catch errors that tests miss. A build step would put a generated file between the reviewed source and the file a user runs.

## Decision

Each plugin script is one `.mts` file that Node.js runs directly. Node removes the types when it loads the file ([type stripping](https://nodejs.org/api/typescript.html#type-stripping)). Nothing is built or committed beside the source. The TypeScript check of `.github/scripts/check.mjs` refuses a `.mjs` under `packages/`, `plugins/` or `cli/`.

- In CI, `tsc` type-checks the `.mts` sources of the plugin and the CLI, and Oxlint lints the plugin's `.mts` sources, the CLI and the `.github/scripts/` scripts. The toolchain sits in a private root `package.json` outside every plugin folder.
- Sources use only erasable syntax: no enums, namespaces or parameter properties, and `import type` for type-only imports.
- Imports name the real file, as in `./policy.mts`.
- The CLI is the one build: `cli/build.mts` bundles it with esbuild into `dist/` when the npm package is packed. Node refuses to strip types under a `node_modules` path, where npm installs it, and the workspace packages the CLI imports are not on npm.

The details: [Development](../development.md#checks).

## Consequences

- The file a user runs is the file that was reviewed, and stack traces match the source lines without source maps.
- Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later, is required. Node.js before 22.18.0, or 23.0.0 to 23.5.x, fails each hook with `ERR_UNKNOWN_FILE_EXTENSION`. Node.js 23.6.0 to 24.2.x runs the hooks but prints an extra `ExperimentalWarning` on stderr.
- Each hook call loads the stripper: about 20 to 36 ms more per call.
- A plugin cache on a path that contains `node_modules` makes every hook fail.
- CI runs the plugin tests on the floor version too, since its stripper accepts less syntax.

## Rejected options

- **Plain JavaScript.** It leaves type errors to tests and review.
- **JavaScript with JSDoc types.** It checks types with a longer, weaker syntax and still needs `tsc` in CI.
- **TypeScript with emitted JavaScript committed.** Source and output can drift, and review sees two files for one change.
- **A bundler or a build on install.** Agents run no build when they install a plugin, so users would run a build or a generated file.
- **Another language, such as Go or Rust.** The plugin would ship or build a binary per platform, where one script folder now serves all.
