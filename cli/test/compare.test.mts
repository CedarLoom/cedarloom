// cedarloom config compare beside an install older than the command.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { initRepo } from '../../packages/shared/test/git-repo.mts';
import { CLI, released, setup } from './fixtures.mts';

test('cli: config compare reads the plugin folder Codex loads: local, at the version its release.json holds, else the highest version', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin'), cache = join(home, 'codex', 'plugins', 'cache', 'cedarloom', 'cedarloom');
  mkdirSync(bin);
  const version = () => {
    const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
    assert.equal(out.status, 0, out.stderr);
    return (JSON.parse(out.stdout) as { rows: { agent: string; key: string; actual: unknown }[] }).rows.find((r) => r.agent === 'codex' && r.key === 'version')?.actual;
  };
  for (const name of ['9.9.0-beta.1', '9.9.0', '9.8.0']) mkdirSync(join(cache, name), { recursive: true });
  assert.equal(version(), '9.9.0');
  mkdirSync(join(cache, 'local'));
  writeFileSync(join(cache, 'local', 'release.json'), '{"version":"9.7.0"}');
  assert.equal(version(), '9.7.0');
});

test('cli: config compare tells Copilot CLI\'s hooks off for each settings file and spelling', () => {
  const { home, env } = setup('{}');
  const bin = join(home, 'bin'), repo = join(home, 'repo'), sub = join(repo, 'sub');
  for (const dir of [bin, sub, join(home, 'copilot', 'installed-plugins', 'cedarloom', 'cedarloom')]) mkdirSync(dir, { recursive: true });
  // A filter in the repository's own config, as git lfs install --local writes one, must not hide the project's files: hookFreeGit refuses such a repository.
  initRepo(repo)('config', 'filter.lfs.clean', 'git-lfs clean -- %f');
  writeFileSync(join(home, 'copilot', 'installed-plugins', 'cedarloom', 'cedarloom', 'plugin.json'), '{"version":"9.9.0"}');
  const hooks = () => {
    const out = spawnSync(process.execPath, [CLI, 'config', 'compare'], { cwd: sub, env: { ...env, ...released(home, 'v9.9.0'), COPILOT_HOME: join(home, 'copilot'), PATH: bin + ':/usr/bin:/bin' }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return (JSON.parse(out.stdout) as { rows: { agent: string; key: string; actual: unknown }[] }).rows.find((r) => r.agent === 'copilot' && r.key === 'hooks')?.actual;
  };
  assert.equal(hooks(), true);
  for (const file of [join(home, 'copilot', 'settings.json'), ...['.github/copilot/settings.json', '.github/copilot/settings.local.json', '.claude/settings.json', '.claude/settings.local.json'].map((path) => join(repo, path))]) {
    mkdirSync(dirname(file), { recursive: true });
    for (const key of ['disableAllHooks', 'disable_all_hooks']) {
      writeFileSync(file, `{"${key}":true}`);
      assert.equal(hooks(), false, `${file} ${key}`);
    }
    writeFileSync(file, '{}');
  }
  // A project's file with comments is read, as the inventory reads it.
  for (const [value, on] of [[false, true], [true, false]] as const) {
    writeFileSync(join(repo, '.github', 'copilot', 'settings.json'), `// comment\n{"disableAllHooks":${value}}`);
    assert.equal(hooks(), on);
  }
});
