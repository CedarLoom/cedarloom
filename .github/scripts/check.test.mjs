import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { changedTests, localGroups, reaches, shardFiles, TEST_DIRS, testFiles } from './check.mjs';

// [changed file, the test groups whose area it is in]; the core group has none and always runs.
const AREA_ROWS = [
  ['README.md', []],
  ['docs/development.md', []],
  ['site/docusaurus.config.ts', []],
  ['.github/workflows/ci.yml', []],
  ['plugins/cedarloom/hooks/claude-code.json', ['plugin', 'cli', 'contract']],
  ['packages/hosts/src/agents.mts', ['plugin', 'cli', 'contract', 'app']],
  ['packages/watcher/src/watch.mts', ['plugin', 'cli', 'contract']],
  ['extensions/cswap/lib/cswap.mts', ['plugin', 'cli', 'contract']],
  ['cli/src/main.mts', ['cli', 'contract']],
  // hosts.test.mts imports plugin.mts, which imports host.mts.
  ['cli/src/plugin.mts', ['plugin', 'cli', 'contract']],
  ['cli/src/host.mts', ['plugin', 'cli', 'contract']],
  ['cedarloom.json', ['plugin']],
  ['cli/contract/contract.json', ['plugin', 'cli', 'contract', 'app']],
  ['app/packages/ui/src/main.tsx', ['app']],
  ['package.json', ['contract', 'app']],
  ['pnpm-lock.yaml', ['contract', 'app']],
  ['pnpm-workspace.yaml', ['app']],
  ['ci/tools/package-lock.json', ['app']],
  ['.github/dependency-review-config.json', ['app']],
  ['.github/scripts/check.mjs', ['app']],
  ['.github/scripts/contract-bump.mjs', ['contract']],
  ['.github/scripts/main.mjs', ['contract']],
  ['.github/scripts/plugin-test-env.mjs', ['plugin', 'cli', 'contract']],
  ['.github/scripts/ts-strip-cache.mjs', ['plugin', 'cli', 'contract']],
  ['.github/scripts/agent-files.mjs', ['plugin', 'cli']],
];
test('check: a changed file reaches the test groups whose area it is in', () => {
  for (const [file, groups] of AREA_ROWS)
    assert.deepEqual(['core', 'plugin', 'cli', 'contract', 'app'].filter((g) => reaches(g, [file])), ['core', groups].flat(), file);
  assert.deepEqual(['core', 'plugin', 'cli', 'contract', 'app'].filter((g) => reaches(g, ['README.md', 'cli/src/main.mts'])), ['core', 'cli', 'contract']);
});

// [test group, a test file it runs], one per folder the group reads.
const TEST_ROWS = [
  ['plugin', 'packages/providers/test/sandbox.test.mts'],
  ['plugin', 'extensions/cswap/test/accounts.test.mts'],
  ['plugin', 'plugins/cedarloom/test/gate.test.mts'],
  ['cli', 'cli/test/commands.test.mts'],
];
test('check: each test group finds the test files of its folders', () => {
  for (const [group, file] of TEST_ROWS) assert.ok(testFiles(TEST_DIRS[group]).includes(file), file);
});

test('check: a changed test file selects itself, and a changed source file or a deleted test file none', () => {
  assert.deepEqual(changedTests(['packages/watcher/src/watch.mts']), []);
  assert.deepEqual(changedTests(['packages/watcher/src/watch.mts', 'cli/test/commands.test.mts', 'cli/test/deleted.test.mts']), ['cli/test/commands.test.mts']);
});

// A file in no shard would leave its tests out of every CI run, with each job green.
test('check: the shards hold every plugin test file once, whatever the order of the folders', () => {
  const files = testFiles(TEST_DIRS.plugin);
  const shards = [1, 2, 3].flatMap((i) => shardFiles(i === 2 ? files.toReversed() : files, i, 3));
  assert.equal(shards.length, files.length);
  assert.deepEqual(new Set(shards), new Set(files));
});

test('check: a folder gives its own .test.mjs and .test.mts files, sorted, and a missing one none', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'check-tests-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, 'b/nested'), { recursive: true });
  mkdirSync(join(base, 'a'));
  for (const file of ['b/z.test.mjs', 'b/c.test.mts', 'b/helper.mjs', 'b/d.test.ts', 'b/nested/e.test.mjs', 'a/y.test.mjs']) writeFileSync(join(base, file), '');
  assert.deepEqual(testFiles(['b', 'gone', 'a'], base), ['b/c.test.mts', 'b/z.test.mjs', 'a/y.test.mjs']);
});

test('check: the local run leaves out the slow core tests until a script they test changes', () => {
  // The update test and the Skills page steps of the local run of these changed files, each command as its arguments after node.
  const local = (...files) => Object.fromEntries(localGroups(files).core.filter(([name]) => ['Update test', 'Skills page'].includes(name)).map(([name, commands]) => [name, commands.map(c => c.slice(1))]));
  const update = ['--test', '.github/scripts/update-test.test.mjs'], skills = ['--test', '.github/scripts/skills-doc.test.mjs'], page = ['.github/scripts/skills-doc.mjs', '--check'];
  assert.deepEqual(local('packages/watcher/src/watch.mts'), { 'Update test': [], 'Skills page': [['--test', '--test-skip-pattern=^--check ', '.github/scripts/skills-doc.test.mjs'], page] });
  assert.deepEqual(local('.github/scripts/update-test.mjs', '.github/scripts/skills-doc-config.mjs'), { 'Update test': [update], 'Skills page': [skills, page] });
});
