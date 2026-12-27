// cedarloom config compare beside an install older than the command.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { released, setup } from './fixtures.mts';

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
