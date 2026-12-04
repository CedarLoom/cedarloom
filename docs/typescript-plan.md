# TypeScript plan for the plugin scripts

The plugin scripts become TypeScript sources that Node.js runs directly: each script is one `.mts` file, Node removes the types when it loads the file ([type stripping](https://nodejs.org/api/typescript.html#type-stripping)), and no emitted JavaScript is built or committed. Users still run `node` and install nothing. `tsc` type-checks every source in CI; an Oxlint step is planned (PR 3 of [Conversion order](#conversion-order)). The conversion pull requests follow this plan; the last one replaces this file with a section in [Development](development.md).

## Decided

- Layout: each plugin script is a `.mts` file that Node.js runs with type stripping. No `.mjs` is committed beside it and nothing is built.
- Runtime floor: Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later; the lowest of these, 22.18.0, gets a CI job on exactly that version (see [Runtime floor](#runtime-floor)).
- Latency: the added load time per hook call (see [Hook latency](#hook-latency)) is accepted.
- Lint: each conversion pull request is lint-clean when it lands; no file waits for a later lint pass.
- Tests: they convert to `.test.mts` after the scripts (see [Tests](#tests)).
- Beyond the plugins: `.github/scripts/` and `site/` come under the same strict rules in a later series after the plugin conversion (see [Later series](#later-series)).

## Scope

Measured on `main` at 51f03cb:

| Plugin | Scripts | Lines | Test files | Test lines |
|---|---|---|---|---|
| cl-orchestration | 26 | 5,172 | 27 | 6,665 |
| cl-workflow | 9 | 2,006 | 9 | 2,086 |
| cl-repo | 3 | 1,033 | 4 | 666 |
| cl-skills | 1 | 27 | 1 | 44 |
| cedarloom | 0 | 0 | 0 | 0 |
| Total | 39 | 8,238 | 41 | 9,461 |

- Converted: the `.mjs` files under `plugins/*/` outside `test/` (39 at 51f03cb), then the test files (see [Tests](#tests)). On `main`, 15 `.mts` files sit under `plugins/*/` outside `test/`, and 32 `.mjs` scripts remain on the unconverted list; `node .github/scripts/typescript-sources.mjs` prints that count.
- Run by `node` from a user's install, as hooks: `cl-workflow/hooks/role-guard/role-guard`, `cl-workflow/hooks/ask/ask`, `cl-workflow/skills/workflow/models` (`--hook`), `cl-orchestration/hooks/dispatch-guard/dispatch-guard`, `cl-skills/hooks/working-rules` (Claude Code and Codex). The skill scripts (`coordinate/*`, `debloat/token-budget`, `maintain/knowledge`, `setup/labels`) run as `node <path>` from skill text. A conversion renames the file, so the hook files, skill links and commands that name it change to `.mts` in the same pull request.
- Not converted: `cl-workflow/workflows/full.js` (written by `generator/generate`) and `cl-workflow/generator/runner.js` (inlined into that workflow script) run in Claude Code's workflow runtime, not in Node. `.github/scripts/` (17 `.mjs` files) and `site/` ship in no plugin and follow in the [later series](#later-series).

## Layout

- Each script is a `.mts` file and nothing else: no `.mjs` beside it, no build step, no generated file in review. What a user runs is the file that was reviewed, so source and runtime cannot drift.
- Imports name the source file (`./policy.mts`), since Node requires the real file extension ([Node.js TypeScript](https://nodejs.org/api/typescript.html)); `allowImportingTsExtensions` with `noEmit` lets `tsc` check them.
- Node ignores `tsconfig.json` and only strips types, so every source must be JavaScript plus erasable types: `erasableSyntaxOnly` refuses enums, namespaces and parameter properties, and `verbatimModuleSyntax` requires `import type` for a type-only import, which stripping removes whole.
- Stripping replaces types with whitespace, so line and column numbers in a stack trace match the source; no source maps.
- The toolchain stays a private root `package.json` with exact `devDependencies` and its `package-lock.json`, for development and CI only. It sits outside every plugin folder, so Claude Code's dependency install, which runs only for a `package.json` with a lockfile at a plugin's root ([Plugin loading](https://code.claude.com/docs/en/plugins/loading#node-js-package-dependencies)), stays off.
- One `tsconfig.json` at the repository root, and the planned `.oxlintrc.json` beside it: a plugin installs as its folder alone and the plugin boundary check refuses a `../` path in any plugin file, so a per-plugin config could not extend a shared base. One program is safe because the boundary check already refuses imports across plugin folders.

## Runtime floor

- Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later, stated in the [README](../README.md#requirements); users should run an LTS release (22 or 24). Type stripping became the default in Node.js 23.6.0 and 22.18.0 ([history](https://nodejs.org/api/typescript.html), [Node.js 23.6.0 release notes](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V23.md), [Node.js 22.18.0 release notes](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V22.md)), so every Node.js 24 release has it on. It prints no experimental warning from 22.18.0 and 24.3.0 on ([nodejs/node#58643](https://github.com/nodejs/node/pull/58643)), and is marked stable from 24.12.0 and 25.2.0. Node.js 22.6.0 to 22.17.x and 23.0.0 to 23.5.x strip only with `--experimental-strip-types`; earlier versions not at all. On 23.6.0 to 24.2.x the first `.mts` a process loads prints a two-line `ExperimentalWarning` on stderr, which breaks the one-line stderr of the coordinate scripts ([Commit and push](../plugins/cl-orchestration/skills/coordinate/commit-and-push.md)), so the floor leaves those versions out. "22.18.0 or later" alone would wrongly admit 23.x and 24.0.0 to 24.2.x.
- On an older Node.js a hook exits 1 at load with `ERR_UNKNOWN_FILE_EXTENSION`. The role guard, the ask hook and the dispatch guard keep `"onFailure": "block"`, so they block the tool call instead of allowing it: the guards stay fail-closed, and every guarded call (Bash, Write, Edit and the other matched tools) is blocked until Node.js is updated. The SessionStart hooks (`working-rules`, `ask`, `models --hook`) have no `onFailure`, so they fail as non-blocking errors and their context is missing from the session. In Codex, `working-rules` fails and its rules are not injected.
- The fail-closed behavior depends on the Claude Code version: Claude Code supports `"onFailure": "block"` from a release before the README minimum of 2.1.330, so every supported setup has it ([Hooks](https://code.claude.com/docs/en/hooks#block-the-action-when-a-hook-fails)). On a Claude Code without it a failing hook is a non-blocking error and the call goes ahead.
- The README states the requirement and the error a user sees below it, for Claude Code and Codex: "Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later; an LTS release (22 or 24) is recommended. On an older Node.js every guarded tool call is blocked with `ERR_UNKNOWN_FILE_EXTENSION`, and the session-start hooks add no context." A troubleshooting line says to run `node --version` in the same environment Claude Code or Codex starts from. A runtime version check is left out: it would need an entry file that is not `.mts`.
- Node refuses to strip a file under a `node_modules` path (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), to discourage publishing npm packages written in TypeScript ([Node.js TypeScript](https://nodejs.org/api/typescript.html#type-stripping-in-dependencies)). Plugins run in place from a host's cache, not from `node_modules`: Claude Code uses `cache/<marketplace>/<plugin>/<version>/` under its plugins root, `~/.claude/plugins` unless `CLAUDE_CODE_PLUGIN_CACHE_DIR` moves it ([Find plugins on disk](https://code.claude.com/docs/en/plugins/loading#find-plugins-on-disk)), and Codex uses `~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/` ([Codex plugins](https://developers.openai.com/codex/plugins/build/)). A plugin cache or `--plugin-dir` checkout on a path that contains `node_modules` makes every hook exit 1; the README says so in one line. The install test only installs the plugins and runs no hook.
- CI runs the plugin tests on Node.js 22.23.4 and on exactly 22.18.0. The floor needs its own job because its stripper differs: Node.js 22.18.0 bundles amaro 1.1.0, while 24.22.2 and 26.13.0 bundle 1.1.11, so syntax a newer stripper accepts can fail to load on the floor. `@types/node` stays on major 22, so a Node API newer than 22 fails the type check.

## Hook latency

Measured on macOS (Apple silicon), 30 runs each, the cl-workflow role guard (1,083 lines with types) on one `Write` hook input, as `node role-guard.mjs` (the emitted file) and as `node role-guard.mts` (the source with `.mts` imports):

| Node.js | `.mjs` median | `.mts` median | Added |
|---|---|---|---|
| 22.18.0 | 31.3 ms | 66.8 ms | 36 ms |
| 24.22.2 | 41.7 ms | 74.0 ms | 32 ms |
| 26.13.0 | 89.9 ms | 110.4 ms | 21 ms |

- An empty file on Node.js 26.13.0 took 75.0 ms as `.mjs` and 96.2 ms as `.mts`: about 21 ms is the fixed cost of loading the stripper, the rest grows with the code loaded.
- No `.mts` run printed anything on stderr. Node.js 22.17.1 refuses the `.mts` file (exit 1, `ERR_UNKNOWN_FILE_EXTENSION`).
- The role guard runs before each `Bash`, `Write` and `Edit` call, so each such call waits about 20 to 36 ms longer, about 18 s over 500 guarded calls. On `Bash` the role guard and the dispatch guard run in parallel ([Hooks](https://code.claude.com/docs/en/hooks)), so the wait is the larger of the two, not the sum. The SessionStart hooks pay it once per session.
- A warm compile cache (`NODE_COMPILE_CACHE`) removes the added time on Node.js 26.13.0 and does not help on 22.18.0. A hook in exec form cannot set it, so the plan does not use it.

## Rejected layouts

| Layout | Why not |
|---|---|
| `.mts` beside a committed, `tsc`-emitted `.mjs` | Every conversion doubles the diff with a reprinted file, needs a drift check, an orphan check, `.gitattributes` lines and a reprint diff to show the reprint changes no behavior, and the file users run is collapsed in review. `rewriteRelativeImportExtensions` would let the sources import `.mts` and `tsc` emit `.mjs` imports, but the doubled diff and the drift check stay. It runs on any Node.js 22 and adds no latency. |
| Sources on `main`, a CI build on release that publishes the built plugins to `stable` | The code users run is built by the release job and never reviewed. `main` and the release tags would not run as checked out, and `stable` would carry build commits that are not on `main`, so the release flow, the validator and the install test would need a second path for the built tree. |
| Bundling (for example esbuild) | The scripts import only Node built-ins and each other, so there is nothing to bundle; it adds a dependency and leaves the same choice between a committed and a built output. |

## Strictness

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "es2024",
    "lib": ["es2024"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "types": ["node"],
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "strict": true,
    "noImplicitAny": true,
    "strictNullChecks": true,
    "strictFunctionTypes": true,
    "strictBindCallApply": true,
    "strictPropertyInitialization": true,
    "strictBuiltinIteratorReturn": true,
    "noImplicitThis": true,
    "useUnknownInCatchVariables": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noPropertyAccessFromIndexSignature": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "skipLibCheck": false
  },
  "include": ["plugins/*/**/*.mts"]
}
```

- `strict` and each flag it sets are spelled out, so a reader sees the full set; the pull request that writes this file confirms with `tsc --showConfig` that TypeScript 7 accepts each one.
- One layer: every plugin script and test runs in Node.js alone, so `lib` is `es2024` with no `dom`, and `types` is `node` only. A script that needs another runtime gets its own config with its own `lib` and `types`.
- `target` and `lib` `es2024`: Node.js 22 runs ES2024, and no script on `main` uses a newer library API (census below).
- `noPropertyAccessFromIndexSignature` turns `process.env.NAME` into `process.env['NAME']` (17 lines on `main`).

`.oxlintrc.json` (planned, PR 3), with `oxlint` 1.95.0 and `oxlint-tsgolint` 7.0.2008 as exact `devDependencies`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["typescript", "unicorn", "oxc", "import", "node"],
  "categories": { "correctness": "error", "suspicious": "error", "perf": "error" },
  "options": { "typeAware": true, "denyWarnings": true, "reportUnusedDisableDirectives": "error" },
  "ignorePatterns": ["**/*.mjs", "**/*.js"],
  "rules": {
    "complexity": ["error", { "max": 10 }],
    "max-depth": ["error", { "max": 3 }],
    "max-lines-per-function": ["error", { "max": 50, "skipBlankLines": true, "skipComments": true }],
    "max-params": ["error", { "max": 4 }],
    "no-nested-ternary": "error",
    "no-else-return": "error",
    "no-lonely-if": "error",
    "no-unneeded-ternary": "error",
    "no-useless-return": "error",
    "no-useless-catch": "error",
    "prefer-const": "error",
    "import/no-cycle": "error",
    "unicorn/prefer-node-protocol": "error",
    "typescript/no-unnecessary-type-assertion": "error",
    "typescript/no-unnecessary-boolean-literal-compare": "error",
    "typescript/no-unnecessary-type-parameters": "error",
    "typescript/no-non-null-assertion": "error",
    "typescript/no-explicit-any": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/no-floating-promises": "error",
    "typescript/triple-slash-reference": ["error", { "types": "never", "lib": "never", "path": "never" }]
  }
}
```

- No suppression file and no per-file override: a finding is fixed in the code. `ignorePatterns` leaves out the files that are not TypeScript yet; a file enters the lint when it becomes `.mts`.
- `import/no-cycle` refuses the import cycle of `approval`, `precheck`, `thread`, `catch-up` and `merge` in `cl-orchestration/skills/coordinate`, so the pull request that converts them breaks the cycle.

## Checks

- CI, job `checks-core`, step "TypeScript check": `npm ci --ignore-scripts --no-audit --no-fund`, `npx --no -- tsc -p .`, `node .github/scripts/typescript-sources.mjs`. Locally the same in the dev container (without `--`, npx reads `-p` as its own `--package`). Planned (PR 3): `npx --no -- oxlint plugins` after `tsc`.
- `typescript-sources.mjs` fails on a tracked `.mjs` under `plugins/*/` outside `test/` that is not on its list of unconverted scripts, on a `.mjs` and `.mts` of the same name side by side, and on a listed path that no longer exists. Each conversion removes the scripts it converts from the list; the last one empties it, so from then on a new `.mjs` script fails.
- `plugin-tests` runs `node --test` on the sources users run, with no install and no build, on Linux and macOS. It also runs on Node.js 22.18.0 exactly, the lowest supported version, besides the current version.
- `plugin-checks` runs `claude plugin validate --strict` and the install test on the plugin folders as they are, `.mts` files included.
- Plugin boundary: its code pattern `[cm]?[jt]s` reads `.mts`, and `import type` counts as an import. Skill lint reads every plugin file once, since no file has an emitted twin. Token budget, skills page, version pins, REUSE (`**` covers `.mts`), forbidden characters: no change. CodeQL already analyzes `javascript-typescript`.
- `.github/dependabot.yml`: the `npm` entry for `/` covers the root toolchain, the planned lint packages included.

## Tests

- In each conversion pull request the tests stay `.mjs` and change only the paths they import and start (`../hooks/role-guard/role-guard.mts`), so they keep checking the files users run, as a user runs them: 28 of the 41 test files start child processes.
- After the scripts, the tests convert to `.test.mts` per plugin under the same `tsconfig.json` and lint, so every file in `plugins/` outside the workflow runtime is type-checked. The first test pull request changes the test selection in `plugin-tests` and in the AGENTS.md command so that it runs every `.test.mjs` and `.test.mts` file of each plugin, works for a plugin with only one of the two, and never passes an unmatched pattern to `node`; the last one selects `*.test.mts` alone.

## Conversion order

Each conversion pull request renames `.mjs` to `.mts`, adds types, makes the files pass the lint, renames every reference and leaves the tests' assertions untouched. The rename and the typing go in one commit and the lint refactor in a second, so review can read the typing apart from the restructuring; a hunk in the typing commit that changes behavior (a guard, a default such as `?? ''`, a `String(v)`) is named in the pull request body, since a guard that threw on an unexpected input and blocked through `"onFailure": "block"` would then allow it. A source imports only converted modules, so a module converts together with, or after, every module it imports.

Census: every script renamed to `.mts` with no types added gives 2,376 errors with the type flags above: 1,337 untyped parameters (TS7006), 213 `unknown` values, mostly caught errors (TS18046), 196 untyped destructured parameters (TS7031), the rest over 30 codes. The lint findings are counted in each pull request.

| PR | Converts | Scripts | Lines | Type errors |
|---|---|---|---|---|
| 1 (merged) | Toolchain, CI step, orphan check; both copies of `hooks/ansi-c-quote` and `hooks/git-program`; cl-workflow `ask/window`, `ask/window-file`, `role-guard` | 7 | 1,353 | 259 |
| 2 (merged) | Layout: the seven emitted `.mjs` files removed; `tsconfig.json` as above; imports, `hooks/claude-code.json`, tests and docs name the `.mts` files; the drift check, the `.gitattributes` lines, the skill-lint sibling skip and the reprint diff removed; `typescript-sources.mjs` rewritten as above; a `plugin-tests` job on Node.js 22.18.0; README requirement Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later, with the error below it and the `node_modules` line | 0 | 0 | 0 |
| 3 | Oxlint: config, packages and CI step; the seven PR 1 sources refactored to the lint | 0 | 1,353 | 0 |
| 4 | CedarLoom/cedarloom#386 rebased, cl-orchestration guard and merge checks: `dispatch-guard/shell-commands`, `dispatch-guard`, `policy`, `merge-checks`, `state` | 5 | 1,492 | 407 |
| 5 | cl-orchestration merge path, the cycle: `approval`, `precheck`, `thread`, `catch-up`, `merge` | 5 | 1,546 | 568 |
| 6 | cl-orchestration remaining coordinate scripts: `worker-settings`, `bot-settings`, `start-checks`, `handoff`, `commit-push`, `delete-branch`, `cleanup`, `approve`, `backlog`, `reconcile`, `red-run`, `risk-facts`, `security`, `spec` | 14 | 2,037 | 594 |
| 7 | cl-workflow remaining: `ask/questions-log`, `ask/ask`, `skills/workflow/models`, `generator/generate` | 4 | 750 | 208 |
| 8 | cl-repo: `debloat/token-budget`, `maintain/knowledge`, `setup/labels` | 3 | 1,033 | 336 |
| 9 | cl-skills: `working-rules`; the unconverted list emptied | 1 | 27 | 4 |
| 10 onward | The tests, one pull request per plugin | 0 | 9,461 | not counted |
| Later series | `.github/scripts/` and `site/` (see [Later series](#later-series)); the last one replaces this file with a section in Development | 17 in `.github/scripts/` | not counted | not counted |

- PR 2 is done when, besides its gates: the plugin tests pass on the `.mts` files, `plugin-checks` passes with the hook files naming `.mts`, and `tsc --showConfig` lists every flag above.
- `plugins/cl-orchestration/test/ansi-c-quote.test.mjs` requires the two `hooks/ansi-c-quote` copies to be the same file, so both copies change together in PR 2 and PR 3.
- PR 4 is CedarLoom/cedarloom#386, the guard conversion started before this layout. It stays open, does not merge before PR 2, and rebases after PR 2 and PR 3: its emitted files and their `.gitattributes` lines go, its imports name `.mts`, and its sources meet the lint.

## Later series

After the plugin tests, the same strict rules cover the TypeScript outside the plugins:
- `.github/scripts/`: the 17 `.mjs` files become `.mts` under the root `tsconfig.json` and `.oxlintrc.json`, with `include` and the lint path widened to them, and the workflows that start them name the `.mts` files.
- `site/`: keeps its own `tsconfig.json` and package, since it builds with its own toolchain and needs `dom`, and takes the same compiler flags and lint rules.
