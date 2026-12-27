// The command line itself: help, no command and an unknown one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLI, fakeHost, setup } from './fixtures.mts';

test('cedarloom --json: wrong arguments print the usage error document, and without --json nothing on stdout', () => {
  const { cli } = setup('{}\n');
  const wrong = cli('capabilities', '--json', 'more');
  assert.deepEqual([wrong.status, wrong.stdout], [2, '{"error":{"code":"usage","params":{"reason":"capabilities --json"}}}\n']);
  const plain = cli('capabilities');
  assert.deepEqual([plain.status, plain.stdout], [2, '']);
  // Arguments only the plugin's script checks.
  for (const args of [['issue', 'edit', 'o/r#5'], ['claim', 'nope', '--owner', 'me'], ['proposals', 'dismiss', 'nope']]) {
    const refused = cli(...args, '--json');
    assert.deepEqual([refused.status, JSON.parse(refused.stdout).error.code], [2, 'usage'], args.join(' '));
  }
});

test('cli: a script of the plugin finishes its work after the reader closes the pipe, and its failure stays the exit status', async () => {
  const { home, env } = setup('{}');
  fakeHost(home, () => undefined);
  // In the place of the script kaizen forwards to: more output than a pipe holds, then its work, then a failure.
  const monitor = join(home, 'host', 'packages', 'monitor'), done = join(home, 'done');
  rmSync(monitor);
  mkdirSync(join(monitor, 'src'), { recursive: true });
  writeFileSync(join(monitor, 'src', 'improve.mts'), `import { writeFileSync } from 'node:fs';
process.stdout.write('a line\\n'.repeat(500_000), () => { writeFileSync(${JSON.stringify(done)}, 'done'); process.exitCode = 3; });
`);
  const child = spawn(process.execPath, [CLI, 'kaizen', 'improve', 'rank'], { cwd: home, env, stdio: ['ignore', 'pipe', 'ignore'] });
  child.stdout.destroy();
  const [status] = await once(child, 'close');
  assert.deepEqual([status, readFileSync(done, 'utf8')], [3, 'done']);
});
