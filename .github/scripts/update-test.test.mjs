// The update test (update-test.mjs) on copies of this checkout in place of the published release and the new one, without npm, Claude Code
// or the network.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { USER_KEYS } from '../../packages/config/src/setting-keys.mts';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';
import { CONFIGS, updated } from './update-test.mjs';

const CLI = new URL('../../cli/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', CLI), 'utf8'));

// An installer of a copy of this checkout's plugin with edits: a file in packages/, a text in it and what takes its place.
const copy = (...edits) => home => {
  const folder = testFolder('update-test-copy-'), plugin = copyPlugin(folder);
  for (const [file, from, to] of edits) {
    const path = join(folder, 'packages', file), text = readFileSync(path, 'utf8');
    assert.ok(text.includes(from), `${file} holds no ${from}`);
    writeFileSync(path, text.replace(from, to));
  }
  mkdirSync(join(home, '.claude/plugins'), { recursive: true });
  writeFileSync(join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: plugin, version }] } }));
  return [process.execPath, new URL('src/cedarloom.js', CLI).pathname];
};
const update = next => updated(testFolder('update-test-home-'), { old: copy(), next, configs: [{ maxNeedsOwner: 8 }] });

test('each key of the user config has a value that the update test writes', () => {
  const written = new Set(CONFIGS.flatMap(Object.keys));
  assert.deepEqual(USER_KEYS.filter(key => key !== '$schema' && !written.has(key)), []);
});

test('an update holds only where the new version reads the config and the task the old one wrote', async () => {
  const [same, removed, changed] = await Promise.allSettled([
    update(copy()),
    update(copy(['config/src/setting-keys.mts', "'maxNeedsOwner', ", ''])),
    update(copy(['config/src/settings-watch.mts', "(user['maxNeedsOwner'] as number | undefined) ?? ", ''], ['watcher/src/tasks.mts', "'open', 'closed', 'reverted'", "'open', 'reverted'"])),
  ]);
  assert.deepEqual(same.value?.lost, [], same.reason);
  // A key removed without a migration.
  assert.match(String(removed.reason), /refused and not migrated:[^]*maxNeedsOwner/);
  // A setting that is read no more, and a record of the task.
  assert.equal(changed.value?.lost.length, 2, changed.reason);
  assert.equal(changed.value.lost[0], 'maxNeedsOwner: was 8, now 10');
  assert.match(changed.value.lost[1], /^tasks: .*"outcome":"merged".* is gone, now .*"outcome":null/);
});

test('an update holds only where the new watcher keeps the running job, its open run and each count', async () => {
  const run = next => updated(testFolder('update-test-home-'), { old: copy(), next, configs: [] });
  const [same, changed] = await Promise.all([
    run(copy()),
    // Each file read under another name, as a release that moves it without carrying it over would.
    run(copy(
      ['watcher/src/common.mts', "'jobs.json'", "'workers.json'"],
      ['flow/src/journal-files.mts', "'watcher', 'runs'", "'watcher', 'journals'"],
      ['watcher/src/records/retries.mts', "'retries.json'", "'retry.json'"],
      ['watcher/src/records/restarts.mts', "'restarts.json'", "'restart.json'"],
      ['watcher/src/common.mts', "'reruns.json'", "'rerun.json'"],
      ['watcher/src/common.mts', "'no-tries.json'", "'no-try.json'"],
      ['providers/src/session/process.mts', "id, 'job.json'", "id, 'worker.json'"],
    )),
  ]);
  assert.deepEqual(same.lost, []);
  assert.equal(same.state.job.length, 1);
  assert.deepEqual(same.state.run, { status: 'open', steps: [{ step: 'follow-up', status: 'running' }] });
  assert.deepEqual(changed.lost.map(line => line.split(':')[0]), ['job', 'run', 'retry of the issue', 'retry of the pull request', 'restarts', 'reruns', 'quick ends', 'worker status', 'running worker']);
});

test('a user-written value printed at another path is compared there', async () => {
  const [{ rules, autonomy, branchRules, providers }, { accounts }] = CONFIGS;
  const configs = [{ models: { build: 'frontier' }, accounts, rules, autonomy, branchRules, providers }];
  const run = next => updated(testFolder('update-test-home-'), { old: copy(), next, configs });
  const [same, changed] = await Promise.all([
    run(copy()),
    run(copy(
      ['config/src/settings-roles.mts', 'grade: gradeOf(value), ...', "grade: 'standard', ..."],
      ['config/src/settings-accounts.mts', 'pickAccountsProvider(agent, { [agent]: set })', "'none'"],
    )),
  ]);
  assert.deepEqual(same.lost, []);
  const paths = same.written.flatMap(({ set }) => [...set.keys()]);
  for (const path of ['models.build.grade', 'accounts.claude.provider', 'branchRules.add.approvals', 'issueMap.ENG.issues', 'issueMap.ENG.repo', 'instructions.organization.file', 'answers.merge.medium']) {
    assert.ok(paths.includes(path), `${path} is not compared`);
  }
  assert.ok(changed.lost.includes('models.build.grade: was "frontier", now "standard"'), changed.lost.join('\n'));
  assert.ok(changed.lost.includes('accounts.claude.provider: was "cswap/cswap", now "none"'), changed.lost.join('\n'));
});
