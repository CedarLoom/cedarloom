import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLI, parses, setup, VERSION } from './fixtures.mts';

test('capabilities: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['capabilities', '--json'], { name: 'capabilities' }],
    [['capabilities', '--help'], { name: 'capabilities help' }],
  ], [
    ['capabilities'], ['capabilities', '--yaml'], ['capabilities', '--json', '--json']
  ]);
});

test('cli: capabilities --json prints active plugin version, features, providers, skills and the GitHub host, names the contract version, with zero network or model calls, and exits non-zero without an installed plugin', () => {
  const { home, env } = setup(JSON.stringify({ features: { away: false, kaizen: true }, providers: { issues: 'linear' } }));
  // Empty PATH and isolated cwd prove zero external CLI, network, model or repo-config calls are needed.
  const runCaps = () => spawnSync(process.execPath, [CLI, 'capabilities', '--json'], { cwd: home, env: { ...env, PATH: '' }, encoding: 'utf8' });
  const ok = runCaps();
  assert.equal(ok.status, 0, ok.stderr);
  const { contract, ...caps } = JSON.parse(ok.stdout);
  assert.deepEqual(Object.keys(contract), ['major', 'minor']);
  assert.ok(Number.isInteger(contract.major) && contract.major >= 1 && Number.isInteger(contract.minor) && contract.minor >= 0, JSON.stringify(contract));
  assert.deepEqual(caps, {
    active: true,
    version: VERSION,
    features: { rules: true, guard: true, away: false, scores: true, judge: false, bench: false, kaizen: true, cswap: false, ponytail: false },
    providers: { repository: 'github', issues: 'linear' },
    skills: ['assistant', 'flow-build', 'flow-fix', 'flow-recheck', 'flow-review', 'flow-security-review', 'flows', 'setup', 'triggers', 'workflow'],
    githubHost: 'github.com',
  });
  // The GitHub host follows GH_HOST, in lower case.
  const enterprise = spawnSync(process.execPath, [CLI, 'capabilities', '--json'], { cwd: home, env: { ...env, PATH: '', GH_HOST: 'GitHub.Example.com' }, encoding: 'utf8' });
  assert.equal(JSON.parse(enterprise.stdout).githubHost, 'github.example.com');
  // Uninstalled plugin exits non-zero with the error document alone on stdout.
  rmSync(join(home, 'claude', 'plugins', 'installed_plugins.json'));
  const missing = runCaps();
  assert.notEqual(missing.status, 0);
  assert.equal(missing.stdout, '{"error":{"code":"failed","params":{}}}\n');
  // Stale install path (folder missing on disk) also exits non-zero.
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(home, 'missing-plugin'), version: VERSION }] },
  }));
  const stale = runCaps();
  assert.notEqual(stale.status, 0);
  assert.equal(stale.stdout, '{"error":{"code":"failed","params":{}}}\n');
});
