# TypeScript plan for the plugin scripts

The plugin scripts move from hand-written `.mjs` files to TypeScript sources that `tsc` compiles to committed `.mjs` files. Users still run plain JavaScript with `node` and install nothing. The conversion pull requests follow this plan; the last one replaces this file with a section in [Development](development.md).

## Scope

Measured on `main` at 51f03cb:

| Plugin | Scripts | Lines | Test files | Test lines |
|---|---|---|---|---|
| cl-orchestration | 26 | 5,172 | 27 | 6,665 |
| cl-workflow | 9 | 2,006 | 9 | 2,086 |
| cl-repo | 3 | 1,033 | 4 | 666 |
| cl-skills | 1 | 27 | 1 | 44 |
| cedarloom | 0 | 0 | 0 | 0 |
| Total | 37 | 8,238 | 41 | 9,461 |

- Converted: the 37 `.mjs` files under `plugins/*/` outside `test/`.
- Run by `node` from a user's install, as hooks: `cl-workflow/hooks/role-guard/role-guard.mjs`, `cl-workflow/hooks/ask/ask.mjs`, `cl-workflow/skills/workflow/models.mjs` (`--hook`), `cl-orchestration/hooks/dispatch-guard/dispatch-guard.mjs`, `cl-skills/hooks/working-rules.mjs` (Claude Code and Codex). The skill scripts (`coordinate/*.mjs`, `debloat/token-budget.mjs`, `maintain/knowledge.mjs`, `setup/labels.mjs`) run as `node <path>` from skill text. Every path stays: hook files, skill links and commands keep naming the `.mjs` file.
- Not converted:
  - The tests in `plugins/*/test/` stay `.mjs` and unchanged, so they check the files users run.
  - `cl-workflow/workflows/full.js` (written by `generator/generate.mjs`) and `cl-workflow/generator/runner.js` (inlined into that workflow script) run in Claude Code's workflow runtime, not in Node.
  - `.github/scripts/` is repository tooling that no plugin ships.

## Layout

- One `tsconfig.json` at the repository root. A per-plugin config cannot extend a shared base: a plugin installs as its folder alone and the plugin boundary check refuses a `../` path in any plugin file, so four configs would each repeat the flag set. One program is safe because the boundary check already refuses imports across plugin folders.
- Each source is a `.mts` file beside its emitted `.mjs` file. `tsc` emits `.mjs` only from `.mts`; a `.ts` source would emit `.js`. Imports name the emitted file (`./policy.mjs`), as `nodenext` resolution expects.
- The toolchain is a private root `package.json` with exact `devDependencies` `typescript` (7.0.x) and `@types/node` (22.x), plus its `package-lock.json`. Only development and CI run `npm ci`; the plugins still install nothing.

```json
{
  "compilerOptions": {
    "target": "es2024",
    "lib": ["es2024"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "types": ["node"],
    "strict": true,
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
    "noEmitOnError": true,
    "newLine": "lf",
    "sourceMap": false,
    "declaration": false
  },
  "include": ["plugins/*/**/*.mts"]
}
```

- `target` and `lib` `es2024`: Node.js 22 runs ES2024, so `tsc` only removes types and rewrites no syntax. No script on `main` uses a newer library API (census below).
- `@types/node` stays on major 22, the runtime floor: a Node API newer than 22 fails the type check.
- `noPropertyAccessFromIndexSignature` turns `process.env.NAME` into `process.env['NAME']` (17 lines on `main`).
- `noUnusedLocals` and `noUnusedParameters` report nothing on `main` (census) and catch code a change leaves unused.
- `erasableSyntaxOnly` refuses enums, namespaces and parameter properties, so every source is JavaScript plus types.

## Build and drift check

- Build: `npx --no tsc -p .` in the dev container after `npm ci`. It type-checks and emits each `.mjs` beside its `.mts`. With `noEmitOnError`, a type error writes nothing and exits non-zero, so this one run is both the type check and the build; no separate `tsc --noEmit` step.
- Drift check: CI runs the build, then fails when `git status --porcelain --untracked-files=all -- plugins` prints anything. That catches a source edited without a rebuild, a hand-edited `.mjs`, and a new source whose `.mjs` was never committed (the pattern of `skills-doc.mjs --check`).
- Orphans: `tsc` does not see a `.mjs` whose source was deleted. From the last conversion pull request on, the check also fails on a tracked `.mjs` under `plugins/*/` outside `test/` without a sibling `.mts`; before that, unconverted scripts are expected.
- The output is deterministic: two builds of the spike gave byte-identical files.
- `tsc` reprints the code rather than copying it: 4-space indentation, blank lines dropped, a one-line `if (x) return y;` split over two lines, comments kept. The first conversion of a file therefore rewrites every line of its `.mjs`; review reads the `.mts`. A `.gitattributes` entry marks `plugins/**/*.mjs` as `linguist-generated` (and `plugins/*/test/*.mjs` as not), so GitHub collapses emitted files in a pull request.

## Source maps

