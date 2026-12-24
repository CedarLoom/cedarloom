// cedarloom config compare beside an install older than the command.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { released, setup } from './fixtures.mts';

test('cli: config compare names cedarloom update for an install without the config loader, and still shows its version; doctor does not pass its hooks', () => {
  const { home, cli } = setup('{}');
  const old = join(home, 'old'), bin = join(home, 'bin');
  mkdirSync(join(old, 'core'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(old, 'core', 'config.mjs'), '');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: old, version: '0.60.0' }] } }));
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const rows = (JSON.parse(out.stdout) as { rows: { agent: string; key: string; state: string; actual: unknown; fix?: string }[] }).rows.filter((r) => r.agent === 'claude-code');
  assert.deepEqual(rows.filter((r) => r.key === 'version').map((r) => [r.actual, r.fix]), [['0.60.0', 'cedarloom update']]);
  assert.match(rows.find((r) => r.key === 'config')?.fix ?? '', /run cedarloom update$/);
  const { checks } = JSON.parse(cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('doctor', '--json').stdout) as { checks: { id: string; status: string; text: string }[] };
  assert.deepEqual(checks.filter((c) => c.id.startsWith('hooks')).map((c) => [c.id, c.status, /run cedarloom update$/.test(c.text)]), [['hooks', 'fail', true]]);
});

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
