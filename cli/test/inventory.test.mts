import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parses, setup } from './fixtures.mts';

const HOOK = fileURLToPath(new URL('../../plugins/cedarloom/hooks/monitor.mts', import.meta.url));

test('inventory: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['inventory'], { name: 'inventory', args: ['show'] }],
    [['inventory', '0123456789ab', '--json'], { name: 'inventory', args: ['show', '0123456789ab', '--json'] }],
    [['inventory', '--job', 'j1', '--hash-projects'], { name: 'inventory', args: ['show', '--job', 'j1', '--hash-projects'] }],
    [['inventory', 'diff', '0123456789ab', 'ba9876543210', '--json'], { name: 'inventory diff', args: ['diff', '0123456789ab', 'ba9876543210', '--json'] }],
  ], [
    ['inventory', '--session'], ['inventory', '0123456789ab', '--job', 'j1'], ['inventory', '--session', 's', '--bench', 'b'], ['inventory', 'diff', '0123456789ab'], ['inventory', 'diff', '--job', 'j1'], ['inventory', 'a', 'b']
  ]);
});

test('cli: inventory diff lists the version bump of one plugin between two sessions, and nothing else', () => {
  const { home, env, cli } = setup('{}');
  const tools = join(home, 'tools');
  mkdirSync(tools);
  const start = (session: string, version: string) => {
    writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
      ...JSON.parse(installed), 'tools@market': [{ scope: 'user', installPath: tools, version }],
    } }));
    const r = spawnSync(process.execPath, [HOOK], { cwd: home, env: { ...env, AI_AGENT: 'claude-code_2-1-345' }, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: session, cwd: home, model: 'opus' }), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const installed = JSON.stringify(JSON.parse(readFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), 'utf8')).plugins);
  start('s1', '1.2.0');
  start('s2', '1.3.0');
  const hashOf = (session: string): string => JSON.parse(cli('inventory', '--session', session, '--json').stdout).hash;
  const [a, b] = [hashOf('s1'), hashOf('s2')];
  assert.notEqual(a, b);
  const out = cli('inventory', 'diff', a, b);
  assert.deepEqual([out.status, out.stderr, out.stdout], [0, '', '~ plugin tools (market): version 1.2.0 -> 1.3.0\n']);
  assert.match(cli('inventory').stdout, /^ {2}tools@market 1\.3\.0 \(user, off\)$/m);
  const missing = cli('inventory', '--job', 'none');
  assert.deepEqual([missing.status, missing.stdout], [1, '']);
  assert.match(missing.stderr, /no job none found/);
});