None. Hooks and skill commands run plain `node <file>`, and Node applies source maps only with `--enable-source-maps` ([Node.js CLI](https://nodejs.org/api/cli.html#--enable-source-maps)), so a map would ship and never be read. The emitted file is readable JavaScript with the source's comments.

## Tests

The tests stay as they are and run as today, with `node --test` on the emitted files: they import `../skills/.../*.mjs`, and 28 of the 41 test files start child processes, among them the scripts as a user runs them. They are outside `include` and are not type-checked. The `plugin-tests` job needs no install and no build: it runs the committed files, which the drift check holds equal to the sources.

## Repository checks

- Plugin boundary: no change. Its code pattern `[cm]?[jt]s` reads `.mts`, `import type` counts as an import, and a source and its emitted file name the same specifiers. The root `tsconfig.json` and `package.json` lie outside `plugins/`.
- Skill lint: `pluginFiles()` reads every non-test plugin file, so each converted script would be read twice (literal models, launcher names). It skips a `.mjs` that has a sibling `.mts`, so a finding names the file to edit; `MAP_FILES` names `models.mts`, and the owner-only list reads `spec.mts`. The skip lands with the first conversion, each file name with the pull request that converts that file.
- Token budget: no change. It measures Markdown only (`include` in `.github/token-budget.json`), and links from skill text to `.mjs` files stay valid.
- Skills page, version pins, REUSE (`**` covers `.mts`), forbidden characters and the Claude Code version check: no change. CodeQL already analyzes `javascript-typescript`.
- `claude plugin validate --strict` and the install test see the `.mts` files as more plugin files; the first conversion pull request shows whether validation accepts them.

## Runtime floor

Unchanged: Node.js 22 ([README](../README.md#requirements)), CI on 22.23.4. The emitted files hold no TypeScript and need no type stripping in Node. TypeScript 7 is a development tool only; its npm package carries the native compiler as a per-platform optional dependency, which `npm ci --ignore-scripts` installs.

## CI changes

- `.github/workflows/checks.yml`, job `checks-core`, after `setup-node`: a step "TypeScript build" that runs `npm ci --ignore-scripts --no-audit --no-fund`, `npx --no tsc -p .` and the drift check. The first conversion pull request adds it; the last adds the orphan check.
- `.github/dependabot.yml`: an `npm` entry for `/`, weekly with the 3-day cooldown of the actions entry, ignoring major updates of `@types/node`.
- No change to `plugin-checks`, `plugin-tests`, `token-budget.yml`, `codeql.yml` or `release.yml`; the required check names stay.
- AGENTS.md (Commands) and [Development](development.md) (Checks) name the build and the drift check, in the first conversion pull request.

## Conversion order

Each pull request renames `.mjs` to `.mts`, adds types, builds and commits both files, changes no behavior and leaves the tests untouched. A source can import only converted modules: under `strict` an import of an unconverted `.mjs` has no types, `allowJs` would make `tsc` overwrite that input (TS5055), and a hand-written `.d.mts` would be a stopgap. So a pull request converts a module together with, or after, every module it imports. In `cl-orchestration/skills/coordinate`, `approval`, `precheck`, `thread`, `catch-up` and `merge` import each other in a cycle and convert together.

Census: every script renamed to `.mts` with no types added gives 2,376 errors with the flag set above, a measure of the typing work: 1,337 untyped parameters (TS7006), 213 `unknown` values, mostly caught errors (TS18046), 196 untyped destructured parameters (TS7031), the rest spread over 30 codes. A pull request's diff is about twice its lines: the renamed source with types and the reprinted `.mjs`.

| PR | Converts | Scripts | Lines | Errors |
|---|---|---|---|---|
| 1 | Toolchain, CI step, docs, skill-lint skip; cl-workflow role guard: `ansi-c-quote`, `git-program`, `ask/window`, `ask/window-file`, `role-guard` | 5 | 1,256 | 245 |
| 2 | cl-orchestration guard and merge checks: `ansi-c-quote`, `git-program`, `dispatch-guard/shell-commands`, `dispatch-guard`, `policy`, `merge-checks`, `state` | 7 | 1,589 | 421 |
| 3 | cl-orchestration merge path, the cycle: `approval`, `precheck`, `thread`, `catch-up`, `merge` | 5 | 1,546 | 568 |
| 4 | cl-orchestration remaining coordinate scripts: `worker-settings`, `bot-settings`, `start-checks`, `handoff`, `commit-push`, `delete-branch`, `cleanup`, `approve`, `backlog`, `reconcile`, `red-run`, `risk-facts`, `security`, `spec` | 14 | 2,037 | 594 |
| 5 | cl-workflow remaining: `ask/questions-log`, `ask/ask`, `skills/workflow/models`, `generator/generate` | 4 | 750 | 208 |
| 6 | cl-repo: `debloat/token-budget`, `maintain/knowledge`, `setup/labels` | 3 | 1,033 | 336 |
| 7 | cl-skills: `working-rules`; orphan check; this file replaced by a section in Development | 1 | 27 | 4 |

## Spike

`cl-workflow/hooks/ask/window.mjs` and `window-file.mjs` (83 lines, imported by the role guard and the ask hook) were converted on a branch that was not pushed, with TypeScript 7.0.2 and `@types/node` 22.20.7.

- The build passed after two fixes; the cl-workflow tests passed on the emitted files (109 of 109, Node.js 26; Node.js 22 not run), as did the plugin boundary check and skill lint.
- `process.env.CLAUDE_PLUGIN_DATA` and its siblings failed `noPropertyAccessFromIndexSignature` (TS4111) and became bracket access.
- `JSON.parse` returns `any`; the window file needed its own type (`{ awayUntil?: unknown; answers?: unknown } | null`) so that the checks on parsed fields stay checked.
- A caught error is `unknown`; `return { error }` needed `error as NodeJS.ErrnoException`, which `tsc` emits as `{ error: error }`.
- The emitted files were reprinted as described under Build and drift check.
