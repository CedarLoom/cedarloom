import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../adapter/runtime.mts', import.meta.url));

// A Claude Code config folder whose installed plugin list holds the given cl-orca installs, and a cl-orca folder whose adapter echoes its arguments.
function setup(installs) {
  const config = mkdtempSync(join(tmpdir(), 'runtime-'));
  const folder = join(config, 'plugins/cache/cedarloom/cl-orca/9.9.9');
  mkdirSync(join(folder, 'adapter'), { recursive: true });
  writeFileSync(join(folder, 'adapter/orca.mts'), 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  const list = { version: 2, plugins: { 'cl-orca@cedarloom': installs.map((scope) => ({ scope, installPath: folder, version: '9.9.9' })) } };
  writeFileSync(join(config, 'plugins/installed_plugins.json'), JSON.stringify(list));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  return (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
}

test('the runtime orca runs adapter/orca.mts of the user-scope install of cl-orca', () => {
  const run = setup(['project', 'user'])('orca', 'status', 'job-1');
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), ['status', 'job-1']);
});

test('the runtime orca without a user-scope install of cl-orca fails and names the plugin', () => {
  const run = setup(['project'])('orca', 'status', 'job-1');
  assert.equal(run.status, 2);
  assert.match(run.stderr, /cl-orca@cedarloom/);
});
