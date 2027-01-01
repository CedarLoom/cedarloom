// The repository's check, the one command before a push and the steps ci.yml runs: the `static` steps that need no
// container, the TypeScript check, the plugin and CLI tests, and the app's gates.
// It prints one line per step, the tail of a failed step's output (in CI each step's whole output), and exits 1 on a failure.
// actionlint, REUSE and zizmor run in CI only: REUSE in ci.yml, the other two in the shared gates.yml it calls. So do the site's types, tests
// and build, the job `site` of ci.yml: outside CI it is named where the change reaches it (changes.mjs), and always without --changed.
// Usage: node .github/scripts/check.mjs [--changed <base>] [--only core|plugin|cli|contract|app] [--shard <i>/<n>]
//   --changed <base>  outside CI, the core group, the plugin and CLI test files among the change since the merge base with <base> (commits,
//                     uncommitted and untracked files) and, for a change under app/, the app's gates but the packed tarball, with only its
//                     changed tests; each other group whose area the change touches is named as left to CI. The core group's slow tests
//                     (SLOW_TESTS) run only where a script they test changed. In CI, all those groups and tests run in full.
//                     The contract's bump check compares with <base>, else with origin/main.
//   --shard <i>/<n>   the plugin tests' i-th of n parts (shardFiles): what one shard job of ci.yml runs. Not with --changed.
//   --only <group>    one group, run even when --changed finds no change in its area: what one job of ci.yml runs.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { testFolder } from '../../packages/shared/test/temp.mts';
import { NAMES as AGENT_NAMES } from './agent-text.mjs';
import { AREAS, jobReaches } from './changes.mjs';
import { shardOf } from './e2e-affected.mjs';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GIT = '/usr/bin/git';
const CI = Boolean(process.env.CI);
const node = (...args) => [process.execPath, ...args];
const testEnv = ['--import', './.github/scripts/plugin-test-env.mjs', '--test'];
// Every step runs inside the run folder, so what its tests leave in the temp folder goes with it.
const tmp = testFolder('cl-check-');
// git grep: 0 match, 1 no match, anything else an error (for example a pattern PCRE rejects, as in a non-UTF-8 locale).
const noMatch = (pattern, pathspecs, scope = ['.']) => ({ argv: [GIT, 'grep', '-nIP', pattern, '--', ...scope, ...pathspecs], pass: 1, env: { LC_ALL: 'C.UTF-8' } });
// git ls-files: 0 a tracked file has the name, 1 none.
const noFile = pathspec => ({ argv: [GIT, 'ls-files', '--error-unmatch', '--', pathspec], pass: 1 });
/** The folders whose test files each test group runs. */
export const TEST_DIRS = {
  plugin: [
    ...readdirSync(join(root, 'packages')).map(p => `packages/${p}/test`),
    ...readdirSync(join(root, 'extensions')).map(p => `extensions/${p}/test`),
    ...readdirSync(join(root, 'plugins')).map(p => `plugins/${p}/test`),
  ],
  cli: ['cli/test'],
};
/** The test files in the given folders of base, sorted: readdir order differs by checkout, and the shards must split one list. */
export const testFiles = (dirs, base = root) => dirs.flatMap(d => (existsSync(join(base, d)) ? readdirSync(join(base, d)).filter(f => f.endsWith('.test.mjs') || f.endsWith('.test.mts')).sort().map(f => `${d}/${f}`) : []));
/** The test files of the plugin and CLI tests among the changed files; a deleted one is not among them. */
export const changedTests = files => testFiles(Object.values(TEST_DIRS).flat()).filter(f => files.includes(f));
// The minutes of each test file that takes over half a minute on CI's runners, the mean of both Node.js versions; every other file takes
// about REST. A stale number costs only an even split.
const MINUTES = {
  'packages/watcher/test/flow-runner.test.mts': 2.6,
  'packages/watcher/test/watcher-merge.test.mts': 2.6,
  'packages/watcher/test/flow-runner-fanout.test.mts': 2.4,
  'packages/watcher/test/flow-runner-review.test.mts': 2,
  'packages/watcher/test/flow-runner-pr-gate.test.mts': 1.7,
  'packages/watcher/test/flow-runner-batch.test.mts': 1.3,
  'packages/providers/test/session-plain.test.mts': 1.2,
  'packages/bench/test/bench.test.mts': 1.1,
  'packages/providers/test/sandbox.test.mts': 1.1,
  'packages/watcher/test/flow-runner-loop.test.mts': 1.1,
  'packages/watcher/test/flow-runner-triage.test.mts': 1.1,
  'packages/watcher/test/merge-queue.test.mts': 1.1,
  'packages/watcher/test/supervisor.test.mts': 1.1,
  'packages/extensions/test/extensions.test.mts': 0.9,
  'packages/watcher/test/flow-runner-unsandboxed.test.mts': 0.9,
  'packages/watcher/test/watch.test.mts': 0.8,
  'packages/guard/test/guard.test.mts': 0.6,
  'packages/watcher/test/cap.test.mts': 0.6,
  'packages/bench/test/bench-runs.test.mts': 0.5,
  'packages/session-orca/test/session-orca.test.mts': 0.5,
};
const REST = 0.06;
/** The test files of the i-th of n shards, split by the time they take. */
export const shardFiles = (files, i, n) => shardOf(files, f => MINUTES[f] ?? REST, i, n);
// A step with no test file fails rather than passing with no test run.
function tests(dirs) {
  const files = values.shard ? shardFiles(testFiles(dirs), ...values.shard.split('/').map(Number)) : testFiles(dirs);
  if (!files.length) return { error: `no test files in ${dirs.join(', ')}` };
  return testRun(files);
}
function testRun(files) {
  return { argv: node(...testEnv, '--test-reporter=spec', ...files), env: { NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE ?? join(tmp, 'compile-cache') } };
}
/** Whether these changed files touch the group's area: always where the group has none. */
export const reaches = (group, files) => !AREAS[group] || files.some(f => AREAS[group].some(p => f.startsWith(p)));

