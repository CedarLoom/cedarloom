# Development

This page states the repository's workflows, required checks, token budget, site build, bench and evals, for contributors. What CedarLoom does for its users: [Concepts](https://cedarloom.github.io/cedarloom/concepts).

## Workflows

Every workflow:

- Has `permissions: {}` at the top and per job, `timeout-minutes` on every job and a `concurrency` group that cancels superseded pull request runs.
- Runs its jobs only in `CedarLoom/cedarloom` (`if: github.repository == 'CedarLoom/cedarloom'`), so a fork or a copy runs none. `dependency-review` also skips in a private repository, CodeQL and Scorecard in one that is not public.
- Pins its actions to commit SHAs with a version comment. Dependabot (`.github/dependabot.yml`) updates the `uses:` pins, the root `package.json` with the workspace catalog, `site/package.json` and the Python tools of `app/tools` weekly.
- Installs pnpm, the dev container CLI and esbuild (the [plugin bundle](releasing.md#plugin-bundle)) with `npm ci` from `.github/tools`, whose `package-lock.json` pins each by hash; `packageManager` in the root `package.json` names the same pnpm (the `pnpm version` step of `check.mjs`). Installs packages with that pnpm, by `pnpm install --frozen-lockfile --ignore-scripts`. The root, `site/` and `.github/claude-code` each have their own `pnpm-lock.yaml`.

The required checks:

- `check` is the one required check; keep it green. A job change keeps this name: a branch rule requires a check by its name, and a required check that no job reports stays pending and blocks the merge.
- It runs on pull requests into `main` and on pushes to `main`; the title and dependency review steps of `gates` run on pull requests only.

`ci.yml` calls the shared `gates.yml` and `codeql.yml` of [LandinHaus/workflows](https://github.com/LandinHaus/workflows/blob/main/docs/ci-conventions.md): workflow lint, zizmor, typos, dependency review, the pull request title and CodeQL. The one required check is `check`.

### Checks

`ci.yml` runs `checks-core`, `plugin-checks`, `plugin-tests`, `cli`, `contract` and `srt-linux` in parallel (and `cli-windows` on the release pull request), and the app's jobs `app`, `app-e2e` and `app-e2e-firefox` (each in three Playwright shards, whose blobs `app-e2e-report` merges into the artifact `e2e-report`, and on a pull request only the specs its changed files reach ([UI tests](../app/docs/agents/ui-tests.md#specs-and-the-spec-map)); Playwright browsers are cached by version; the Firefox shards run on the release pull request and on a pull request that changes `app/packages/ui`) and `app-platforms` (on Windows) when `app-changes` finds a change that reaches the app ([Build, CI and releases](../app/docs/agents/build-and-ci.md)); a weekly run also runs `app`, `app-e2e` and `app-platforms`. The job `check` gates them all and accepts a skipped app job only when `app-changes`, which must pass, found no such change.

`.github/scripts/check.mjs` holds the steps of `checks-core` that need no container, the plugin tests, the CLI tests, the CLI contract and the app's gates, in five groups: `core`, `plugin`, `cli`, `contract` and `app`. Each of the five jobs runs its group with `--only <group>`; `--only` runs the group even when `--changed` finds no change in its area. Locally, `node .github/scripts/check.mjs` runs all groups and names actionlint, REUSE and zizmor as skipped. `--changed <base>` runs the `core` group and a test group only when the change since the merge base with `<base>` touches its area: `plugins/` for the plugin tests, `plugins/` and `cli/` for the CLI tests (the CLI runs the plugin's scripts), `plugins/`, `cli/`, the contract scripts, `package.json` and `pnpm-lock.yaml` for the contract, and `.github/scripts/plugin-test-env.mjs` and `.github/scripts/ts-strip-cache.mjs` for all three; `app/`, `cli/contract/`, the workspace's `package.json`, `pnpm-workspace.yaml` and `pnpm-lock.yaml`, `.github/tools/`, the license policy and `check.mjs` itself for the app. The `app` group needs uv on the `PATH`, as the dev container has it. Uncommitted and untracked files count. The script prints one line per step, the last 40 lines of a failed step's output and exits 1 on a failure. In CI it prints each step's whole output, so the `::warning::` and `::error::` lines of a script become annotations. A test step with no test file fails. The run before a push is this script with `--changed origin/main`: lint, the type check and the unit tests of the changed areas. It runs no end-to-end test, since `app-e2e` and `app-e2e-firefox` run in CI only.

The `core` group's `Skills release` step reads the release tags of `CedarLoom/skills` and compares the latest with the skills range of `plugins/cedarloom/core/skills-version.json`, which the plugin manifest gives Claude Code as its dependency on `cedarloom-skills`: a skills marketplace at a release outside the range refuses to load the plugin. A release outside the range only warns there, naming the pin pull request; a pin whose own `version` lies outside its `constraint` fails.

The workflow `skills-pin.yml` moves the pin. Each hour, on `workflow_dispatch` and on a `skills-release` `repository_dispatch`, it takes the latest skills release outside the range (once it is on npm), runs `node .github/scripts/skills-pin.mjs plan`, commits the result to the branch `skills-pin/X.Y.Z` with the release GitHub App's token, so that CI runs on the pull request, and opens it. `plan --dry-run` prints the files it would change; `plan --version X.Y.Z` pins a given release. `plan` sets, in `skills-version.json`, `version` to `X.Y.Z` and `constraint` to `~X.Y.0`, which takes every patch release of that minor, and the same values in the `cedarloom-skills` dependency of `plugins/cedarloom/.claude-plugin/plugin.json`, the root and plugin `package.json`, `SKILLS_VERSION_DEFAULT` in `cli/src/plugin.mts`, `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, the skills entries and integrity of `pnpm-lock.yaml` and the skills version in `cli/test/cli.test.mjs`. `skills-pin-auto-merge.yml` turns on auto-merge when `skills-pin.mjs check`, which reads the pull request through the GitHub API, finds it changes the pin files alone, each to what `plan` writes, and main changed no pin file since the branch left it; the ruleset merges it once `check` is green. Any other change leaves it for the owner. A later run starts a pin branch again from main only while every commit on it is the release App's, signed by GitHub. A closed pin pull request does not decline its release: the next run opens it again, so disable `skills-pin.yml` to hold a release back.

Until the pin pull request merges, `cedarloom update` moves the skills marketplace of Claude Code, Codex and Antigravity to `CedarLoom/skills` at the tag `v<pinned version>` (`cli/test/cli.test.mjs` checks the commands), never beyond the pin. A skills marketplace that a managed Claude Code settings file declares under `extraKnownMarketplaces` keeps its declared ref, which can serve a release beyond the pin; `cedarloom update` then warns that the installed skills version differs from the pin and names that file. The Copilot CLI step, the README's install commands and the site's quick start name the same tag `v<pinned version>`, which the pin pull request moves with the pin, so a new install never takes a skills release outside the range.

The `pin` job of the skills release workflow sends `repository_dispatch` `skills-release` to this repository, with a token of the release GitHub App scoped to it, once npm has the release, so the pin pull request opens at once; the hourly schedule is the fallback.

The `Agent files` step names a mirror that still differs.

`cli` runs the tests in `cli/test/` on Linux, then installs the root `package.json` with pnpm and packs the `cedarloom` command with `npm pack` (its `prepack` builds `cli/src/*.mts` to JavaScript with the root TypeScript), installs the package into an empty prefix and runs `cedarloom --help` ([npm](releasing.md#npm)). `cli-windows` runs `cli/test/windows-programs.test.mjs` on Windows: the CLI finds a `.cmd` program such as `npm.cmd` on the `PATH` and runs it through `cmd.exe`, and ends one past its time limit together with the program it started.

`contract` holds the CLI's [JSON contract](../cli/README.md#json-contract). After `pnpm install` of the root `package.json` (ajv and ajv-formats), `.github/scripts/contract.test.mjs` runs each `--json` document the app and the Orca panel read on a test state and validates it against its schema in `cli/contract/`, and fails while a schema there has no document. The state holds a merged, a failed and an open task, a running job with its run journal, a recorded artifact and its pull request's owner gate, a choice, two proposals and log lines in the watcher's formats, and a broken user flow template beside the builtin ones; GitHub answers through a faked provider and a fake `gh`, and every other fetch fails, so each document's exit status is fixed. Then `.github/scripts/contract-bump.mjs <base>` fails a change of `cli/contract/contract.json` since the merge base with `<base>`, unless it is the version the release derives (one step from the last `v<x.y.z>` tag: the major for a removed schema, or a changed one that does more than add fields and required names, else the minor). The job checks out the whole history, tags included, and passes `HEAD^1`: the base branch's head in a pull request's merge commit, the commit before on `main`; locally `--changed <base>` names it, else `origin/main`. The `conventional` job of `pr-title.yml` runs it with the pull request's title as well, on each edit: a schema the last release holds, removed or broken, needs the title marked breaking (`feat!:`), and the release pull request the derived version.

`plugin-tests` runs the tests in `plugins/*/test/` after `pnpm install` (the plugin loads `yaml`, which the release bundles into the plugin ref; no app) on Linux, on Node.js 26.13.0 (the dev container's version) and 22.18.0 (the lowest version the README's Requirements admit), each in four shards (`check.mjs --only plugin --shard <i>/4`, which passes `--test-shard` to Node.js), so every test file runs once per version. Every other job that sets up Node.js runs 26.13.0. No job runs on macOS: run the plugin tests on a Mac before you push a change to platform-specific code.

The live sandbox tests in `plugins/cedarloom/test/sandbox.test.mjs` run on macOS and Linux with the pinned srt on `PATH`. Install it outside the repository, as with `npm install -g @anthropic-ai/sandbox-runtime@0.0.83`; Linux also needs the tools and the user namespaces of [Install srt](providers/sandbox.md#install-srt). Then run the plugin tests with `CEDARLOOM_SRT_LIVE=1`: a missing or other srt then fails them instead of skipping. Before a push that changes the sandbox, run them on a Mac and check that their TAP lines hold no `# SKIP`.

`srt-linux` runs the live sandbox and proxy tests with `CEDARLOOM_SRT_LIVE=1` on `ubuntu-24.04`. It installs bubblewrap, socat and ripgrep with apt and lifts AppArmor's restriction of user namespaces on the runner. srt comes from `.github/srt/pnpm-lock.yaml` at the version `SRT_VERSION` in `srt.mts` pins, Claude Code as `plugin-checks` pins it, and `gh` from the runner. Inside a Podman container the live tests need `--security-opt label=disable --security-opt unmask=ALL`.

`checks-core` runs:

- `actionlint`, REUSE and `zizmor` (a checkout keeps its credentials only with a `zizmor: ignore[artipacked]` reason).
- No em dash or emoji in text files (lockfiles, PNG files and changelogs apart).
- No `2.1.x` version other than `2.1.345`, the Claude Code minimum in the README's Requirements, written into `check.mjs` (other version lines pass; changelogs, tests, package manifests, lockfiles, workflows and the `plugin-checks` pin apart).
- No agent's command prefix (`/cedarloom:`, `/cedarloom-skills:`, `$cedarloom:`, `$cedarloom-skills:`, `@cedarloom-`, `@cedarloom-skills-`), tool or built-in command in the shared `instructions/`, `skills/`, `claude-code/agents/` and `hooks/` files of a plugin, the agent hook files apart ([Agents](plugins/index.md#agents)).
- No other agent's command prefix, tool or built-in command in the text an agent loads: its session-start hook output on the defaults, its notes, agents and native rules (`.github/scripts/agent-text.mjs`, whose `NAMES` both checks read).
- The TypeScript check (a plugin script written in TypeScript is a `.mts` file that Node.js runs as it is, with no `.mjs` beside it, and imports name the `.mts` file): `pnpm install --frozen-lockfile --ignore-scripts` of the root `package.json` (TypeScript, Oxlint and `@types/node`, for development and CI only), then `tsc -p .`, which type-checks the `.mts` files under `plugins/` and `cli/src/` and writes nothing (`noEmit`). Then `pnpm exec oxlint plugins cli .github/scripts` lints the plugin's `.mts` files, the CLI's sources and tests and the `.github/scripts/` scripts by `.oxlintrc.json` at the repository root, type-aware, and fails on any finding; a rule the current sources break is off there with a one-line reason. Last, `.github/scripts/typescript-sources.mjs` fails on a plugin `.mjs` outside `test/` that is not on its list of unconverted scripts, on a `.mjs` and `.mts` of the same name side by side, and on a listed script that is no longer tracked. Then `.github/scripts/tsconfig-check.mjs` fails on a tracked `tsconfig` that is not strict: `strict` on and none of its flags turned off, and `noUncheckedIndexedAccess`, `noImplicitOverride` and `noFallthroughCasesInSwitch` on, read over its `extends` chain inside the repository; a config that extends a package sets each strict flag itself or in a base after the package, which outranks the bases before it, and a solution config (`"files": []`, no `include`, references only) passes when the configs it references pass. The site's own `tsc` runs in the Pages workflow.
- The `.github/scripts/` tests and checks:
  - skill lint with the word budgets of [Authoring](authoring.md), then `plugins/cedarloom/lint.mts`, the instruction lint of `cedarloom lint`, over the repository: an error fails, warnings print,
  - plugin boundary,
  - the plugin bundle (`plugin-bundle.test.mjs`, which builds the bundle of the pinned packages from the lockfile with the esbuild of `.github/tools`; [Releasing](releasing.md#plugin-bundle)),
  - generated docs and agent files ([Agents](plugins/index.md#agents)),
  - no GitHub link to a repository file or folder in `site/docs` (`site-links.mjs`): a page there links it by its relative path, which the site build links at the release tag or `main`.
  - stale docs (`docs-check.mjs`): a repository path in backticks in `README.md`, `cli/README.md`, `docs/`, `site/docs/` or a plugin skill that names no tracked file or folder (a path counts when its first folder is tracked at the root, beside the file or at its plugin's root, and not under `.cedarloom/`, the folder CedarLoom writes in a clone; the script lists the paths the docs name in other repositories), a command of the CLI's usage text that no command heading of `cli/README.md` names, or a heading there for a command the usage text lacks, and a page in `docs/` that no other tracked Markdown page links and the site does not publish (`site/repo-links.ts`).
- The token budget (`token-budget.mts check --budget-only`), the only budget check that fails.

The plugin boundary check (`.github/scripts/plugin-boundary.mjs`) fails when a tracked file under `plugins/*/` (the generated `CHANGELOG.md` apart):

- holds a path that leaves its plugin folder (a `../` path resolved from the file's folder, `${CLAUDE_PLUGIN_ROOT}/..`),
- imports a package that is neither a `node:` module nor `claude-code`,
- has a hook matcher in `hooks/*.json` whose `^<prefix>:` is not the plugin's name in `.claude-plugin/plugin.json`,
- breaks rule `orca-only-orchestration`: the name `orca` as a word or inside an identifier (cases: `plugin-boundary.test.mjs`) fails outside the orchestration parts of a plugin (its session providers, the Codex agent provider `plugins/cedarloom/providers/agent/codex.mts`, `watcher/`, `test/`, `skills/assistant/` and `instructions/worker.md`); the workflow, repository, rules and monitor features work without Orca.

### Dev container engine

`devcontainer.yml` runs on pull requests and pushes to `main` that change `plugins/cedarloom/providers/sandbox/devcontainer.mts`, `container.mts`, `contract.mts` or `srt.mts` beside it, `plugins/cedarloom/providers/session/plain.mts`, their tests, the workflow or `.github/tools`, so it is not a required check. It runs `plugins/cedarloom/test/devcontainer-engine.test.mjs`, then `plugins/cedarloom/test/container-engine.test.mjs`, with its container running as the runner's user, on Docker Engine with the dev container CLI and a `docker-container` builder selected. Both the single-container and Compose cases start two worktrees from [shared images](providers/session.md#shared-dev-container-image) and share the package cache volume. Each case also checks that the built-in providers' cleanup and the watcher's daily cleanup remove what they should. The container sandbox test runs a pinned Claude Code, gh and Node.js in a sandbox container. The plugin tests skip both files. Run it against a local engine with `CEDARLOOM_ENGINE_TEST=podman node --test plugins/cedarloom/test/devcontainer-engine.test.mjs` (or `docker`): it builds, starts and removes images, containers and volumes of that engine, its own alone (names unique to the run, each cleanup limited to the fixture's repository), and fails when anything the engine held before, or another repository's volume it adds, is gone.

### Token budget

`token-budget.yml` runs on pull requests that change the files agents load (`include` in `.github/token-budget.json`: instruction files, plugin skills, agents, rules and agent notes, `docs/agents/`; the README, other docs and the issue and pull request templates are not measured). It never fails on the budget. It:

- measures base and head with `.github/scripts/token-budget.mjs` (backed by `@cedarloom/skills`),
- writes the change into its job summary and into a block in the pull request description (pull requests from this repository only).

Budgets cap what loads, not the total:

- `budget.alwaysLoaded`: every session.
- `budget.listed`: skill and agent descriptions.
- `budget.skills`: per skill, whoever can invoke it, its `SKILL.md` body plus `readFirst` files. A skill without an entry takes `budget.skills.default` (`{ "max": <n> }`, body only); give it an entry `"<path>/SKILL.md": { "max": <n>, "readFirst": [<paths>] }` to raise or lower its cap or to count the files it always reads first.
- `budget.files`.

A new limit is the measured load plus 10 percent, rounded up to the next 100; a failure names the load and, by that rule, the entry to add or the `max` to raise.

`checks-core` runs the same check and fails when the head is above a budget or a budget cannot be applied (an unknown key, a non-numeric value, an always-loaded file outside `include`, a read-first file that is no regular file in the repository, a skill with neither an entry nor a default). Lost protected text and dead links are warnings there. `node .github/scripts/token-budget.mjs baseline --write` stores counts moved on purpose. The script reads and writes its config through no link, and reads no file outside the repository.

`.github/scripts/token-budget-block.mjs` writes the block between `<!-- token-budget -->` and `<!-- /token-budget -->`, with a do-not-edit note on the next line:

- An existing block is replaced in place, a missing one is added at the end of the description; every other byte of the description stays.
- Markers inside fenced code are text.
- A report line that starts with a marker gets a leading space so it ends or opens no block.
- A fence left open at the end is closed before an appended block.
- The `report` job holds the only token that can edit pull requests and runs the script of the default branch, never code from the pull request: a change to the script takes effect once it merges, and `checks-core` runs its tests.
- Review bots edit the description too, so the script reads it back after each write and writes again while its block is missing or stale, failing after three writes.

### Site

`pages.yml` builds the site in `site/` on pull requests. After each run of `release.yml` (every push to `main`, daily and by hand) and on a manual run from `main`, it deploys two builds to GitHub Pages from GitHub Actions (`actions/upload-pages-artifact`, `actions/configure-pages`, `actions/deploy-pages`, environment `github-pages`): the newest published release at the root and `main` under `/next/`. The build reads `SITE_RELEASE_TAG` (the release tag, shown as the latest release and the ref of its links to repository files) and `SITE_NEXT=true` (the `/next/` build: its base URL, `noindex` on every page with no sitemap, and links to repository files at `main`). Each build's version menu links the other. On a pull request, `pnpm run a11y` then audits the main pages of the build with Lighthouse (`site/lighthouserc.cjs`) in light and dark mode, and fails below an accessibility score of 95 or on a color contrast failure. Locally it needs Chrome, or `CHROME_PATH` set to a Chromium. Only the deploy job can write to Pages. It serves only with the repository's Pages source set to GitHub Actions (Settings > Pages > Build and deployment > Source).

The CedarLoom tokens, the Albert Sans fonts, the logos and the list of CedarLoom sites live in [CedarLoom/brand](https://github.com/CedarLoom/brand) and ship as `@cedarloom/brand` on npm. The app's UI imports its `tokens.css` at the version the catalog in `pnpm-workspace.yaml` pins; the site imports it too, serves the logos from the package and builds its top bar from the package's `sites.json`, at the version `site/package.json` pins.

## Bench

`.cedarloom/bench/replay.json` is this repository's project suite `replay`: nine merged tasks of CedarLoom, each graded by its `referencePaths` from its `mergeRef`, in one configuration (`claude`, `opus`, `high`, `full`). `cedarloom bench run replay --split all` in a clone runs all nine on your own credential, with `features.bench` on, not in CI ([Bench](plugins/bench.md#bench)).

`.cedarloom/bench/routine.json` is the project suite `routine`: ten merged tasks whose issue says `Risk: routine`, in five configurations that compare the build and review models on routine work. Each builds on `opus` `high` with an `opus` `high` reviewer (`full`), with a `sonnet` `medium` reviewer, without the recheck (`no-recheck`) and without review (`no-review`), and the fifth builds on `sonnet` `medium` with an `opus` `high` reviewer. `cedarloom bench run routine --split all` runs all ten, and `cedarloom bench report routine` compares the configurations.

## Evals

The plugin keeps its `claude plugin eval` suites in `plugins/cedarloom/evals/`, run locally on your own credential, not in CI: [CedarLoom evals](../plugins/cedarloom/evals/README.md). One suite per skill (`skill-<name>`) or agent (`agent-<name>`), and the suite `rules`.

What a pull request reruns depends on what it changes:

- A skill or agent text: the suites it affects, on its merge base and its head, both with the head's case files. Only runs that completed every case are compared: pass rate (passing runs over all runs), tokens, wall time and cost. A lower pass rate on an affected suite blocks the merge until the case is fixed, or the drop is explained in the pull request and accepted in its review.