const { values } = parseArgs({ options: { changed: { type: 'string' }, only: { type: 'string' }, shard: { type: 'string' } } });
if (values.shard !== undefined && !/^[1-9]\d*\/[1-9]\d*$/.test(values.shard)) fail('--shard takes <i>/<n>, for example 1/4');
if (values.shard !== undefined && values.changed !== undefined) fail('--shard splits the whole suite: leave out --changed');

/** @type {Record<string, [string, unknown[]][]>} */
const GROUPS = {
  core: [
    // Em dash and emoji in tracked text files; lockfiles, PNG files and the generated changelogs (release-please's breaking-changes heading has U+26A0) excluded.
    ['Forbidden characters', [noMatch('\\x{2014}|[\\x{1F000}-\\x{1FAFF}\\x{2300}-\\x{23FF}\\x{2600}-\\x{27BF}\\x{2B00}-\\x{2BFF}]|\\x{FE0F}', [':!*pnpm-lock.yaml', ':!*.png', ':!*CHANGELOG.md'])]],
    // One minimum Claude Code version, stated in the README's Requirements: any other 2.1.x version fails. Changelogs, tests, package manifests and lockfiles, workflows (action pin comments), the CI pin, the container sandbox's pin and the release tags of the app's sample project are exempt.
    ['Claude Code version', [noMatch('(?<![\\d.])2\\.1\\.(?!354(?!\\d))\\d+', [':!*CHANGELOG.md', ':!.github/claude-code', ':!packages/providers/src/sandbox/container.mts', ':!*.test.*', ':!*/test/*', ':!.github/workflows', ':!*pnpm-lock.yaml', ':!*package.json', ':!*pnpm-workspace.yaml', ':!app/packages/ui/e2e/showcase-data.ts'])]],
    // The CI pin and the README hold the minimum of release.json.
    ['Claude Code pin', [node('.github/scripts/claude-code-version.mjs')]],
    // The rules, skills, agents and hook lines every agent loads hold on every agent: an agent's command prefix, tool or built-in command (NAMES in agent-text.mjs) belongs in its notes, packages/hosts/src/agent/<agent>-notes.md. The scope takes in the packages' files the hooks run: the guard, the trackers' guards and the compile cache. The agent hook files and the skills linter, which checks tool names, are exempt; the generated agent folders lie outside the scope.
    ['Agent-neutral text', [noMatch(Object.values(AGENT_NAMES).flat().join('|'), [':!plugins/*/hooks/claude-code.json', ':!plugins/*/hooks/antigravity.mts', ':!plugins/*/hooks/copilot.mts', ':!plugins/*/hooks/opencode.mts', ':!plugins/cedarloom-skills/skills/audit/scripts/lint.mts'], [':(glob)plugins/*/instructions/**', ':(glob)plugins/*/skills/**', ':(glob)plugins/*/hooks/**', ':(glob)packages/guard/src/**', ':(glob)packages/*/src/guard.mts', 'packages/shared/src/compile-cache.mts'])]],
    // The text each agent loads names no other agent's tools or commands (agent-text.mjs).
    ['Agent text', [node('.github/scripts/agent-text.mjs')]],
    // CI and the dev container install the pnpm that ci/tools/package-lock.json pins by hash; packageManager in package.json, which Dependabot reads, names the same one.
    ['pnpm version', [node('-e', "const r = p => require('./' + p); if (r('package.json').packageManager !== 'pnpm@' + r('ci/tools/package.json').dependencies.pnpm) { console.error('packageManager in package.json and pnpm in ci/tools/package.json differ'); process.exit(1); }")]],
    // tsc type-checks the .mts sources Node runs as they are (noEmit), Oxlint lints the packages, the plugin's .mts sources, the CLI and
    // these scripts by oxlint.config.mts; a script of the packages, the extensions, the plugins and the CLI is a .mts, never a .mjs, but for the tests of the skills; every tsconfig is strict, with
    // noUncheckedIndexedAccess, noImplicitOverride and noFallthroughCasesInSwitch (tsconfig-check.mjs). Each package's tests have a
    // tsconfig.json of their own.
    ['TypeScript check', [['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], node('node_modules/typescript/bin/tsc', '-p', '.'),
      ...['packages', 'extensions'].flatMap(d => readdirSync(join(root, d), { withFileTypes: true }).filter(p => p.isDirectory()).map(p => node('node_modules/typescript/bin/tsc', '-p', `${d}/${p.name}/test`))),
      ...['plugins/cedarloom/test', 'cli/test'].map(d => node('node_modules/typescript/bin/tsc', '-p', d)),
      ['pnpm', 'exec', 'oxlint', 'packages', 'extensions', 'plugins', 'cli', '.github/scripts'], ...['packages', 'extensions', 'plugins/cedarloom', 'plugins/cedarloom-skills/hooks', 'plugins/cedarloom-skills/lib', 'plugins/cedarloom-skills/skills', 'cli'].map(d => noFile(`${d}/*.mjs`)), node('.github/scripts/tsconfig-check.mjs')]],
    // The release's bundle of the plugin's pinned packages builds from the lockfile (plugin-bundle.mjs), and so does each host's plugin (build.mjs); both need the install above and the esbuild of ci/tools, which a new worktree lacks. No source branch holds them.
    ['Plugin bundle', [...(existsSync(join(root, 'ci/tools/node_modules/esbuild')) ? [] : [['npm', 'ci', '--prefix', 'ci/tools', '--ignore-scripts', '--no-audit', '--no-fund']]), node('--test', '.github/scripts/plugin-bundle.test.mjs'), node('--test', '.github/scripts/host-bundles.test.mjs'), noMatch('.', [], [':(glob)plugins/*/node_modules/**', ':(glob)dist/**'])]],
    // Own skills: front matter, name, quoted description, link targets, Codex policy; then the instruction lint every
    // repository gets (the skills linter, skills-audit.mjs), which fails on an error and prints its warnings. The linter reads the hook
    // files the manifests name, which agent-files.mjs writes first (docs/development.md#host-files).
    ['Skill lint', [node('--test', '.github/scripts/skill-lint.test.mjs'), node('.github/scripts/skill-lint.mjs'), node('.github/scripts/agent-files.mjs'), node('.github/scripts/skills-audit.mjs')]],
    // No hand-written source file or docs page is over its size in characters; each file-size-baseline.json lists the ones waiting for their split.
    ['File size', [node('--test', '.github/scripts/file-size.test.mjs'), node('.github/scripts/file-size.mjs')]],
    // A test ends a process group through packages/shared/src/process-group.mts (killGroup in packages/shared/test/leftovers.mts), never by its own kill(-pid).
    ['Process groups', [noMatch('\\bkill\\(\\s*-', [':(glob)**/test/**', ':(glob)**/*.test.*'], [])]],
    // The CedarLoom Directory reads cli/capabilities.json from @cedarloom/cli at a pinned version.
    ['Capabilities', [node('--test', '.github/scripts/capabilities.test.mjs')]],
    // A plugin installs as its folder alone: paths outside it, imports of other packages and another plugin's matcher prefix fail, and Orca text fails outside the orchestration parts (the Orca provider's package, the session providers' name tables, the detection of a session Orca started, the owner-only path list, the generated config validators, the Codex agent provider, watcher, assistant skill, worker rules, tests).
    ['Plugin boundary', [node('--test', '.github/scripts/plugin-boundary.test.mjs'), node('.github/scripts/plugin-boundary.mjs')]],
    // release.yml never lets a later push cancel the release job.
    ['Release workflows', [node('--test', '.github/scripts/release-workflows.test.mjs')]],
    // The update test of the release pull request (update-test.mjs) turns red on a config key or a task record the new version no longer reads.
    ['Update test', [node('--test', '.github/scripts/update-test.test.mjs')]],
    // The docs/skills.md table is generated from the skills' front matter.
    ['Skills page', [node('--test', '.github/scripts/skills-doc.test.mjs'), node('.github/scripts/skills-doc.mjs', '--check')]],
    // The docs/providers/matrix.md tables are generated from the repository and issue provider declarations.
    ['Provider matrix', [node('.github/scripts/provider-matrix.mjs', '--check')]],
    // cli/contract/ publishes the schemas core holds for the capabilities an extension may provide and for the file bench export writes.
    ['Provider contract', [node('.github/scripts/provider-contract.mjs', '--check')]],
    // site/schema/ holds the schemas of the file formats, made from what their loaders check by.
    ['Format schemas', [node('.github/scripts/format-schemas.mjs', '--check')]],
    // The plugin's host files are generated from its hooks, agent sources, skills and manifest; git holds only package.json and the Codex manifest of them.
    ['Agent files', [node('.github/scripts/agent-files.mjs', '--check')]],
    // The site's pages link repository files by relative path, so a release build links them at its tag.
    ['Site links', [node('.github/scripts/site-links.mjs')]],
    // Backticked repository paths, the CLI's commands and the docs pages the docs name exist, the CLI's commands the flow templates name too, and every docs page is linked.
    ['Docs', [node(...testEnv, '.github/scripts/docs-check.test.mjs'), node('.github/scripts/docs-check.mjs')]],
    // Every manifest in the extension docs passes the contract the code applies, and the example extension runs against it.
    ['Extension docs', [node(...testEnv, '.github/scripts/extension-docs.test.mjs')]],
    // Every e2e spec and every screen of the UI has an entry in app/packages/ui/e2e/spec-map.json, which ci.yml reads to run the specs a pull request reaches.
    ['E2E map', [node('--test', '.github/scripts/e2e-affected.test.mjs'), node('.github/scripts/e2e-affected.mjs', 'check')]],
    // No unused file, export or dependency in the plugin, CLI, scripts and app (knip.json at the root).
    ['Knip', [['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], ['pnpm', 'run', 'knip']]],
    // The jobs of ci.yml a change reaches, and the test groups of --changed (changes.mjs) with the test files each runs; then which jobs and
    // which required check each kind of run gives (ci-jobs.test.mjs), which runs get their macOS jobs again (macos-rerun.mjs), and
    // the pictures of a pull request's text (pr-pictures.mjs).
    ['Changes', [node('--test', '.github/scripts/changes.test.mjs', '.github/scripts/check.test.mjs', '.github/scripts/ci-jobs.test.mjs', '.github/scripts/macos-rerun.test.mjs', '.github/scripts/pr-pictures.test.mjs', '.github/scripts/test-temp.test.mjs')]],
    // A merge of two message catalogs loses no message (solve-conflicts.mjs).
    ['Conflicts', [node('--test', '.github/scripts/solve-conflicts.test.mjs')]],
    // The budget in .github/token-budget.json binds here; the job `static` of ci.yml also writes a pull request's change into its summary.
    ['Token budget', [node('--test', '.github/scripts/token-budget-repo.test.mjs'), node('.github/scripts/token-budget.mjs', 'check', '--budget-only')]],
  ],
  // The packages, and the plugin's scripts and hooks, under Node.js with the root install (the packages and yaml, which the release
  // bundles): no app.
  plugin: [['Plugin tests', [node('.github/scripts/agent-files.mjs'), tests(TEST_DIRS.plugin)]]],
  // The CLI runs the plugin's scripts, so a plugin change reaches its tests too.
  cli: [['CLI tests', [node('.github/scripts/agent-files.mjs'), tests(TEST_DIRS.cli)]]],
  // The CLI's JSON contract (cli/README.md#json-contract): each document on a test state fits the app's readers and its published schema, and contract.json moves only
  // as the release derives it. The schemas of the file formats keep to their version (site/docs/file-formats.mdx).
  contract: [['CLI contract', [['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], node(...testEnv, '--test-reporter=spec', '.github/scripts/contract.test.mjs'), node('--test', '.github/scripts/contract-bump.test.mjs'), node('.github/scripts/contract-bump.mjs', values.changed ?? 'origin/main')]]],
  // The app's gates (app/scripts/check.sh): messages, OpenAPI document, typecheck, lint, format, tests with coverage, the packed
  // tarball, jscpd, licenses, audit and typos. It needs uv; its end-to-end tests run in ci.yml only.
  app: [['App check', [['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], ['pnpm', '--dir', 'app', 'run', 'check']]]],
};

// The slow tests of the core group, by step: their test file, the scripts of .github/scripts they test, and the names of the tests a run
// without them skips (no pattern: the whole file).
const SLOW_TESTS = {
  'Update test': { file: 'update-test.test.mjs', scripts: ['update-test.mjs'] },
  'Skills page': { file: 'skills-doc.test.mjs', scripts: ['skills-doc.mjs', 'skills-doc-config.mjs'], skip: '^--check ' },
};
/** The core group without the slow tests of the scripts these changed files leave as they are. */
function localCore(files) {
  return GROUPS.core.map(([name, commands]) => {
    const slow = SLOW_TESTS[name];
    if (!slow || [slow.file, ...slow.scripts].some(s => files.includes(`.github/scripts/${s}`))) return [name, commands];
    const path = `.github/scripts/${slow.file}`;
    return [name, commands.flatMap(c => {
      if (!c.includes(path)) return [c];
      return slow.skip ? [node('--test', `--test-skip-pattern=${slow.skip}`, path)] : [];
    })];
  });
}

/**
 * What --changed runs outside CI, where CI runs the other groups in full: the core group less its slow tests, and the changed test files
 * of the others.
 * @returns {typeof GROUPS}
 */
export function localGroups(files) {
  const changed = changedTests(files);
  const appTests = files.filter(f => /^app\/.*\.test\.ts$/.test(f) && existsSync(join(root, f))).map(f => f.slice('app/'.length));
  return {
    core: localCore(files),
    changed: changed.length ? [['Changed tests', [node('.github/scripts/agent-files.mjs'), testRun(changed)]]] : [],
    changedApp: files.some(f => f.startsWith('app/')) ? [['App check of the change', [['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], ['pnpm', '--dir', 'app', 'run', 'check', '--changed', ...appTests]]]] : [],
  };
}

function fail(message) {
  console.error(`check: ${message}`);
  process.exit(1);
}

function git(...args) {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) fail(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split('\0').filter(Boolean);
}

// -z keeps paths unquoted; --no-renames lists a moved file's old path too.
function changedFiles(base) {
  if (base.startsWith('-')) fail(`--changed takes a base ref, not ${base}`);
  return [...git('diff', '-z', '--name-only', '--no-renames', '--merge-base', base), ...git('ls-files', '-z', '--others', '--exclude-standard')];
}

// Runs the step's commands in order up to the first failure; stdout and stderr share one file, so the output keeps their order.
function run(commands, out) {
  let text = '';
  for (const command of commands) {
    if ('error' in command) return { ok: false, text: command.error };
    const { argv: [program, ...args], pass = 0, env = {} } = Array.isArray(command) ? { argv: command } : command;
    // Read back through the same descriptor, never by path again.
    const fd = openSync(out, 'w+');
    const r = spawnSync(program, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', fd, fd] });
    const buf = Buffer.alloc(fstatSync(fd).size);
    readSync(fd, buf, 0, buf.length, 0);
    closeSync(fd);
    text += buf.toString('utf8');
    if (r.status !== pass) return { ok: false, text: r.error?.message ?? (text || `exit ${r.status ?? r.signal}`) };
  }
  return { ok: true, text };
}

if (isMain(import.meta.url)) {
  if (values.only !== undefined && !Object.hasOwn(GROUPS, values.only)) fail(`--only takes one of ${Object.keys(GROUPS).join(', ')}`);
  const files = values.changed === undefined ? null : changedFiles(values.changed);
  const local = files !== null && values.only === undefined && !CI ? localGroups(files) : null;
  let failed = false;
  // local first for its order of groups, and again for its core group.
  for (const [group, steps] of Object.entries({ ...local, ...GROUPS, ...local })) {
    if (values.only !== undefined && group !== values.only) continue;
    if (group === 'core' && !CI) console.log('SKIP  actionlint, REUSE, zizmor: they run in CI only');
    if (group === 'core' && !CI && (!files || jobReaches('site', files))) console.log('SKIP  the site\'s types, tests and build: CI runs them in the job site');
    if (files && values.only === undefined && !reaches(group, files)) {
      for (const [name] of steps) console.log(`SKIP  ${name}: no change under ${AREAS[group].join(', ')}`);
      continue;
    }
    if (local && !Object.hasOwn(local, group)) {
      for (const [name] of steps) console.log(`SKIP  ${name}: CI runs it in full`);
      continue;
    }
    for (const [name, commands] of steps) {
      if (!commands.length) {
        console.log(`SKIP  ${name}: no change of the scripts it tests, CI runs it`);
        continue;
      }
      // A turn of the event loop, so a signal that came during the last step ends the run here.
      await sleep(1);
      const start = Date.now();
      const { ok, text } = run(commands, join(tmp, 'out'));
      failed ||= !ok;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
      // CI prints each step's whole output unindented, so its ::warning:: and ::error:: lines become annotations.
      if (CI) {
        if (text.trim()) console.log(text.trimEnd());
        if (!ok) console.log(`::error::${name} failed`);
      } else if (!ok) {
        for (const line of text.trimEnd().split('\n').slice(-40)) console.log(`      ${line}`);
      }
    }
  }
  // Not process.exit: on a pipe the runner reads slowly, the output past its 64 KiB buffer is still queued, and an exit drops it.
  process.exitCode = failed ? 1 : 0;
}
